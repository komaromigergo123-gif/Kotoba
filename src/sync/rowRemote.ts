import { db } from '../db/database';
import { utf8Length } from '../domain/utf8';
import { cloud } from './client';
import { portableTables } from './snapshot';
import { checkOwner, createTransport, remoteError, sha256 } from './transport';

/**
 * The account side of row-level synchronization (v0.17.7, D53): the client of
 * supabase/migrations/20261229120000_incremental_history_v0177.sql. A download is the rows changed
 * since a revision, in pages; an upload is the rows this device changed, applied by one atomic
 * commit. Interrupted downloads and large uploads continue where they stopped.
 */
const PART_BYTES = 2 * 1024 * 1024;
/** Up to this size a change set travels with its commit, in one request. */
const INLINE_BYTES = 1024 * 1024;
const MAX_PARTS = 256;
const downloadKey = 'sync-download';
const pagePrefix = 'sync-download-page-';

export type RemoteRow = { t: string; id: string; r: number; d: Record<string, unknown> | null };
export type RemoteHead = {
  revision: number;
  /** Live rows; null until the account adopts row-level synchronization. */
  rows: number | null;
  adopted: number;
  bytes: number;
  digest: string;
};
type Page = RemoteHead & { format?: number; changes: RemoteRow[]; more: boolean };
export type RemoteChanges = {
  head: RemoteHead;
  changes: RemoteRow[];
  /** `changes` lists every live row, so an unlisted one no longer exists. */
  complete: boolean;
};
/** A row to upload; without `text` it is a deletion. */
export type OutgoingRow = { table: string; id: string; text: string | null; hash: string };

export class IncompleteDownloadError extends Error {
  constructor() {
    super('The downloaded library was incomplete. Local data is preserved.');
    this.name = 'IncompleteDownloadError';
  }
}

export const isMissingFunction = (code?: string) => code === 'PGRST202' || code === '42883';
/** A service without the functions is asked again after this long, or by a new start. */
const MISSING_MS = 10 * 60_000;
let missingAt = -Infinity;
export const forgetMissing = () => {
  missingAt = -Infinity;
};

async function call<T>(owner: string, name: string, args: object, operation: string) {
  const { data, error, status } = await cloud!
    .rpc(name, args)
    .setHeader('Authorization', await checkOwner(owner));
  if (error?.code === '54000') {
    if (error.message === 'Pending uploads exceed the staging limit')
      throw new Error(
        'Pending uploads are full. Finish synchronization on other devices or retry in a day. Local data is preserved.',
      );
    if (error.message === 'Library exceeds the account limit')
      throw new Error('This library exceeds the 192 MiB account limit. Local data is preserved.');
  }
  if (error)
    throw Object.assign(remoteError(error, status, operation), { code: error.code, status });
  return data as T;
}

/** Splits rows into parts of about `limit` bytes; one row is never divided. Removals come first. */
export function rowParts(rows: readonly OutgoingRow[], limit = PART_BYTES) {
  type Table = { upsert: string[]; hashes: string[]; remove: string[] };
  const parts: string[] = [];
  let tables = new Map<string, Table>();
  let size = 0;
  const flush = () => {
    const text = [...tables].map(
      ([name, { upsert, hashes, remove }]) =>
        `${JSON.stringify(name)}:{"upsert":[${upsert.join(',')}],"hashes":${JSON.stringify(hashes)},"remove":${JSON.stringify(remove)}}`,
    );
    parts.push(`{"format":"kotoba-rows","tables":{${text.join(',')}}}`);
    tables = new Map();
    size = 0;
  };
  for (const removal of [true, false])
    for (const { table, id, text, hash } of rows) {
      if ((text === null) !== removal) continue;
      const bytes = utf8Length(text ?? id) + 24;
      if (size && size + bytes > limit) flush();
      let entry = tables.get(table);
      if (!entry) tables.set(table, (entry = { upsert: [], hashes: [], remove: [] }));
      if (text === null) entry.remove.push(id);
      else {
        entry.upsert.push(text);
        entry.hashes.push(hash);
      }
      size += bytes;
    }
  if (size || !parts.length) flush();
  return parts;
}

type Download = {
  owner: string;
  since: number;
  /** Start of the window being read: `since`, then the end of the previous window. */
  from: number;
  /** Changes up to here are being read; the account may move on meanwhile. */
  until: number;
  cursor?: { revision: number; table: string; id: string };
  pages: number;
};
async function clearDownload() {
  await db.transaction('rw', db.deviceState, async () => {
    await db.deviceState.delete(downloadKey);
    await db.deviceState.where('key').startsWith(pagePrefix).delete();
  });
}

export type Commit = {
  revision: number;
  rows: readonly OutgoingRow[];
  /** The library this upload results in. */
  live: number;
  digest: string;
  complete?: boolean;
  /** Set when the upload replaces the study-time ledger: the generation it replaces. */
  replaces?: { generation: string | null };
};
export type RowRemote = ReturnType<typeof createRowRemote>;

export function createRowRemote(
  owner: string,
  options: { pageRows?: number; pageBytes?: number; partBytes?: number; inlineBytes?: number } = {},
) {
  const page = (since: number, until?: number, cursor?: Download['cursor']) =>
    call<Page>(
      owner,
      'pull_learning_rows_v177',
      {
        since,
        until: until ?? null,
        after_revision: cursor?.revision ?? null,
        after_table: cursor?.table ?? null,
        after_id: cursor?.id ?? null,
        ...(options.pageRows ? { page_rows: options.pageRows } : {}),
        ...(options.pageBytes ? { page_bytes: options.pageBytes } : {}),
      },
      'history read',
    );
  return {
    verify: async () => {
      await checkOwner(owner);
    },
    receipt: createTransport(owner).receipt!,
    /**
     * Every change after `since`, or undefined when the service has no row-level functions. Each
     * page of a longer download is stored with its position, so a lost connection or a closed tab
     * continues. A row changed while pages are read moves to a later revision and is read in the
     * next window, until a window ends at the account's current revision.
     */
    async pull(since: number): Promise<RemoteChanges | undefined> {
      if (Date.now() - missingAt < MISSING_MS) return undefined;
      const saved = (await db.deviceState.get(downloadKey))?.value as Download | undefined;
      let progress = saved?.owner === owner && saved.since === since ? saved : undefined;
      if (saved && !progress) await clearDownload();
      const rows: RemoteRow[] = [];
      let result: Page;
      try {
        result = progress
          ? await page(progress.from, progress.until, progress.cursor)
          : await page(since);
      } catch (error) {
        if (!isMissingFunction((error as { code?: string }).code)) throw error;
        missingAt = Date.now();
        return undefined;
      }
      if (progress && (result.rows === null || result.revision < progress.until)) {
        // The account was returned to an earlier state meanwhile.
        await clearDownload();
        progress = undefined;
        result = await page(since);
      }
      if (progress)
        for (const stored of await db.deviceState.where('key').startsWith(pagePrefix).sortBy('key'))
          rows.push(...(stored.value as RemoteRow[]));
      progress ??= { owner, since, from: since, until: result.revision, pages: 0 };
      for (;;) {
        if (result.rows !== null && result.format !== 16)
          throw new Error('Update Kotoba before synchronizing. Local data is preserved.');
        if (result.more && !result.changes?.length) throw new IncompleteDownloadError();
        rows.push(...(result.changes ?? []));
        const last = result.changes?.at(-1);
        const ended = !result.more;
        if (!ended || result.revision !== progress.until) {
          if (result.revision < progress.until) throw new IncompleteDownloadError();
          const { cursor: _cursor, ...rest } = progress;
          const next: Download = {
            // The next window starts at this one's end, so deletions made meanwhile are included.
            ...(ended ? { ...rest, from: progress.until, until: result.revision } : progress),
            pages: progress.pages + 1,
            ...(!ended && last ? { cursor: { revision: last.r, table: last.t, id: last.id } } : {}),
          };
          const key = `${pagePrefix}${String(progress.pages).padStart(6, '0')}`;
          const value = result.changes;
          await db.transaction('rw', db.deviceState, async () => {
            await db.deviceState.put({ key, value });
            await db.deviceState.put({ key: downloadKey, value: next });
          });
          progress = next;
        } else {
          const { revision, rows: live, adopted, bytes, digest } = result;
          return {
            head: { revision, rows: live, adopted, bytes, digest },
            changes: rows,
            complete: live !== null && since < adopted,
          };
        }
        result = await page(progress.from, progress.until, progress.cursor);
        if (result.rows === null) throw new IncompleteDownloadError();
      }
    },
    /** Forgets a stored download once its rows are applied. */
    settled: clearDownload,
    /** The payload of an upload and the hash its receipt will carry. */
    async prepare(rows: readonly OutgoingRow[]) {
      let parts = rowParts(rows, options.partBytes);
      const total = parts.reduce((sum, part) => sum + part.length, 0);
      // A first upload of a very large library uses fewer, larger parts.
      if (parts.length > MAX_PARTS / 2)
        parts = rowParts(rows, Math.max(options.partBytes ?? PART_BYTES, total / 100));
      if (parts.length > MAX_PARTS)
        throw new Error('Too many changes for one synchronization. Local data is preserved.');
      const hashes = await Promise.all(parts.map(sha256));
      return { parts, hashes, hash: await sha256(hashes.join(',')) };
    },
    async commit(
      id: string,
      { parts, hashes, hash }: { parts: string[]; hashes: string[]; hash: string },
      { revision, live, digest, complete = false, replaces }: Commit,
    ) {
      const inline =
        parts.length === 1 && utf8Length(parts[0]) <= (options.inlineBytes ?? INLINE_BYTES);
      if (!inline) {
        const held = await call<Record<string, string>>(
          owner,
          'learning_parts_v177',
          { operation_id: id },
          'upload check',
        );
        for (const [part, text] of parts.entries())
          if (held[part] !== hashes[part])
            await call(
              owner,
              'put_learning_part_v177',
              { operation_id: id, part, payload_text: text, content_hash: hashes[part] },
              'upload',
            );
      }
      return Number(
        await call(
          owner,
          'commit_learning_rows_v177',
          {
            expected_revision: revision,
            operation_id: id,
            content_hash: hash,
            expected_rows: live,
            expected_digest: digest,
            ...(inline ? { payload_text: parts[0] } : { part_count: parts.length }),
            complete,
            expected_generation: replaces?.generation ?? null,
            replace_generation: !!replaces,
          },
          'upload',
        ),
      );
    },
  };
}
/** A known portable table; anything else comes from a newer Kotoba. */
export const isPortable = (name: string) => (portableTables as readonly string[]).includes(name);
