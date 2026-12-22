import { db } from '../db/database';
import { MAX_LOCAL_BACKUP_BYTES } from '../backup/capacity';
import type { Backup } from '../backup/snapshot';
import { utf8Length } from '../domain/utf8';
import { generationOf } from '../study/generation';
import { cloud } from './client';
import type { AcknowledgedBase, Remote, Transport } from './engine';
import { checkedSnapshot, portableTables, rowId, setSyncLimit, snapshotDelta } from './snapshot';
import { checkOwner, createTransport, remoteError, sha256 } from './transport';

/**
 * Incremental history synchronization (v0.17.0, issue #22 decision 65): the client side of
 * supabase/pending/20261222120000_incremental_history_v0170.sql. It is one more `Transport`, so
 * the engine's comparison, merge, receipts and conflicts are the ones used with whole snapshots.
 * A download is the acknowledged library plus the rows changed since; an upload is a delta sent
 * in verified parts and applied by one atomic commit. Interrupted work continues where it
 * stopped. The released application does not use it (`selectTransport`).
 */
const PART_BYTES = 2 * 1024 * 1024;
const downloadKey = 'sync-download';
const pagePrefix = 'sync-download-page-';
type Head = { revision: number; format: number; rows: number; bytes: number };
type RowChange = { t: string; id: string; r: number; d: Record<string, unknown> | null };
type Cursor = { revision: number; table: string; id: string };
type Download = {
  owner: string;
  since: number;
  /** Start of the window being read: `since`, then the end of the previous window. */
  from: number;
  /** Changes up to here are being read; the account may move on meanwhile. */
  until: number;
  cursor?: Cursor;
  pages: number;
};
export class IncompleteDownloadError extends Error {
  constructor() {
    super('The downloaded library was incomplete. Local data is preserved.');
    this.name = 'IncompleteDownloadError';
  }
}

export const isMissingFunction = (code?: string) => code === 'PGRST202' || code === '42883';

async function call<T>(expectedOwner: string, name: string, args: object, operation: string) {
  const { data, error, status } = await cloud!
    .rpc(name, args)
    .setHeader('Authorization', await checkOwner(expectedOwner));
  if (error) throw remoteError(error, status, operation);
  return data as T;
}

/** Splits a delta into parts of about `limit` bytes; one row is never divided. */
export function deltaParts(delta: ReturnType<typeof snapshotDelta>, limit = PART_BYTES) {
  type Tables = Record<string, { upsert: unknown[]; remove: string[] }>;
  const parts: string[] = [];
  let tables: Tables = {};
  let size = 0;
  const flush = () => {
    parts.push(JSON.stringify({ format: 'kotoba-delta', tables }));
    tables = {};
    size = 0;
  };
  const add = (name: string, kind: 'upsert' | 'remove', value: unknown) => {
    const bytes = utf8Length(JSON.stringify(value)) + 1;
    if (size && size + bytes > limit) flush();
    tables[name] ??= { upsert: [], remove: [] };
    (tables[name][kind] as unknown[]).push(value);
    size += bytes;
  };
  // Removals first, so a record that changed its identity never collides across parts.
  for (const [name, change] of Object.entries(delta.tables))
    for (const id of change.remove) add(name, 'remove', id);
  for (const [name, change] of Object.entries(delta.tables))
    for (const row of change.upsert) add(name, 'upsert', row);
  if (size || !parts.length) flush();
  return parts;
}

const empty = (): Backup => ({
  ...(Object.fromEntries(portableTables.map((name) => [name, []])) as unknown as Backup),
  format: 'kotoba',
  version: 16,
  exportedAt: '',
});
/** Applies changes in revision order; a later change of the same row replaces an earlier one. */
function applyRows(base: Backup, changes: readonly RowChange[]): Backup {
  const tables = new Map(
    portableTables.map((name) => [
      name as string,
      new Map(((base[name] ?? []) as unknown[]).map((row) => [rowId(row), row])),
    ]),
  );
  for (const change of changes) {
    const table = tables.get(change.t);
    if (!table) throw new IncompleteDownloadError();
    if (change.d) table.set(change.id, change.d);
    else table.delete(change.id);
  }
  return {
    ...empty(),
    ...Object.fromEntries([...tables].map(([name, rows]) => [name, [...rows.values()]])),
  };
}
const countRows = (b: Backup) => portableTables.reduce((n, name) => n + (b[name] ?? []).length, 0);

async function clearDownload() {
  await db.transaction('rw', db.deviceState, async () => {
    await db.deviceState.delete(downloadKey);
    await db.deviceState.where('key').startsWith(pagePrefix).delete();
  });
}

let pulled: { owner: string; revision: number; snapshot: Backup } | undefined;
export function forgetRows() {
  pulled = undefined;
}

export function createRowTransport(
  expectedOwner: string,
  options: { pageRows?: number; pageBytes?: number; partBytes?: number } = {},
): Transport {
  // Whole snapshots are limited by one request; rows are not. The full backup limit remains.
  setSyncLimit(MAX_LOCAL_BACKUP_BYTES);
  const legacy = createTransport(expectedOwner);
  const head = () => call<Head | null>(expectedOwner, 'learning_head_v17', {}, 'revision read');
  const known = (revision: number, acknowledged?: AcknowledgedBase) =>
    pulled?.owner === expectedOwner && pulled.revision === revision
      ? pulled.snapshot
      : acknowledged?.revision === revision && acknowledged.content
        ? ({ ...empty(), ...(JSON.parse(acknowledged.content) as Backup), version: 16 } as Backup)
        : undefined;

  /**
   * Reads every change after `since`, storing each page with its cursor, so a lost connection or
   * a closed tab continues instead of starting again. A row changed while pages are read moves to
   * a later revision and is read in the next pass, until a pass ends at the current revision.
   */
  async function download(since: number, first: Head) {
    const saved = (await db.deviceState.get(downloadKey))?.value as Download | undefined;
    let progress: Download =
      saved?.owner === expectedOwner && saved.since === since && saved.until <= first.revision
        ? saved
        : { owner: expectedOwner, since, from: since, until: first.revision, pages: 0 };
    if (progress !== saved) await clearDownload();
    let current = first;
    for (;;) {
      const page = await call<{ rows: RowChange[]; more: boolean }>(
        expectedOwner,
        'pull_learning_rows_v17',
        {
          since: progress.from,
          until: progress.until,
          after_revision: progress.cursor?.revision ?? null,
          after_table: progress.cursor?.table ?? null,
          after_id: progress.cursor?.id ?? null,
          ...(options.pageRows ? { page_rows: options.pageRows } : {}),
          ...(options.pageBytes ? { page_bytes: options.pageBytes } : {}),
        },
        'history read',
      );
      const last = page.rows.at(-1);
      const next: Download = {
        ...progress,
        pages: progress.pages + 1,
        ...(last ? { cursor: { revision: last.r, table: last.t, id: last.id } } : {}),
      };
      await db.transaction('rw', db.deviceState, async () => {
        await db.deviceState.put({
          key: `${pagePrefix}${String(progress.pages).padStart(6, '0')}`,
          value: page.rows,
        });
        await db.deviceState.put({ key: downloadKey, value: next });
      });
      progress = next;
      if (page.more) continue;
      const latest = await head();
      if (!latest || latest.revision < progress.until) throw new IncompleteDownloadError();
      current = latest;
      if (latest.revision === progress.until) break;
      // The window starts at the last one's end, so deletions made meanwhile are included.
      progress = { ...progress, from: progress.until, until: latest.revision };
    }
    const changes = (
      await db.deviceState.where('key').startsWith(pagePrefix).sortBy('key')
    ).flatMap((row) => row.value as RowChange[]);
    return { head: current, changes };
  }

  return {
    resumesUploads: true,
    verify: async () => {
      await checkOwner(expectedOwner);
    },
    receipt: legacy.receipt,
    async pull(fresh = false, knownRevision, acknowledged): Promise<Remote> {
      const current = await head();
      // Until the account adopts rows it is an ordinary snapshot account.
      if (!current) return legacy.pull(fresh, knownRevision, acknowledged);
      const { revision } = current;
      if (!fresh && pulled?.owner === expectedOwner && pulled.revision === revision) return pulled;
      if (!fresh && knownRevision === revision) return { revision, snapshot: null };
      const since = acknowledged && acknowledged.revision <= revision ? acknowledged.revision : 0;
      const base = !fresh && since ? known(since, acknowledged) : undefined;
      for (const [from, start] of [
        ...(base ? ([[since, base]] as const) : []),
        [0, empty()] as const,
      ]) {
        const result = await download(from, current);
        const snapshot = applyRows(start, result.changes);
        await clearDownload();
        // Every live row must be present; otherwise a gap is repaired by one complete download.
        if (countRows(snapshot) !== result.head.rows) continue;
        pulled = {
          owner: expectedOwner,
          revision: result.head.revision,
          snapshot: checkedSnapshot(snapshot),
        };
        return pulled;
      }
      throw new IncompleteDownloadError();
    },
    async push(revision, snapshot, generation, operation, acknowledged) {
      const current = await head();
      // Without the exact base a delta could leave rows behind, so the server state is read first.
      let base = revision ? known(revision, acknowledged) : empty();
      if (!base && current?.revision === revision) base = (await this.pull(true)).snapshot!;
      if (!base) base = (await legacy.pull(true)).snapshot ?? undefined;
      if (!base) throw new Error('The account library could not be read. Local data is preserved.');
      const parts = deltaParts(snapshotDelta(base, snapshot), options.partBytes);
      if (parts.length > 256)
        throw new Error('Too many changes for one synchronization. Local data is preserved.');
      const hashes = await Promise.all(parts.map(sha256));
      const hash = await sha256(hashes.join(','));
      const id = operation?.id ?? crypto.randomUUID();
      await operation?.record(hash);
      const held = await call<Record<string, string>>(
        expectedOwner,
        'learning_parts_v17',
        { operation_id: id },
        'upload check',
      );
      for (const [part, text] of parts.entries())
        if (held[part] !== hashes[part])
          await call(
            expectedOwner,
            'put_learning_part_v17',
            { operation_id: id, part, payload_text: text, content_hash: hashes[part] },
            'upload',
          );
      const committed = Number(
        await call(
          expectedOwner,
          'commit_learning_changes_v17',
          {
            expected_revision: revision,
            operation_id: id,
            part_count: parts.length,
            content_hash: hash,
            expected_generation: generation,
            replace_generation: revision > 0 && generationOf(snapshot) !== generation,
          },
          'upload',
        ),
      );
      pulled = { owner: expectedOwner, revision: committed, snapshot };
      return committed;
    },
  };
}

/**
 * The transport for this session. The deployed service has no incremental functions, and the
 * first incremental commit locks out earlier versions, so the released build always uses whole
 * snapshots. A build made with VITE_KOTOBA_INCREMENTAL_SYNC=1 uses rows where the service offers
 * them and falls back to snapshots where it does not.
 */
export async function selectTransport(
  expectedOwner: string,
  enabled = import.meta.env.VITE_KOTOBA_INCREMENTAL_SYNC === '1',
): Promise<Transport> {
  if (!enabled) return createTransport(expectedOwner);
  const { error, status } = await cloud!
    .rpc('learning_head_v17', {})
    .setHeader('Authorization', await checkOwner(expectedOwner));
  if (isMissingFunction(error?.code)) return createTransport(expectedOwner);
  if (error) throw remoteError(error, status, 'revision read');
  return createRowTransport(expectedOwner);
}
