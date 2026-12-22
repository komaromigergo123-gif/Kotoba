import type Dexie from 'dexie';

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
const portable = (table: string) => table !== 'deviceState';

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
  });
}
