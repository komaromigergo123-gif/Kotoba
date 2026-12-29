import type { Table } from 'dexie';
import { createBackup, readCheckpoints, type Backup } from '../backup/snapshot';
import { db } from '../db/database';
import { changesSince, type ChangeSet } from '../db/changes';
import { cleanCorrection, cleanSession } from '../domain/legacyVocabulary';
import { now } from '../domain/models';
import { canonical, content, contentOfTables, withAccountPreferences } from './snapshot';

export type LocalRead = { local: Backup; content: string };
/** Reads this device's library as it synchronizes, with the account's device preferences. */
export type LocalReader = {
  /** `thorough` reads every row again whatever was remembered. */
  read(base: string, thorough: boolean): Promise<LocalRead>;
};

/**
 * Tables that grow with study or vocabulary. Rows are kept with their canonical text between
 * synchronizations; the small, derived or device-dependent tables are read every time.
 */
const kept = {
  words: (row: unknown) => row,
  packs: (row: unknown) => row,
  folders: (row: unknown) => row,
  examples: (row: unknown) => row,
  sessions: cleanSession as (row: never) => unknown,
  attempts: (row: unknown) => row,
  metadata: (row: unknown) => row,
  packLearning: (row: unknown) => row,
  corrections: cleanCorrection as (row: never) => unknown,
  studyTime: (row: unknown) => row,
} as const;
type Kept = keyof typeof kept;
const names = Object.keys(kept) as Kept[];
/** Rows read by one transaction while a table is read whole, so an answer never waits for it. */
const CHUNK = { sessions: 40, default: 1000 };
/** Everything is read again after this long, whatever changes were reported. */
const REMEMBER_MS = 5 * 60_000;
const MAX_ROUNDS = 5;

type Row = { row: unknown; text: string };
type Memory = {
  rows: Map<string, Row>;
  /** Keys in primary-key order; undefined after a row was added or removed. */
  order?: string[];
  joined?: string;
};
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The background reader (v0.17.6). Each synchronization reads only the rows written since the
 * previous one, in short transactions, instead of holding every table while the whole library is
 * loaded. `page` asks the page that studies for the keys it wrote; this context's own tracker
 * covers its writes and the commits other tabs report.
 *
 * A result is used only if neither tracker names a further change after its last read, so it is
 * the library as it was at one moment. If changes keep arriving the library is read whole in one
 * transaction, as before. Applying a remote library still rechecks the complete local one.
 */
export function createLocalReader(page: (since: number) => Promise<ChangeSet>): LocalReader {
  let memory: Map<Kept, Memory> | undefined;
  let readAt = 0;
  let ownSeen = -1;
  let pageSeen = -1;
  const stale = new Map<Kept, Set<string> | null>();

  /** Collects changes from both trackers. Returns whether there were any for a portable table. */
  async function collect() {
    const changes = [changesSince(ownSeen), await page(pageSeen)];
    ownSeen = changes[0].sequence;
    pageSeen = changes[1].sequence;
    let any = false;
    for (const { tables } of changes) {
      if (!tables) {
        any = true;
        names.forEach((name) => stale.set(name, null));
        continue;
      }
      for (const [name, keys] of Object.entries(tables)) {
        any = true;
        if (!(name in kept)) continue;
        const known = stale.get(name as Kept);
        if (known === null) continue;
        if (!keys) stale.set(name as Kept, null);
        else stale.set(name as Kept, new Set([...(known ?? []), ...keys]));
      }
    }
    return any;
  }
  const entry = (name: Kept, raw: unknown): Row => {
    const row = kept[name](raw as never);
    return { row, text: canonical(row) };
  };
  async function readWhole(name: Kept) {
    const table = db.table(name) as Table<unknown, string>;
    const size = name === 'sessions' ? CHUNK.sessions : CHUNK.default;
    const rows = new Map<string, Row>();
    let after: string | undefined;
    for (;;) {
      const from = after === undefined ? table.toCollection() : table.where(':id').above(after);
      const part = await from.limit(size).toArray();
      for (const raw of part) {
        after = keyOf(table, raw);
        rows.set(after, entry(name, raw));
      }
      if (part.length < size) break;
    }
    return { rows, order: [...rows.keys()] } satisfies Memory;
  }
  /** The state at one moment, or undefined when something was written meanwhile. */
  async function attempt() {
    memory ??= new Map();
    for (const name of names)
      if (!memory.has(name) || stale.get(name) === null) {
        // Forgotten first: whatever is written during the read is reported afterwards.
        stale.delete(name);
        memory.set(name, await readWhole(name));
        await collect();
      }
    if ([...stale.values()].includes(null)) return undefined;
    const taken = new Map(stale);
    stale.clear();
    const small = await db.transaction('r', db.library, async () => {
      for (const [name, keys] of taken) {
        if (!keys?.size) continue;
        const ids = [...keys];
        const found = await (db.table(name) as Table<unknown, string>).bulkGet(ids);
        const held = memory!.get(name)!;
        held.joined = undefined;
        ids.forEach((id, i) => {
          const raw = found[i];
          if (raw === undefined ? held.rows.has(id) : !held.rows.has(id)) held.order = undefined;
          if (raw === undefined) held.rows.delete(id);
          else held.rows.set(id, entry(name, raw));
        });
      }
      return { settings: await db.settings.toArray(), undoCheckpoints: await readCheckpoints() };
    });
    return (await collect()) ? undefined : small;
  }
  return {
    async read(base, thorough) {
      if (thorough || Date.now() - readAt > REMEMBER_MS) memory = undefined;
      if (!memory) readAt = Date.now();
      try {
        await collect();
        for (let round = 0; round < MAX_ROUNDS; round++) {
          const small = await attempt();
          if (!small) continue;
          const tables = {} as Record<Kept, unknown[]>;
          const texts = {} as Record<Kept, string>;
          for (const name of names) {
            const held = memory!.get(name)!;
            held.order ??= [...held.rows.keys()].sort(compare);
            held.joined ??= held.order.map((id) => held.rows.get(id)!.text).join(',');
            tables[name] = held.order.map((id) => held.rows.get(id)!.row);
            texts[name] = held.joined;
          }
          const local = withAccountPreferences(
            {
              ...(tables as unknown as Backup),
              ...small,
              format: 'kotoba',
              version: 16,
              exportedAt: now(),
            },
            base,
          );
          return { local, content: contentOfTables(local, texts) };
        }
      } catch (error) {
        // Nothing half-updated is reused.
        memory = undefined;
        throw error;
      }
      memory = undefined;
      return wholeRead(base);
    },
  };
}
const keyOf = (table: Table<unknown, string>, row: unknown) =>
  (row as Record<string, string>)[table.schema.primKey.keyPath as string];
/** The complete library in one transaction. */
export async function wholeRead(base: string): Promise<LocalRead> {
  const local = withAccountPreferences(await createBackup(), base);
  return { local, content: content(local) };
}
