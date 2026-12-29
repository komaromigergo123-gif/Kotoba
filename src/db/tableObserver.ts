import Dexie, { type ObservabilitySet, type PromiseExtended, type Table } from 'dexie';
import { changesAfter, lastChange, type ChangeEntry } from './changeLog';
import { timed } from '../app/startup';

export type Row = { id: string };
export const byId = (a: Row, b: Row) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Rows in primary-key order after the rows named by `ids` became `added` (or were deleted). */
export function mergeRows<T extends Row>(rows: T[], ids: Set<string>, added: T[]) {
  // An answer usually changes one key. Locate its slot without visiting every old attempt.
  if (ids.size === 1) {
    const [id] = ids;
    let low = 0;
    let high = rows.length;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (rows[mid].id < id) low = mid + 1;
      else high = mid;
    }
    const next = rows.slice();
    const removed = next.splice(low, rows[low]?.id === id ? 1 : 0, ...added);
    return { rows: next, removed };
  }
  const next: T[] = [];
  const removed: T[] = [];
  const replacements = [...added].sort(byId);
  let offset = 0;
  // Preserve IndexedDB primary-key order.
  for (const row of rows) {
    while (offset < replacements.length && byId(replacements[offset], row) <= 0)
      next.push(replacements[offset++]);
    if (ids.has(row.id)) removed.push(row);
    else next.push(row);
  }
  next.push(...replacements.slice(offset));
  return { rows: next, removed };
}

/** More changed rows than this are read with the rest of the table. */
const maxIncrementalKeys = 4096;

/** What a table's rows were made into, as of one entry of the change log. */
export type Held<State> = { state: State; seq: number };
export type View<T extends Row, State> = {
  label: string;
  build: (rows: T[]) => State;
  update: (state: State, ids: Set<string>, added: T[]) => State;
  /**
   * An earlier state this device saved, read before anything else (v0.17.7). It may lag behind the
   * table: the change log names what to reread. Undefined reads the table.
   */
  saved?: {
    tables: Table[];
    read: () => Promise<Held<State> | undefined>;
    /** Whether the state agrees with the table it came from, checked once after the first read. */
    valid: (state: State) => Promise<boolean>;
  };
};
type Observer<State> = { held: () => Held<State> | undefined };
const observers = new WeakMap<Table, Observer<unknown>>();
type LogDb = Table['db'] & { changeLog: Table<ChangeEntry, number> };

/** Brings a held state to the present; call in a transaction over the table and the change log. */
function advance<T extends Row, State>(
  table: Table<T, string>,
  view: Pick<View<T, State>, 'update'>,
  held: Held<State>,
): PromiseExtended<Held<State> | undefined> {
  return changesAfter((table.db as LogDb).changeLog, held.seq).then((changes) => {
    if (!changes) return undefined;
    const keys = changes.tables.get(table.name);
    if (keys === null || (keys && keys.size > maxIncrementalKeys)) return undefined;
    if (!keys?.size) return { state: held.state, seq: changes.seq };
    return table.bulkGet([...keys]).then((rows) => ({
      state: view.update(
        held.state,
        keys,
        rows.filter((row) => row !== undefined),
      ),
      seq: changes.seq,
    }));
  });
}

/**
 * Follows a table's committed changes, including other tabs' (the approach of the attempt history,
 * shared since v0.17.0). The first read and every reopening read the whole table or the state saved
 * for it; an ordinary write reads only the rows the change log names (v0.17.7), so saving an answer
 * never reloads the library or every saved session.
 */
export function observeTable<T extends Row, State>(
  table: Table<T, string>,
  view: View<T, State>,
  /** `from` is the saved state a first read started from. */
  publish: (state: State, seq: number, from?: Held<State>) => void,
  fail: (error: unknown) => void,
) {
  const db = table.db as LogDb;
  const prefix = `idb://${db.name}/${table.name}/`;
  let current: Held<State> | undefined;
  let pending = true;
  let running = false;
  let stopped = false;
  let useSaved = true;
  let from: Held<State> | undefined;
  const observer: Observer<State> = { held: () => current };
  observers.set(table, observer as Observer<unknown>);
  const readWhole = async () => ({
    state: view.build(await table.toArray()),
    seq: await lastChange(db.changeLog),
  });
  async function first() {
    const { saved } = view;
    if (saved && useSaved) {
      useSaved = false;
      const found = await db.transaction('r', [table, db.changeLog, ...saved.tables], async () => {
        // Damaged records are derived again, never an error.
        const held = await saved.read().catch(() => undefined);
        try {
          const next = held && (await advance(table, view, held));
          if (!next || !(await saved.valid(next.state))) return undefined;
          from = held;
          return next;
        } catch {
          return undefined;
        }
      });
      if (found) return found;
    }
    return db.transaction('r', [table, db.changeLog], readWhole);
  }
  async function refresh() {
    if (running || stopped || !db.isOpen()) return;
    running = true;
    try {
      while (!stopped && pending) {
        pending = false;
        const before = current;
        current = before
          ? await db.transaction(
              'r',
              [table, db.changeLog],
              async () => (await advance(table, view, before)) ?? (await readWhole()),
            )
          : await timed(view.label, first);
        if (!stopped && current.state !== before?.state) {
          publish(current.state, current.seq, from);
          from = undefined;
        }
      }
    } catch (error) {
      current = undefined;
      pending = true;
      if (!stopped && db.isOpen()) fail(error);
    } finally {
      running = false;
    }
  }
  const rebuild = () => {
    current = undefined;
    pending = true;
    // The database's ready listener must return before using its ordinary table API.
    queueMicrotask(() => void refresh());
  };
  const changed = (parts: ObservabilitySet) => {
    if (!Object.keys(parts).some((key) => key.startsWith(prefix))) return;
    pending = true;
    void refresh();
  };
  Dexie.on.storagemutated.subscribe(changed);
  db.on('ready', rebuild, true);
  return () => {
    stopped = true;
    if (observers.get(table) === observer) observers.delete(table);
    db.on.ready.unsubscribe(rebuild);
    Dexie.on.storagemutated.unsubscribe(changed);
  };
}

/**
 * The observed state of a table as the current transaction sees it, including its own writes
 * (v0.17.7): what the page already holds plus the rows the change log names since. When
 * nothing usable is held or the transaction does not cover the log, `read` reads the table.
 */
export function heldInTransaction<T extends Row, State>(
  table: Table<T, string>,
  view: Pick<View<T, State>, 'update'>,
  read: () => PromiseExtended<State>,
): PromiseExtended<State> {
  const names = Dexie.currentTransaction?.storeNames;
  const held = observers.get(table)?.held() as Held<State> | undefined;
  if (!held || !names?.includes('changeLog') || !names.includes(table.name)) return read();
  return advance(table, view, held).then((next) => next?.state ?? read());
}

const rowsView = <T extends Row>(table: Table<T, string>): View<T, T[]> => ({
  label: `${table.name}-query`,
  build: (rows) => rows,
  update: (rows, ids, added) => mergeRows(rows, ids, added).rows,
});

/** The table's rows, as `table.toArray()` returns them, kept current. */
export const observeRows = <T extends Row>(
  table: Table<T, string>,
  publish: (rows: T[]) => void,
  fail: (error: unknown) => void,
) => observeTable<T, T[]>(table, rowsView(table), publish, fail);

/**
 * `table.toArray()` for a transaction over `db.library`, answered from the rows the page holds
 * where possible. The rows are shared with the page and must not be modified.
 */
export const allRows = <T extends Row>(table: Table<T, string>) =>
  heldInTransaction(table, rowsView(table), () => table.toArray());
