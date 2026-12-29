import type { Backup } from '../backup/snapshot';
import { RetryableSyncError } from './errors';
import { RowEngine } from './rowEngine';
import { EMPTY_DIGEST, toggle } from './rowHash';
import { createRowRemote, type RemoteRow, type RowRemote } from './rowRemote';
import { portableTables } from './snapshot';

/**
 * One account that keeps rows, in memory: the contract of the SQL functions for tests and
 * benchmarks. `rowSync.test.ts` runs the same engine against the real SQL.
 */
export function createMemoryAccount() {
  type Row = { r: number; text: string | null; hash: string };
  const rows = new Map<string, Row>();
  const receipts = new Map<string, { revision: number; hash: string }>();
  let revision = 0;
  let adopted = 0;
  let digest = EMPTY_DIGEST;
  let bytes = 0;
  let live = 0;
  let lose = false;
  const remote = (owner: string): RowRemote => {
    const { prepare } = createRowRemote(owner);
    return {
      prepare,
      verify: async () => {},
      settled: async () => {},
      receipt: async (id) => receipts.get(id) ?? null,
      pull: async (since) => ({
        head: { revision, rows: revision ? live : null, adopted, bytes, digest },
        complete: revision > 0 && since < adopted,
        changes: [...rows].flatMap(([key, { r, text }]): RemoteRow[] => {
          if (r <= since || (!since && text === null)) return [];
          const at = key.indexOf('/');
          return [
            {
              t: key.slice(0, at),
              id: key.slice(at + 1),
              r,
              d: text === null ? null : (JSON.parse(text) as Record<string, unknown>),
            },
          ];
        }),
      }),
      commit: async (id, { hash }, commit) => {
        const known = receipts.get(id);
        if (known) return known.revision;
        if (commit.revision !== revision)
          throw new RetryableSyncError('Another device changed the server.', 'contention');
        const next = new Map<string, Row | undefined>();
        let [nextDigest, nextLive, nextBytes] = [digest, live, bytes];
        for (const { table, id: row, text, hash: rowHash } of commit.rows) {
          const key = `${table}/${row}`;
          const old = rows.get(key);
          if (old && old.text !== null) {
            nextDigest = toggle(nextDigest, old.hash);
            nextLive--;
            nextBytes -= old.text.length;
          }
          if (text !== null) {
            nextDigest = toggle(nextDigest, rowHash);
            nextLive++;
            nextBytes += text.length;
          }
          next.set(key, { r: revision + 1, text, hash: rowHash });
        }
        if (nextDigest !== commit.digest || nextLive !== commit.live)
          throw Object.assign(new Error('The resulting library is not the one expected'), {
            code: 'P0409',
          });
        for (const [key, row] of next) rows.set(key, row!);
        [digest, live, bytes] = [nextDigest, nextLive, nextBytes];
        revision++;
        adopted ||= revision;
        receipts.set(id, { revision, hash });
        if (lose) {
          lose = false;
          throw new Error('Network lost after commit');
        }
        return revision;
      },
    };
  };
  return {
    remote,
    loseAcknowledgement: () => {
      lose = true;
    },
    forgetReceipts: () => receipts.clear(),
    /** Another device commits without a visible change. */
    touch: () => {
      revision++;
    },
    size: () => bytes,
    snapshot() {
      const tables = Object.fromEntries(portableTables.map((name) => [name, [] as unknown[]]));
      for (const [key, { text }] of rows)
        if (text !== null) tables[key.slice(0, key.indexOf('/'))].push(JSON.parse(text));
      return {
        revision,
        snapshot: revision
          ? ({ ...tables, format: 'kotoba', version: 16, exportedAt: '' } as unknown as Backup)
          : null,
      };
    },
    engine(owner: string) {
      const own = remote(owner);
      const engine = new RowEngine(own, owner);
      const since = async () => {
        const { readSyncState } = await import('./engine');
        return own.pull((await readSyncState())?.revision ?? 0);
      };
      return {
        connect: async (upload = false, library?: string) =>
          engine.connect((await since())!, upload, library),
        sync: async (thorough = false) => engine.sync((await since())!, thorough),
        resolve: async (...args: Parameters<import('./engine').SyncEngine['resolve']>) =>
          engine.resolve((await since())!, ...args),
      };
    },
  };
}
