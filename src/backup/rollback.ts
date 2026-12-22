import { db } from '../db/database';
import { content, isEmpty } from '../sync/snapshot';
import { utf8Length } from '../domain/utf8';
import { withBackupLock } from './lock';
import {
  createBackup,
  LibraryChangedError,
  replaceLibrary,
  validateBackup,
  type Backup,
} from './snapshot';

/**
 * The rollback copy a full restore leaves behind (v0.17.0, issue #22 decision 43): the library as
 * it was immediately before it was replaced, kept in this browser. One copy is kept; it is written
 * and read back before anything is replaced, and the earlier one is removed only after that.
 */
export const ROLLBACK_PREFIX = 'restore-rollback-';
export type Rollback = { savedAt: string; bytes: number; snapshot: Backup };
export class RollbackError extends Error {
  constructor() {
    super(
      'Kotoba could not keep a copy of your current library on this device, so nothing was replaced. Free up storage space or download a backup, then try again.',
    );
    this.name = 'RollbackError';
  }
}
const rows = () => db.deviceState.where('key').startsWith(ROLLBACK_PREFIX).toArray();

export async function readRollback() {
  const copies = (await rows()).map((row) => row.value as Rollback);
  return copies.sort((a, b) => b.savedAt.localeCompare(a.savedAt))[0] as Rollback | undefined;
}

async function saveRollback(snapshot: Backup) {
  const key = `${ROLLBACK_PREFIX}${crypto.randomUUID()}`;
  const expected = content(snapshot);
  try {
    await db.deviceState.put({
      key,
      value: {
        savedAt: new Date().toISOString(),
        bytes: utf8Length(expected),
        snapshot,
      } satisfies Rollback,
    });
    // Restorable means: read back unchanged and accepted by the same validation as a file.
    const saved = (await db.deviceState.get(key))?.value as Rollback | undefined;
    if (!saved || content(validateBackup(structuredClone(saved.snapshot))) !== expected)
      throw new Error('Rollback verification failed.');
  } catch (error) {
    console.error('Rollback copy failed', error);
    await db.deviceState.delete(key).catch(() => undefined);
    throw new RollbackError();
  }
  return key;
}

/**
 * Replaces the library with `input` after a verified copy of the current one was saved. The
 * replacement is one transaction that also checks that the copy still matches the library, so an
 * interrupted, refused or failed restore leaves the library, and the earlier copy, as they were.
 */
export async function restoreWithRollback(input: unknown) {
  const backup = validateBackup(input);
  await withBackupLock(async () => {
    for (let attempt = 0; ; attempt++) {
      const current = validateBackup(await createBackup());
      const key = isEmpty(current) ? undefined : await saveRollback(current);
      try {
        await replaceLibrary(backup, content(current, false), key);
        return;
      } catch (error) {
        if (key) await db.deviceState.delete(key).catch(() => undefined);
        // An answer or edit was saved while the copy was made: copy again, never lose it.
        if (!(error instanceof LibraryChangedError) || attempt === 2) throw error;
      }
    }
  });
}
/** What a restore changes, for the confirmation. */
export async function describeRestore(backup: Backup) {
  const current = await createBackup();
  const kept = new Set(backup.words.map((word) => word.id));
  const answers = new Set(backup.attempts.map((attempt) => attempt.id));
  const row = (label: string, table: 'words' | 'packs' | 'examples' | 'sessions' | 'attempts') => ({
    label,
    before: current[table].length,
    after: backup[table].length,
  });
  return {
    exportedAt: backup.exportedAt,
    rows: [
      row('Words', 'words'),
      row('Packs', 'packs'),
      row('Sentences', 'examples'),
      row('Sessions', 'sessions'),
      row('Answers', 'attempts'),
    ],
    lostWords: current.words.filter((word) => !kept.has(word.id)).length,
    lostAnswers: current.attempts.filter((attempt) => !answers.has(attempt.id)).length,
    empty: isEmpty(current),
  };
}
