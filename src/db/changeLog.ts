import type Dexie from 'dexie';
import type { PromiseExtended } from 'dexie';

/**
 * A durable log of changed keys (v0.17.7). Every write to a portable table appends the keys it
 * names, in the very transaction that writes the rows, so the log can neither miss a committed
 * change nor hold one that was rolled back. Whatever was derived from the library as of entry N
 * is brought up to date by rereading only the rows the later entries name: the saved learning
 * history of the next start, the tables a page holds in memory, and synchronization.
 *
 * Entries are numbered without gaps: IndexedDB returns the numbers of an aborted transaction. A
 * reader that finds the entry after its own missing knows that older entries were dropped and
 * starts over from the tables, which stay the only authority.
 */
export type ChangeEntry = {
  seq: number;
  table: string;
  /** The changed primary keys; absent when the write named none, such as a cleared table. */
  keys?: string[];
};

/** Stores that hold this device's bookkeeping and derived records, never library content. */
export const DEVICE_TABLES = [
  'deviceState',
  'syncRows',
  'changeLog',
  'wordHistory',
  'sessionHistory',
  'sessionIndex',
  'derivedState',
  'staging',
  'sessionJournal',
  'sessionSnapshots',
  'syncSnapshots',
] as const;
export const isDeviceTable = (name: string) => (DEVICE_TABLES as readonly string[]).includes(name);

/** One entry never names more keys than this; a larger write is read as the whole table. */
const MAX_ENTRY_KEYS = 20_000;
/** Entries kept for readers that fall behind, such as synchronization while signed out. */
export const LOG_LIMIT = 20_000;

/** What each open transaction has already logged, so repeated writes of a row add one entry. */
const logged = new WeakMap<object, Map<string, Set<string> | null>>();

export function logChanges(db: Dexie) {
  db.use({
    stack: 'dbcore',
    name: 'kotoba-change-log',
    create: (down) => {
      const available = down.schema.tables.some((table) => table.name === 'changeLog');
      if (!available) return down;
      const log = down.table('changeLog');
      return {
        ...down,
        transaction(stores, mode, options) {
          const writes =
            mode === 'readwrite' &&
            !stores.includes('changeLog') &&
            stores.some((name) => !isDeviceTable(name));
          return down.transaction(writes ? [...stores, 'changeLog'] : stores, mode, options);
        },
        table(name) {
          const table = down.table(name);
          if (isDeviceTable(name)) return table;
          const append = (trans: Parameters<typeof table.mutate>[0]['trans'], keys?: unknown[]) => {
            // An upgrade from a version without the log has nothing derived to keep current.
            const stores = (trans as unknown as IDBTransaction).objectStoreNames;
            if (!stores.contains('changeLog')) return undefined;
            let tables = logged.get(trans);
            if (!tables) logged.set(trans, (tables = new Map()));
            const known = tables.get(name);
            if (known === null) return undefined;
            const named =
              keys &&
              keys.length <= MAX_ENTRY_KEYS &&
              keys.every((key): key is string => typeof key === 'string')
                ? known
                  ? keys.filter((key) => !known.has(key))
                  : keys
                : undefined;
            if (named && !named.length) return undefined;
            if (!named) tables.set(name, null);
            else if (known) named.forEach((key) => known.add(key));
            else tables.set(name, new Set(named));
            return log.mutate({
              type: 'add',
              trans,
              values: [{ table: name, ...(named ? { keys: [...named] } : {}) }],
            });
          };
          return {
            ...table,
            mutate(request) {
              const entry = append(
                request.trans,
                request.type === 'delete'
                  ? request.keys
                  : request.type === 'deleteRange'
                    ? undefined
                    : (request.keys ?? [
                        ...request.values.map((row) => table.schema.primaryKey.extractKey?.(row)),
                      ]),
              );
              const result = table.mutate(request);
              if (!entry) return result;
              // The write reports its own failure; an unwritable log fails the transaction too.
              const logged = entry
                .then((record) => {
                  if (record.numFailures) throw record.failures[0];
                })
                .catch((error) => {
                  // A caller can catch a write error inside the transaction. An unlogged
                  // write must still never commit, even in that case.
                  request.trans.abort();
                  throw error;
                });
              logged.catch(() => undefined);
              return result.then((response) => logged.then(() => response));
            },
          };
        },
      };
    },
  });
}

type LogTable = Dexie.Table<ChangeEntry, number>;

/** The newest entry's number, or 0; call inside the transaction that reads the rows. */
export const lastChange = (log: LogTable) =>
  log
    .orderBy('seq')
    .lastKey()
    .then((key) => Number(key ?? 0));

export type Changes = {
  /** The newest entry these changes include. */
  seq: number;
  /** Changed keys per table; `null` for a whole table. */
  tables: Map<string, Set<string> | null>;
};

/**
 * Everything written after entry `since`, or undefined when entries in between were dropped. Call
 * inside the transaction that then reads the rows, so rows and log describe the same moment.
 * Dexie's own promises, not async functions: study transactions wait for it several calls deep.
 */
export const changesAfter = (log: LogTable, since: number): PromiseExtended<Changes | undefined> =>
  log
    .where('seq')
    .above(since)
    .toArray()
    .then((entries) => {
      if (!entries.length)
        // The newest entry is never dropped: a reader past the end belongs to another database.
        return lastChange(log).then((last) =>
          last === since ? { seq: since, tables: new Map() } : undefined,
        );
      if (entries.some((entry, i) => entry.seq !== since + 1 + i)) return undefined;
      const tables: Changes['tables'] = new Map();
      for (const { table, keys } of entries) {
        if (!keys) tables.set(table, null);
        else {
          const known = tables.get(table);
          if (known) keys.forEach((key) => known.add(key));
          else if (known === undefined) tables.set(table, new Set(keys));
        }
      }
      return { seq: entries.at(-1)!.seq, tables };
    });

/** Drops entries no reader is expected to need, once a quarter more than `keep` have gathered. */
export async function trimLog(log: LogTable, keep = LOG_LIMIT) {
  const last = await lastChange(log);
  const first = Number((await log.orderBy('seq').firstKey()) ?? last);
  if (last - first < keep * 1.25) return;
  await log
    .where('seq')
    .belowOrEqual(last - keep)
    .delete();
}
