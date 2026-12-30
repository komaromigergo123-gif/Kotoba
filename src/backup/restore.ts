import { db } from '../db/database';
import { lastChange } from '../db/changeLog';
import { freshGeneration } from '../study/generation';
import type { Backup } from './snapshot';
import { readBackup, readObject, type BackupContents, type RowSink } from './archive';
import { validateBackup } from './snapshot';
import { withBackupLock } from './lock';

/**
 * Restoring a backup (v0.18.0, issue #27 phase 2). The file is read, checked and saved row by row
 * beside the library first; only a completely valid one replaces the library, in one transaction
 * that copies the checked rows. An interruption at any point therefore leaves either the previous
 * library or the restored one, and the page never holds a whole library.
 */
export type StagedBackup = BackupContents & { id: string };

/** Rows left by a tab that was closed while it read a file. */
const ABANDONED_MS = 24 * 3_600_000;
export async function discardAbandoned() {
  for (const id of (await db.staging.orderBy('id').uniqueKeys()) as string[]) {
    // One row tells the age; the others, up to a whole library, are never read.
    const row = await db.staging.where('id').equals(id).first();
    if (row && row.at < Date.now() - ABANDONED_MS) await discardStaged(id);
  }
}

export const discardStaged = (id: string) => db.staging.where('id').equals(id).delete();

async function stage(read: (sink: RowSink) => Promise<BackupContents>): Promise<StagedBackup> {
  await discardAbandoned();
  const id = crypto.randomUUID();
  try {
    const contents = await read({
      save: async (table, rows) => {
        await db.staging.add({ id, table, at: Date.now(), rows });
      },
      reset: async () => {
        await discardStaged(id);
      },
    });
    return { ...contents, id };
  } catch (error) {
    await discardStaged(id).catch(() => undefined);
    throw error;
  }
}
/** Checks a chosen file and keeps its rows ready. The library is not touched. */
export const stageFile = (file: Blob, limit?: number) =>
  stage((sink) => readBackup(file, sink, limit));
/** The same for a library in memory, of any supported format. */
export const stageObject = (input: unknown) =>
  stage((sink) => readObject(validateBackup(input), sink));

/** Rows of `deviceState` that belong to this device rather than to the library being replaced. */
const deviceRow = (key: string) =>
  key.startsWith('sync-') || key.startsWith('restore-rollback-') || key === 'backups';

/**
 * Replaces every library table with the staged rows in one transaction. `expected` is the change
 * log entry at which the caller saved a copy of the library; `copy` is that copy's key, which then
 * becomes the only rollback copy. Call it under the backup lock.
 */
export async function replaceLibrary(staged: StagedBackup, expected?: number, copy?: string) {
  await db.transaction('rw', db.tables, async () => {
    if (expected !== undefined && (await lastChange(db.changeLog)) !== expected)
      throw new LibraryChangedError();
    const own = await db.settings.get('user');
    for (const t of db.portable) await t.clear();
    // Keep account binding, conflict recovery and the backup folder across portable restores.
    await db.deviceState.filter((row) => !deviceRow(row.key)).delete();
    if (copy)
      await db.deviceState
        .filter((row) => row.key.startsWith('restore-rollback-') && row.key !== copy)
        .delete();
    const added: Record<string, number> = {};
    for (const n of await db.staging.where('id').equals(staged.id).primaryKeys()) {
      const { table, rows } = (await db.staging.get(n))!;
      added[table] = (added[table] ?? 0) + rows.length;
      await db.table(table).bulkAdd(rows.map((row) => restored(table, row, staged, own)));
      await db.staging.delete(n);
    }
    for (const [table, count] of Object.entries(staged.counts))
      if ((added[table] ?? 0) !== count)
        throw new Error('The checked backup is no longer complete. Choose the file again.');
    // The file's ledger is restored under a fresh generation, never the file's marker (A37).
    await db.metadata.put(freshGeneration());
  });
}
function restored(
  table: string,
  row: unknown,
  { ended }: StagedBackup,
  own: Backup['settings'][number] | undefined,
) {
  if (table === 'sessions') {
    const session = row as Backup['sessions'][number];
    return ended.has(session.id)
      ? { ...session, status: 'abandoned' as const, revision: (session.revision ?? 0) + 1 }
      : session;
  }
  if (table === 'settings') {
    // The backup folder is this device's permission, so its schedule is not the file's either
    // (v0.17.0): another device's schedule would report backups that never run here.
    const { automaticBackups: _file, ...settings } = row as Backup['settings'][number];
    return {
      ...settings,
      ...(own?.automaticBackups ? { automaticBackups: own.automaticBackups } : {}),
    };
  }
  return row;
}
export class LibraryChangedError extends Error {
  constructor() {
    super('Your library changed while it was being saved. Nothing was replaced; try again.');
    this.name = 'LibraryChangedError';
  }
}

/** Replaces the library with `input` without a rollback copy. */
export async function restoreBackup(input: unknown) {
  const staged = await stageObject(input);
  try {
    await withBackupLock(() => replaceLibrary(staged));
  } finally {
    await discardStaged(staged.id).catch(() => undefined);
  }
}
