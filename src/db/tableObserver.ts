import Dexie, { RangeSet, type ObservabilitySet, type Table } from 'dexie';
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

const maxIncrementalKeys = 128;

/**
 * Follows a table's committed changes, including other tabs' (the approach of the attempt history,
 * shared since v0.17.0). The first read and every range change or reopening read the whole table;
 * an ordinary write reads only the rows it changed, so saving an answer never reloads the library
 * or every saved session.
 */
export function observeTable<T extends Row, State>(
  table: Table<T, string>,
  {
    label,
    build,
    update,
  }: {
    label: string;
    build: (rows: T[]) => State;
    update: (state: State, ids: Set<string>, added: T[]) => State;
  },
  publish: (state: State) => void,
  fail: (error: unknown) => void,
) {
  const db = table.db;
  const prefix = `idb://${db.name}/${table.name}/`;
  let current: { state: State } | undefined;
  let pending: Set<string> | undefined = new Set(); // undefined requests a full rebuild
  let running = false;
  let stopped = false;
  async function refresh() {
    if (running || stopped || !db.isOpen()) return;
    running = true;
    try {
      while (!stopped) {
        const ids = pending;
        pending = new Set();
        if (!ids || !current) {
          const rows = await timed(label, () => table.toArray());
          current = { state: build(rows) };
        } else if (ids.size) {
          const added = (await table.bulkGet([...ids])).filter((row) => row !== undefined);
          current = { state: update(current.state, ids, added) };
        }
        if (pending?.size === 0) {
          if (!stopped) publish(current.state);
          break;
        }
      }
    } catch (error) {
      pending = undefined;
      if (!stopped && db.isOpen()) fail(error);
    } finally {
      running = false;
    }
  }
  const rebuild = () => {
    pending = undefined;
    // The database's ready listener must return before using its ordinary table API.
    queueMicrotask(() => void refresh());
  };
  const changed = (parts: ObservabilitySet) => {
    const affected = Object.keys(parts).filter((key) => key.startsWith(prefix));
    if (!affected.length) return;
    const primary = parts[prefix];
    const deleted = parts[`${prefix}:dels`];
    if (!primary && !deleted) return rebuild();
    for (const tree of [primary, deleted]) {
      if (!tree || !pending) continue;
      for (const { from, to } of RangeSet(tree)) {
        if (typeof from !== 'string' || from !== to || pending.size >= maxIncrementalKeys)
          return rebuild();
        pending.add(from);
      }
    }
    void refresh();
  };
  Dexie.on.storagemutated.subscribe(changed);
  db.on('ready', rebuild, true);
  return () => {
    stopped = true;
    db.on.ready.unsubscribe(rebuild);
    Dexie.on.storagemutated.unsubscribe(changed);
  };
}

/** The table's rows, as `table.toArray()` returns them, kept current. */
export const observeRows = <T extends Row>(
  table: Table<T, string>,
  publish: (rows: T[]) => void,
  fail: (error: unknown) => void,
) =>
  observeTable<T, T[]>(
    table,
    {
      label: `${table.name}-query`,
      build: (rows) => rows,
      update: (rows, ids, added) => mergeRows(rows, ids, added).rows,
    },
    publish,
    fail,
  );
