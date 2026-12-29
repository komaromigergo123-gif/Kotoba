import { RangeSet, type default as Dexie, type ObservabilitySet } from 'dexie';
import { isDeviceTable } from './changeLog';

/**
 * Local change marker (A15). It advances whenever a write to a portable table is requested in this
 * tab, before that write can commit, and whenever Dexie reports a committed portable change from
 * another tab or the database is (re)opened. Synchronization may reuse content it read while the
 * marker stayed unchanged; IndexedDB orders a later read after every write requested before it, so
 * an unchanged marker means no write could be missing from that content. A late cross-tab report
 * only delays an upload; the apply transaction still rechecks the complete local state.
 */
let marker = 0;
export const localChangeMarker = () => marker;
const portable = (table: string) => !isDeviceTable(table);

/**
 * Per-table content versions for work derived from a whole table (v0.17.0). A version changes when
 * a write is requested in this tab, when that write's transaction ends, when another tab's commit
 * is reported and on every open. While a write in this tab is uncommitted there is no version, so
 * nothing read from an open or aborted transaction is ever reused.
 */
const versions = new Map<string, number>();
const uncommitted = new Map<string, number>();
const bump = (table: string) => versions.set(table, (versions.get(table) ?? 0) + 1);
let opened = 0;
export const tableVersion = (table: string) =>
  uncommitted.get(table) ? undefined : `${opened}:${versions.get(table) ?? 0}`;
/**
 * Keys written to each portable table, in order (v0.17.6), so synchronization reads the rows that
 * changed instead of the library. A write is recorded when it is requested and again when its
 * commit is reported; `null` stands for a change that names no keys, which needs the whole table.
 * Entries are dropped once a reader has taken them, and a reader that missed any starts over.
 */
let sequence = 0;
let dropped = 0;
const written = new Map<string, Map<string | null, number>>();
const MAX_KEYS = 20_000;
function record(table: string, keys: Iterable<unknown> | undefined) {
  sequence++;
  let own = written.get(table);
  if (!own) written.set(table, (own = new Map()));
  if (keys)
    for (const key of keys) {
      if (typeof key !== 'string' || own.size > MAX_KEYS) {
        own.clear();
        own.set(null, sequence);
        return;
      }
      own.set(key, sequence);
    }
  else own.set(null, sequence);
}
export type ChangeSet = {
  sequence: number;
  /** Changed keys per table; `null` for a whole table. Absent when earlier changes were dropped. */
  tables?: Record<string, string[] | null>;
};
/** Everything written after `since`, which the caller has taken into account from now on. */
export function changesSince(since: number): ChangeSet {
  if (since < dropped) {
    written.clear();
    dropped = sequence;
    return { sequence };
  }
  const tables: Record<string, string[] | null> = {};
  for (const [table, keys] of written) {
    for (const [key, at] of keys) if (at <= since) keys.delete(key);
    if (keys.size) tables[table] = keys.has(null) ? null : [...(keys.keys() as Iterable<string>)];
  }
  dropped = Math.max(dropped, since);
  return { sequence, tables };
}
const writing = new WeakMap<object, Set<string>>();
function trackWrite(table: string, trans: object) {
  bump(table);
  const tables = writing.get(trans) ?? new Set<string>();
  writing.set(trans, tables);
  if (tables.has(table)) return;
  tables.add(table);
  uncommitted.set(table, (uncommitted.get(table) ?? 0) + 1);
  const ended = () => {
    uncommitted.set(table, uncommitted.get(table)! - 1);
    bump(table);
  };
  // Exactly one of the two events ends an IndexedDB transaction.
  (trans as IDBTransaction).addEventListener('complete', ended);
  (trans as IDBTransaction).addEventListener('abort', ended);
}

/** The primary keys a commit report names under `prefix`; undefined when it names a range. */
export function changedKeys(parts: ObservabilitySet, prefix: string) {
  const primary = parts[prefix];
  const deleted = parts[`${prefix}:dels`];
  if (!primary && !deleted) return undefined;
  const keys = new Set<string>();
  for (const tree of [primary, deleted]) {
    if (!tree) continue;
    for (const { from, to } of RangeSet(tree)) {
      if (typeof from !== 'string' || from !== to) return undefined;
      keys.add(from);
    }
  }
  return keys;
}

export function trackLocalChanges(db: Dexie, DexieStatic: typeof Dexie) {
  db.use({
    stack: 'dbcore',
    name: 'kotoba-change-marker',
    create: (down) => ({
      ...down,
      table(name) {
        const table = down.table(name);
        if (!portable(name)) return table;
        return {
          ...table,
          mutate(request) {
            marker++;
            trackWrite(name, request.trans);
            record(
              name,
              request.type === 'delete'
                ? request.keys
                : request.type === 'deleteRange'
                  ? undefined
                  : (request.keys ??
                    request.values.map((row) => table.schema.primaryKey.extractKey?.(row))),
            );
            return table.mutate(request);
          },
        };
      },
    }),
  });
  // Sticky: every (re)open, not only the first, may expose writes made while closed.
  db.on(
    'ready',
    () => {
      marker++;
      opened++;
      written.clear();
      dropped = ++sequence;
    },
    true,
  );
  DexieStatic.on('storagemutated', (parts) => {
    const prefix = `idb://${db.name}/`;
    const changed = new Set(
      Object.keys(parts)
        .filter((key) => key.startsWith(prefix))
        .map((key) => key.slice(prefix.length).split('/')[0])
        .filter(portable),
    );
    if (changed.size) marker++;
    changed.forEach(bump);
    changed.forEach((table) => record(table, changedKeys(parts, `${prefix}${table}/`)));
  });
}
