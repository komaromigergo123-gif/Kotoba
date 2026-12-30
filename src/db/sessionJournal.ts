import Dexie, { type DBCore, type DBCoreTable, type DBCoreTransaction } from 'dexie';
import type { Session } from '../domain/models';
import type { PackLearning } from '../guided/models';
import type { UndoCheckpoint } from '../practice/undoModels';
import { difference, patched, type Patch } from './patch';

/**
 * How an active session and its Undo record are stored (v0.18.0, issue #27 phase 3, AUD-03).
 *
 * An answer used to rewrite the whole session and two more copies of it for Undo, so every answer
 * of a long session cost more than the last. This layer lies directly above IndexedDB and stores
 *
 * - an active session as its first version plus one small patch per write (`sessionJournal`), with
 *   a short head row in `sessions` that carries the indexed fields;
 * - an Undo record as patches from the session version it was written beside;
 * - the pack journey inside an Undo record as a patch from a copy that is rarely rewritten.
 *
 * Everything above it (the engine, live queries, backups, synchronization, the change log) reads
 * and writes whole records exactly as before, in the same transactions. A session that ends is
 * written whole once and its journal is removed. Rows stored whole by earlier versions, backups
 * and tests are read as they are and take the new form with their next write.
 *
 * Versions are named by a random tag, so a remembered one is used only when the row read in the
 * current transaction still names it; an aborted write or another tab can never leave a stale one.
 */
export type JournalRow = {
  id: string;
  n: number;
  tag: string;
  base?: unknown;
  patch?: Patch;
  /** The size of a journey's stored copy, which decides when it is worth a new one. */
  size?: number;
};
type Version = { id: string; n: number; tag: string };
type Head = Pick<Session, 'id' | 'status' | 'startedAt'> & { journal: Omit<Version, 'id'> };
type StoredSession = Session | Head;
type StoredCheckpoint = Omit<UndoCheckpoint, 'session' | 'expectedSession'> & {
  live?: Version & { session: Patch | null; expected?: Patch | null };
  journey?: Version & { before: Patch | null; expected?: Patch | null };
  session?: Session;
  expectedSession?: Session;
};
const STORES = ['sessions', 'undoCheckpoints', 'sessionJournal'];
/** A session with this many patches is written whole again, so opening it stays quick. */
const MAX_PATCHES = 2000;

const { Promise: DexiePromise } = Dexie;
type Later<T> = ReturnType<typeof DexiePromise.resolve<T>>;
const all = <T>(values: PromiseLike<T>[]) => DexiePromise.all(values) as unknown as Later<T[]>;
const nothing = () => DexiePromise.resolve(undefined) as Later<undefined>;

const isHead = (row: unknown): row is Head => !!row && typeof row === 'object' && 'journal' in row;
const isStoredPatch = (row: unknown): row is StoredCheckpoint =>
  !!row && typeof row === 'object' && ('live' in row || 'journey' in row);

/** Test builds freeze what is shared, so code that modified a saved question would fail loudly. */
const checkShared = import.meta.env?.MODE === 'test' || import.meta.env?.VITE_FREEZE_SHARED === '1';
function freeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const item of Object.values(value)) freeze(item);
  }
  return value;
}

/** Recent versions by tag. They share their unchanged questions, so keeping a few costs little. */
const versions = new Map<string, unknown>();
const KEPT_VERSIONS = 24;
function remember(tag: string, value: unknown) {
  versions.delete(tag);
  versions.set(tag, value);
  if (versions.size > KEPT_VERSIONS) versions.delete(versions.keys().next().value!);
}
/** For tests: reads the stored journal again. */
export const forgetVersions = () => versions.clear();

/**
 * A version as its reader may use it: a new record whose questions, the immutable and by far the
 * largest part, are shared with the remembered one.
 */
function handOut(session: Session): Session {
  const { questions, ...rest } = session;
  return { ...structuredClone(rest), questions: questions.slice() } as Session;
}
/** What is remembered of a record its writer still holds. */
function keep(session: Session): Session {
  const kept = handOut(session);
  if (checkShared) kept.questions.forEach(freeze);
  return kept;
}

export function journalSessions(db: Dexie) {
  db.use({
    stack: 'dbcore',
    name: 'kotoba-session-journal',
    // Below every other layer, Dexie's own included: they all see whole records.
    level: -10,
    create: (down) => {
      const names = down.schema.tables.map(({ name }) => name);
      if (!STORES.every((name) => names.includes(name))) return down;
      return layer(down);
    },
  });
}

function layer(down: DBCore): DBCore {
  const sessions = down.table('sessions');
  const checkpoints = down.table('undoCheckpoints');
  const journal = down.table('sessionJournal');
  const status = sessions.schema.indexes.find(({ name }) => name === 'status')!;
  type Trans = DBCoreTransaction;

  const available = (trans: Trans) => {
    const { objectStoreNames } = trans as unknown as IDBTransaction;
    return STORES.every((name) => objectStoreNames.contains(name));
  };
  const everything = { type: 3, lower: undefined, upper: undefined } as const;
  const only = (value: unknown) => ({ type: 1, lower: value, upper: value }) as const;
  const entries = (id: string, from = 0) => ({
    index: journal.schema.primaryKey,
    range: { type: 2, lower: [id, from], upper: [id, Infinity] } as const,
  });
  /** The remembered version, or the one the journal holds. */
  function version<T>(trans: Trans, { id, n, tag }: Version): Later<T> {
    const known = versions.get(tag);
    if (known) {
      remember(tag, known);
      return DexiePromise.resolve(known as T) as Later<T>;
    }
    return journal.query({ trans, values: true, query: entries(id) }).then(({ result }) => {
      const rows = (result as JournalRow[]).slice(0, n + 1);
      if (rows.at(-1)?.tag !== tag || rows[0].base === undefined)
        throw new Error('The saved session is incomplete.');
      let value = rows[0].base as T;
      for (const row of rows.slice(1)) value = patched(value, row.patch);
      if (checkShared) freeze(value);
      remember(tag, value);
      return value;
    }) as Later<T>;
  }
  const current = (trans: Trans, head: Head) =>
    version<Session>(trans, { id: head.id, ...head.journal });

  const wholeSession = (trans: Trans, row: StoredSession | undefined) =>
    isHead(row) ? current(trans, row).then(handOut) : DexiePromise.resolve(row);
  function wholeCheckpoint(trans: Trans, row: StoredCheckpoint | undefined) {
    if (!isStoredPatch(row)) return DexiePromise.resolve(row as UndoCheckpoint | undefined);
    const { live, journey, ...rest } = row;
    return all<unknown>([
      live ? version<Session>(trans, live).catch(() => undefined) : nothing(),
      journey ? version<PackLearning>(trans, journey).catch(() => undefined) : nothing(),
    ]).then(([session, learning]) => {
      const whole = { ...rest } as UndoCheckpoint;
      // What it leans on is gone: a guard that never stands makes Undo unavailable, not an error.
      if ((live && !session) || (journey && !learning))
        return { ...whole, guard: 'unreadable', attemptId: undefined, createdSessions: [] };
      if (live) {
        whole.session = handOut(patched(session as Session, live.session ?? undefined));
        if (live.expected !== undefined)
          whole.expectedSession = handOut(patched(session as Session, live.expected ?? undefined));
      }
      if (journey) {
        const at = (patch: Patch | null) =>
          structuredClone(patched(learning as PackLearning, patch ?? undefined));
        whole.learning = at(journey.before);
        if (journey.expected !== undefined) whole.expectedLearning = at(journey.expected);
      }
      return whole;
    });
  }

  const heads = (trans: Trans) =>
    sessions
      .query({ trans, values: true, query: { index: status, range: only('active') } })
      .then(
        ({ result }) => new Map((result as StoredSession[]).filter(isHead).map((h) => [h.id, h])),
      );

  const clearJournal = (trans: Trans, id: string) =>
    journal.mutate({ trans, type: 'deleteRange', range: entries(id).range });
  /** Writes Undo records whole that lean on the journals about to be removed. */
  const releaseCheckpoints = (trans: Trans, ids: Set<string>) =>
    checkpoints
      .query({
        trans,
        values: true,
        query: { index: checkpoints.schema.primaryKey, range: everything },
      })
      .then(({ result }) =>
        all(
          (result as StoredCheckpoint[])
            .filter(({ live }) => live && ids.has(live.id))
            .map((row) =>
              wholeCheckpoint(trans, { ...row, journey: undefined }).then((whole) => {
                const { journey: _none, ...rest } = whole as StoredCheckpoint;
                return row.journey ? { ...rest, journey: row.journey } : rest;
              }),
            ),
        ),
      )
      .then((values) => (values.length ? write(checkpoints, trans, values) : nothing()));
  const write = (table: DBCoreTable, trans: Trans, values: unknown[]) =>
    table.mutate({ trans, type: 'put', values: values as object[] }).then((response) => {
      if (response.numFailures) throw Object.values(response.failures)[0];
    });

  type Mutation = Parameters<DBCoreTable['mutate']>[0];
  function mutateSessions(request: Mutation) {
    const { trans } = request;
    if (!available(trans)) return sessions.mutate(request);
    return heads(trans).then((known) => {
      if (request.type === 'delete' || request.type === 'deleteRange') {
        if (!known.size) return sessions.mutate(request);
        // Undo records are written whole before the versions they lean on disappear.
        const gone = (id: string) =>
          request.type === 'delete' ? request.keys.includes(id) : undefined;
        return releaseCheckpoints(
          trans,
          new Set([...known.keys()].filter((id) => gone(id) !== false)),
        )
          .then(() => sessions.mutate(request))
          .then((response) =>
            heads(trans)
              .then((left) =>
                all(
                  [...known.keys()]
                    .filter((id) => !left.has(id))
                    .map((id) => clearJournal(trans, id)),
                ),
              )
              .then(() => response),
          );
      }
      const values = request.values as Session[];
      const next = new Map<string, JournalRow>();
      const ended = new Set<string>();
      const whole = new Map<string, Session>();
      return all(
        values.map((value): PromiseLike<StoredSession> => {
          const head = known.get(value.id);
          if (value.status !== 'active') {
            if (head) ended.add(value.id);
            return DexiePromise.resolve(value as StoredSession);
          }
          const { id, startedAt } = value;
          const tag = crypto.randomUUID();
          const row = (n: number): Head => ({
            id,
            status: value.status,
            startedAt,
            journal: { n, tag },
          });
          if (!head || head.journal.n >= MAX_PATCHES) {
            if (head) ended.add(id);
            next.set(id, { id, n: 0, tag, base: value });
            whole.set(tag, value);
            return DexiePromise.resolve(row(0));
          }
          return current(trans, head).then((before) => {
            const patch = difference(before, value);
            if (!patch) return head;
            const n = head.journal.n + 1;
            next.set(id, { id, n, tag, patch });
            whole.set(tag, value);
            return row(n);
          });
        }),
      )
        .then((rows) => (ended.size ? releaseCheckpoints(trans, ended).then(() => rows) : rows))
        .then((rows) => sessions.mutate({ ...request, values: rows }))
        .then((response) => {
          // A refused row, such as an ID added twice, leaves its journal alone.
          const refused = new Set(
            Object.keys(response.failures ?? {}).map((at) => values[Number(at)].id),
          );
          const added = [...next.values()].filter(({ id }) => !refused.has(id));
          // The first version of a journal replaces whatever an earlier one left.
          const cleared = new Set([...ended, ...added.filter(({ n }) => !n).map(({ id }) => id)]);
          return all(
            [...cleared].filter((id) => !refused.has(id)).map((id) => clearJournal(trans, id)),
          )
            .then(() => (added.length ? write(journal, trans, added) : undefined))
            .then(() => {
              for (const { tag } of added) remember(tag, keep(whole.get(tag)!));
              return response;
            });
        });
    });
  }

  /** The journey of an Undo record as patches from a stored copy, and a new copy when needed. */
  function packJourney(trans: Trans, checkpoint: UndoCheckpoint) {
    const { learning, expectedLearning } = checkpoint;
    if (!learning) return nothing() as Later<StoredCheckpoint['journey']>;
    const id = `journey:${checkpoint.scope}`;
    const patches = (copy: PackLearning) => ({
      before: difference(copy, learning) ?? null,
      ...(expectedLearning ? { expected: difference(copy, expectedLearning) ?? null } : {}),
    });
    return journal.get({ trans, key: [id, 0] }).then((stored: JournalRow | undefined) => {
      if (stored) {
        const found = patches(stored.base as PackLearning);
        if (JSON.stringify(found).length * 4 <= Math.max(stored.size ?? 0, 4096))
          return { id, n: 0, tag: stored.tag, ...found };
      }
      const tag = crypto.randomUUID();
      const size = JSON.stringify(learning).length;
      return write(journal, trans, [{ id, n: 0, tag, base: learning, size }]).then(() => ({
        id,
        n: 0,
        tag,
        ...patches(learning),
      }));
    }) as Later<StoredCheckpoint['journey']>;
  }
  function mutateCheckpoints(request: Mutation) {
    const { trans } = request;
    if (!available(trans) || (request.type !== 'put' && request.type !== 'add'))
      return checkpoints.mutate(request);
    return all(
      (request.values as UndoCheckpoint[]).map((value) => {
        const { session, expectedSession, learning, expectedLearning, ...rest } = value;
        const live = session
          ? sessions.get({ trans, key: session.id }).then((head: StoredSession | undefined) => {
              if (!isHead(head)) return undefined;
              return current(trans, head).then((now) => ({
                id: head.id,
                ...head.journal,
                session: difference(now, session) ?? null,
                ...(expectedSession ? { expected: difference(now, expectedSession) ?? null } : {}),
              }));
            })
          : nothing();
        return all<unknown>([live, packJourney(trans, value)]).then(([at, journey]) => ({
          ...rest,
          ...(at ? { live: at } : { session, expectedSession }),
          ...(journey ? { journey } : { learning, expectedLearning }),
        }));
      }),
    ).then((values) => checkpoints.mutate({ ...request, values }));
  }

  type Whole = (trans: Trans, row: never) => PromiseLike<unknown>;
  /** Reads whole records through every way Dexie asks for them. */
  function readable(table: DBCoreTable, whole: Whole, stored: (row: unknown) => boolean) {
    const complete = (trans: Trans, rows: unknown[]) =>
      rows.some(stored)
        ? all(
            rows.map((row) =>
              stored(row) ? whole(trans, row as never) : DexiePromise.resolve(row),
            ),
          )
        : DexiePromise.resolve(rows);
    return {
      ...table,
      get: (request) =>
        table.get(request).then((row) => complete(request.trans, [row]).then(([value]) => value)),
      getMany: (request) => table.getMany(request).then((rows) => complete(request.trans, rows)),
      query: (request) =>
        table
          .query(request)
          .then((response) =>
            request.values
              ? complete(request.trans, response.result).then((result) => ({ ...response, result }))
              : response,
          ),
      openCursor: (request) => {
        if (!request.values || !available(request.trans)) return table.openCursor(request);
        // A cursor hands out its value at once, so the few records in parts are put together first.
        const parts =
          table === sessions
            ? heads(request.trans).then((found) => [...found.values()] as unknown[])
            : table
                .query({
                  trans: request.trans,
                  values: true,
                  query: { index: table.schema.primaryKey, range: everything },
                })
                .then(({ result }) => result.filter(stored) as unknown[]);
        const key = table.schema.primaryKey.extractKey as (row: unknown) => string;
        return parts
          .then((rows) =>
            complete(request.trans, rows).then(
              (values) => new Map(rows.map((row, i) => [key(row), values[i]])),
            ),
          )
          .then((ready) =>
            table.openCursor(request).then(
              (cursor) =>
                cursor &&
                (Object.create(cursor, {
                  key: { get: () => cursor.key },
                  primaryKey: { get: () => cursor.primaryKey },
                  value: { get: () => ready.get(String(cursor.primaryKey)) ?? cursor.value },
                  continue: { value: (next?: unknown) => cursor.continue(next) },
                  continuePrimaryKey: {
                    value: (next: unknown, primary: unknown) =>
                      cursor.continuePrimaryKey(next, primary),
                  },
                }) as typeof cursor),
            ),
          );
      },
    } satisfies DBCoreTable as DBCoreTable;
  }

  return {
    ...down,
    transaction(stores, mode, options) {
      return down.transaction(
        stores.includes('sessions') || stores.includes('undoCheckpoints')
          ? [...new Set([...stores, ...STORES])]
          : stores,
        mode,
        options,
      );
    },
    table(name) {
      if (name === 'sessions')
        return {
          ...readable(sessions, wholeSession as Whole, isHead),
          mutate: mutateSessions as DBCoreTable['mutate'],
        };
      if (name === 'undoCheckpoints')
        return {
          ...readable(checkpoints, wholeCheckpoint as Whole, isStoredPatch),
          mutate: mutateCheckpoints as DBCoreTable['mutate'],
        };
      return down.table(name);
    },
  };
}
