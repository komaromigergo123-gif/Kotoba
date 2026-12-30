import Dexie, {
  type DBCore,
  type DBCoreIndex,
  type DBCoreTable,
  type DBCoreTransaction,
} from 'dexie';
import { canonical } from '../domain/canonical';
import { rowHash } from '../sync/rowHash';
import { identical } from './patch';

/**
 * One stored copy of every word and sentence that finished sessions show (v0.18.0, issue #27
 * phase 2.3). A question keeps the word and sentence exactly as they were asked. Stored inside
 * every question, the same few thousand entries were more than half of a large library, and a
 * second time in the rows synchronization compares with (`syncRows`).
 *
 * This layer replaces them by references when a finished session is written and puts them back
 * when it is read, inside the same transaction. Nothing is dropped or approximated: whatever reads
 * a session, a backup or a synchronized row gets exactly what was written. A reference is a hash
 * whose content is compared before it is reused. Rows without references are read as they are, so
 * earlier rows stay valid and are packed in idle time (`packFinishedSessions`).
 *
 * Sessions and synchronized rows use separate stores, so saving an answer never waits for a
 * transaction of synchronization.
 */
type Reference = { $: string };
type Fields = Record<string, unknown>;
const STORES: Record<string, string> = {
  sessions: 'sessionSnapshots',
  syncRows: 'syncSnapshots',
};
export type SnapshotRow = { key: string; value: unknown };
type Trans = DBCoreTransaction;

const { Promise: DexiePromise } = Dexie;
type Later<T> = ReturnType<typeof DexiePromise.resolve<T>>;

const isReference = (value: unknown): value is Reference =>
  !!value && typeof value === 'object' && '$' in value;
const isPacked = (row: unknown): row is Fields & { packed: 1 } =>
  !!row && typeof row === 'object' && 'packed' in row;

/** Entries read lately. Their content never changes under a key, so they are always current. */
const KEPT = 8000;

export function packSnapshots(db: Dexie) {
  db.use({
    stack: 'dbcore',
    name: 'kotoba-snapshots',
    // Directly above IndexedDB; the session journal lies above it.
    level: -20,
    create: (down) => {
      const names = down.schema.tables.map(({ name }) => name);
      if (
        !Object.entries(STORES)
          .flat()
          .every((name) => names.includes(name))
      )
        return down;
      return layer(down);
    },
  });
}

function layer(down: DBCore): DBCore {
  return {
    ...down,
    transaction: (stores, mode, options) =>
      down.transaction(
        [...new Set(stores.flatMap((name) => (STORES[name] ? [name, STORES[name]] : [name])))],
        mode,
        options,
      ),
    table: (name) =>
      STORES[name]
        ? packedTable(down.table(name), down.table(STORES[name]), name === 'syncRows')
        : down.table(name),
  };
}

/** The questions of a finished session with references for their words and sentence. */
function packQuestions(questions: Fields[], refer: (value: unknown) => Reference) {
  return questions.map((question) => {
    const next = { ...question };
    if (Array.isArray(question.targets)) next.targets = question.targets.map(refer);
    if (question.example && typeof question.example === 'object')
      next.example = refer(question.example);
    return next;
  });
}
function unpackQuestions(questions: Fields[], value: (reference: unknown) => unknown) {
  return questions.map((question) => {
    const next = { ...question };
    if (Array.isArray(question.targets)) next.targets = question.targets.map(value);
    if (isReference(question.example)) next.example = value(question.example);
    return next;
  });
}
const referencesOf = (questions: Fields[]) =>
  questions.flatMap((question) => [
    ...((question.targets as unknown[] | undefined) ?? []),
    question.example,
  ]);
const finished = (session: unknown): session is Fields & { questions: Fields[] } => {
  const { status, questions } = (session ?? {}) as Fields;
  return status !== 'active' && Array.isArray(questions) && questions.length > 0;
};

/** The session a row carries: the row itself, or the text synchronization compares. */
function sessionIn(row: unknown, texts: boolean) {
  if (isPacked(row)) return undefined;
  if (!texts) return finished(row) ? row : undefined;
  const { key, text } = row as { key: string; text?: unknown };
  if (!key.startsWith('sessions/') || typeof text !== 'string') return undefined;
  const session = JSON.parse(text) as unknown;
  // Only a text this layer can write again, to the character, is packed.
  return finished(session) && canonical(session) === text ? session : undefined;
}
/** Rows with references, and the entries they refer to by name. */
function packRows(rows: unknown[], texts: boolean) {
  const wanted = new Map<string, unknown>();
  const memo = new Map<unknown, Reference>();
  const refer = (value: unknown) => {
    const seen = memo.get(value);
    if (seen) return seen;
    const text = JSON.stringify(value);
    // Two different values with one hash, however unlikely, get two names.
    let key = `${rowHash('', text)}.${text.length.toString(36)}`;
    while (wanted.has(key) && !identical(wanted.get(key), value)) key += '+';
    wanted.set(key, value);
    const reference = { $: key };
    memo.set(value, reference);
    return reference;
  };
  const packed = rows.map((row) => {
    const session = sessionIn(row, texts);
    if (!session) return row;
    const small = { ...session, questions: packQuestions(session.questions, refer), packed: 1 };
    return texts ? { key: (row as { key: string }).key, session: small, packed: 1 } : small;
  });
  return { packed, wanted };
}

function packedTable(table: DBCoreTable, store: DBCoreTable, texts: boolean): DBCoreTable {
  const known = new Map<string, unknown>();
  const remember = (key: string, value: unknown) => {
    known.delete(key);
    known.set(key, value);
    if (known.size > KEPT) known.delete(known.keys().next().value!);
  };
  const available = (trans: Trans) =>
    (trans as unknown as IDBTransaction).objectStoreNames.contains(store.name);

  const pack = (trans: Trans, rows: unknown[]) => {
    const { packed, wanted } = packRows(rows, texts);
    return confirm(trans, [...wanted.keys()], wanted).then((ok) => (ok ? packed : rows));
  };
  /** Writes the entries that are missing; false when a stored one differs under the same name. */
  function confirm(trans: Trans, keys: string[], wanted: Map<string, unknown>): Later<boolean> {
    if (!keys.length) return DexiePromise.resolve(true) as Later<boolean>;
    return store.getMany({ trans, keys }).then((stored: (SnapshotRow | undefined)[]) => {
      const missing: SnapshotRow[] = [];
      for (const [i, key] of keys.entries()) {
        const row = stored[i];
        if (!row) missing.push({ key, value: wanted.get(key) });
        else if (!identical(row.value, wanted.get(key))) return false;
      }
      if (!missing.length) return true;
      return store.mutate({ trans, type: 'put', values: missing }).then((response) => {
        if (response.numFailures) throw Object.values(response.failures)[0];
        return true;
      });
    }) as Later<boolean>;
  }

  function unpack(trans: Trans, rows: unknown[]): Later<unknown[]> {
    if (!rows.some(isPacked)) return DexiePromise.resolve(rows) as Later<unknown[]>;
    const inner = (row: Fields) => (texts ? (row.session as Fields) : row);
    const values = new Map<string, unknown>();
    const missing = new Set<string>();
    for (const row of rows)
      if (isPacked(row))
        for (const reference of referencesOf(inner(row).questions as Fields[]))
          if (isReference(reference) && !values.has(reference.$)) {
            const value = known.get(reference.$);
            if (value === undefined) missing.add(reference.$);
            else values.set(reference.$, value);
          }
    const keys = [...missing];
    const read = keys.length
      ? store.getMany({ trans, keys }).then((stored: (SnapshotRow | undefined)[]) => {
          for (const [i, key] of keys.entries()) {
            if (!stored[i]) throw new Error('A saved session refers to a missing entry.');
            values.set(key, stored[i].value);
            remember(key, stored[i].value);
          }
        })
      : DexiePromise.resolve();
    return read.then(() =>
      rows.map((row) => {
        if (!isPacked(row)) return row;
        const { packed: _packed, ...session } = inner(row);
        // Every reader owns what it gets: an entry is copied for each question that shows it.
        const whole = {
          ...session,
          questions: unpackQuestions(session.questions as Fields[], (reference) =>
            isReference(reference)
              ? texts
                ? values.get(reference.$)
                : copy(values.get(reference.$))
              : reference,
          ),
        };
        return texts ? { key: row.key, text: canonical(whole) } : whole;
      }),
    ) as Later<unknown[]>;
  }

  return {
    ...table,
    get: (request) =>
      table.get(request).then((row) => unpack(request.trans, [row]).then(([value]) => value)),
    getMany: (request) => table.getMany(request).then((rows) => unpack(request.trans, rows)),
    query: (request) =>
      table
        .query(request)
        .then((response) =>
          request.values
            ? unpack(request.trans, response.result).then((result) => ({ ...response, result }))
            : response,
        ),
    openCursor: (request) => {
      if (!request.values || !available(request.trans)) return table.openCursor(request);
      // A cursor hands out its value at once, so its range is read first.
      const { extractKey } = table.schema.primaryKey as DBCoreIndex;
      return table
        .query({ trans: request.trans, values: true, query: request.query })
        .then(({ result }) => {
          const packed = result.filter(isPacked);
          return unpack(request.trans, packed).then(
            (values) => new Map(packed.map((row, i) => [extractKey!(row), values[i]])),
          );
        })
        .then((ready) =>
          table.openCursor(request).then(
            (cursor) =>
              cursor &&
              (Object.create(cursor, {
                key: { get: () => cursor.key },
                primaryKey: { get: () => cursor.primaryKey },
                value: { get: () => ready.get(cursor.primaryKey) ?? cursor.value },
                continue: { value: (next?: unknown) => cursor.continue(next) },
                continuePrimaryKey: {
                  value: (next: unknown, primary: unknown) =>
                    cursor.continuePrimaryKey(next, primary),
                },
              }) as typeof cursor),
          ),
        );
    },
    mutate(request) {
      const { trans } = request;
      if (!available(trans)) return table.mutate(request);
      if (request.type === 'put' || request.type === 'add')
        return pack(trans, request.values as unknown[]).then((values) =>
          table.mutate({ ...request, values: values as object[] }),
        );
      if (request.type === 'deleteRange' && request.range.type === 3) {
        // An emptied table refers to nothing any more.
        known.clear();
        return table
          .mutate(request)
          .then((response) =>
            store.mutate({ trans, type: 'deleteRange', range: request.range }).then(() => response),
          );
      }
      return table.mutate(request);
    },
  };
}
/** A plain-data copy; much cheaper for these small records than a structured clone. */
function copy<T>(value: T): T {
  if (Array.isArray(value)) return value.map(copy) as T;
  if (!value || typeof value !== 'object') return value;
  const next: Fields = {};
  for (const key in value) next[key] = copy((value as Fields)[key]);
  return next as T;
}

const request = <T>(raw: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    raw.onsuccess = () => resolve(raw.result);
    raw.onerror = () => reject(raw.error);
  });
const ROWS_AT_ONCE = 20;
const MARKER = 'packed-sessions';
/**
 * Packs the finished sessions earlier versions stored whole, a few at a time and only while the
 * page is idle. It writes below every other layer: the content is the same, so nothing is logged,
 * synchronized or read again. Interrupting it at any point leaves readable rows of both kinds.
 */
export async function packFinishedSessions(
  db: Dexie,
  idle: () => Promise<unknown>,
  stopped: () => boolean = () => false,
) {
  if (await db.table('derivedState').get(MARKER)) return;
  for (const [name, snapshots] of Object.entries(STORES)) {
    const texts = name === 'syncRows';
    let range = texts ? IDBKeyRange.bound('sessions/', 'sessions/\uffff') : undefined;
    for (;;) {
      await idle();
      if (stopped() || !db.isOpen()) return;
      const trans = db.backendDB().transaction([name, snapshots], 'readwrite');
      const done = new Promise<void>((resolve, reject) => {
        trans.oncomplete = () => resolve();
        trans.onabort = () => reject(trans.error ?? new Error('Packing was interrupted.'));
      });
      done.catch(() => undefined);
      const [table, store] = [trans.objectStore(name), trans.objectStore(snapshots)];
      const [keys, rows] = await Promise.all([
        request(table.getAllKeys(range, ROWS_AT_ONCE)),
        request(table.getAll(range, ROWS_AT_ONCE) as IDBRequest<unknown[]>),
      ]);
      const { packed, wanted } = packRows(rows, texts);
      const stored = await Promise.all(
        [...wanted.keys()].map((key) => request(store.get(key) as IDBRequest<SnapshotRow>)),
      );
      const entries = [...wanted];
      // A different entry under the same name: these rows stay whole.
      if (entries.every(([, value], i) => !stored[i] || identical(stored[i].value, value))) {
        for (const [i, [key, value]] of entries.entries())
          if (!stored[i]) store.put({ key, value });
        for (const [i, row] of packed.entries()) if (row !== rows[i]) table.put(row);
      }
      await done;
      if (keys.length < ROWS_AT_ONCE) break;
      const last = keys.at(-1)!;
      range = texts
        ? IDBKeyRange.bound(last, 'sessions/\uffff', true)
        : IDBKeyRange.lowerBound(last, true);
    }
  }
  await db.table('derivedState').put({ key: MARKER, complete: true });
}
