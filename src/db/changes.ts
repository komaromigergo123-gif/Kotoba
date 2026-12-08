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
    },
    true,
  );
  DexieStatic.on('storagemutated', (parts) => {
    const prefix = `idb://${db.name}/`;
    if (
      Object.keys(parts).some(
        (key) => key.startsWith(prefix) && portable(key.slice(prefix.length).split('/')[0]),
      )
    )
      marker++;
  });
}
