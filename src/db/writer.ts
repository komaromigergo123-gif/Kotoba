import type Dexie from 'dexie';

/**
 * Outdated-tab protection (v0.17.0, issue #22 decision 47). A release that older code must not
 * write beside raises the database version. Dexie lets an older tab open such a database (A51),
 * so every write checks the version of the very transaction it runs in: once another tab has
 * upgraded the database, this tab stays readable and refuses to write. Tabs of v0.16.9 and
 * earlier have no such check.
 */
let outdated = false;
const listeners = new Set<() => void>();
export const isOutdatedTab = () => outdated;
export function subscribeOutdated(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function markOutdated() {
  if (outdated) return;
  outdated = true;
  listeners.forEach((listener) => listener());
}
export class OutdatedTabError extends Error {
  constructor() {
    super('Kotoba was updated in another tab. Reload this tab to continue. Nothing was changed.');
    this.name = 'OutdatedTabError';
  }
}

export function refuseOutdatedWrites(db: Dexie) {
  // Dexie stores its version numbers multiplied by ten.
  const newer = (version: number | undefined) => (version ?? 0) > Math.round(db.verno * 10);
  db.use({
    stack: 'dbcore',
    name: 'kotoba-outdated-tab',
    create: (down) => ({
      ...down,
      table(name) {
        const table = down.table(name);
        return {
          ...table,
          mutate(request) {
            const { db: opened } = request.trans as unknown as IDBTransaction;
            if (newer(opened?.version)) {
              markOutdated();
              return Promise.reject(new OutdatedTabError());
            }
            return table.mutate(request);
          },
        };
      },
    }),
  });
  // Another tab is upgrading: the connection closes and reopens at the newer version.
  db.on('versionchange', (event) => {
    if (newer(event.newVersion ?? 0)) markOutdated();
  });
  // Sticky: a reopened connection may already be newer.
  db.on(
    'ready',
    () => {
      if (newer(db.backendDB()?.version)) markOutdated();
    },
    true,
  );
}
