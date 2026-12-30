import { db } from '../db/database';
import { isEmpty } from '../sync/snapshot';
import { withBackupLock } from './lock';
import { packLibrary, packObject, readBackup, type BackupCounts } from './archive';
import { packedFile, packFile, type Packed } from './packed';
import {
  discardStaged,
  LibraryChangedError,
  replaceLibrary,
  stageFile,
  stageObject,
  type StagedBackup,
} from './restore';
import type { Backup } from './snapshot';

/**
 * The rollback copy a full restore leaves behind (v0.17.0, issue #22 decision 43): the library as
 * it was immediately before it was replaced, kept in this browser as a compressed backup file
 * (v0.18.0). One copy is kept; it is written and read back before anything is replaced, and the
 * earlier one is removed only after that.
 */
export const ROLLBACK_PREFIX = 'restore-rollback-';
type StoredRollback = { savedAt: string; bytes: number } & (
  | { file: Packed; words: number; answers: number }
  /** Copies saved before v0.18.0. */
  | { snapshot: Backup }
);
export type Rollback = {
  savedAt: string;
  /** What the copy takes on this device. */
  bytes: number;
  words: number;
  answers: number;
  gzip: boolean;
  /** The copy as a backup file. */
  open: () => Promise<Blob>;
};
export class RollbackError extends Error {
  constructor() {
    super(
      'Kotoba could not keep a copy of your current library on this device, so nothing was replaced. Free up storage space or download a backup, then try again.',
    );
    this.name = 'RollbackError';
  }
}
const rows = () => db.deviceState.where('key').startsWith(ROLLBACK_PREFIX).toArray();

export async function readRollback(): Promise<Rollback | undefined> {
  const copies = (await rows()).map((row) => row.value as StoredRollback);
  const copy = copies.sort((a, b) => b.savedAt.localeCompare(a.savedAt))[0];
  if (!copy) return undefined;
  const { savedAt, bytes } = copy;
  if ('file' in copy) {
    const { file, words, answers } = copy;
    return { savedAt, bytes, words, answers, gzip: file.gzip, open: async () => packedFile(file) };
  }
  const { snapshot } = copy;
  return {
    savedAt,
    bytes,
    words: snapshot.words.length,
    answers: snapshot.attempts.length,
    gzip: true,
    open: async () => (await packObject(snapshot)).file,
  };
}

/** Saves the library as it is now, or nothing when there is none; returns its log position. */
async function saveRollback() {
  const key = `${ROLLBACK_PREFIX}${crypto.randomUUID()}`;
  let packed;
  try {
    packed = await packLibrary();
  } catch (error) {
    console.error('Rollback copy failed', error);
    throw new RollbackError();
  }
  if (emptyLibrary(packed.counts) && isEmpty(await emptySettings()))
    return { seq: packed.seq, key: undefined };
  try {
    const file = await packFile(packed.file, packed.compressed);
    await db.deviceState.put({
      key,
      value: {
        savedAt: new Date().toISOString(),
        bytes: file.data.byteLength,
        words: packed.counts.words,
        answers: packed.counts.attempts,
        file,
      } satisfies StoredRollback,
    });
    // Restorable means: read back unchanged and accepted by the same checks as a chosen file.
    const saved = (await db.deviceState.get(key))?.value as { file: Packed } | undefined;
    if (!saved || (await readBackup(packedFile(saved.file))).digest !== packed.digest)
      throw new Error('Rollback verification failed.');
  } catch (error) {
    console.error('Rollback copy failed', error);
    await db.deviceState.delete(key).catch(() => undefined);
    throw new RollbackError();
  }
  return { seq: packed.seq, key };
}
const contentTables = [
  'words',
  'packs',
  'folders',
  'examples',
  'sessions',
  'attempts',
  'corrections',
  'studyTime',
  'packLearning',
] as const;
const emptyLibrary = (counts: BackupCounts) => contentTables.every((name) => !counts[name]);
/** An empty library that may still hold the learner's tags. */
const emptySettings = async () =>
  ({
    ...Object.fromEntries(contentTables.map((name) => [name, []])),
    settings: await db.settings.toArray(),
  }) as unknown as Backup;

/**
 * Replaces the library with a checked backup after a verified copy of the current one was saved.
 * The replacement is one transaction that also checks that nothing changed since the copy, so an
 * interrupted, refused or failed restore leaves the library, and the earlier copy, as they were.
 */
export async function restoreStaged(staged: StagedBackup) {
  try {
    await withBackupLock(async () => {
      for (let attempt = 0; ; attempt++) {
        const { seq, key } = await saveRollback();
        try {
          await replaceLibrary(staged, seq, key);
          return;
        } catch (error) {
          if (key) await db.deviceState.delete(key).catch(() => undefined);
          // An answer or edit was saved while the copy was made: copy again, never lose it.
          if (!(error instanceof LibraryChangedError) || attempt === 2) throw error;
        }
      }
    });
  } finally {
    await discardStaged(staged.id).catch(() => undefined);
  }
}
/** `restoreStaged` for a chosen file or a library in memory. */
export async function restoreWithRollback(input: unknown) {
  await restoreStaged(await (input instanceof Blob ? stageFile(input) : stageObject(input)));
}
/** What a restore changes, for the confirmation. */
export async function describeRestore(backup: StagedBackup) {
  const tables = ['words', 'packs', 'examples', 'sessions', 'attempts'] as const;
  const before = Object.fromEntries(
    await Promise.all(tables.map(async (name) => [name, await db[name].count()] as const)),
  );
  const missing = async (table: 'words' | 'attempts', ids: string[]) => {
    const kept = new Set(ids);
    return (await db[table].toCollection().primaryKeys()).filter((id) => !kept.has(id)).length;
  };
  const row = (label: string, table: (typeof tables)[number]) => ({
    label,
    before: before[table],
    after: backup.counts[table],
  });
  const counts = Object.fromEntries(
    await Promise.all(contentTables.map(async (name) => [name, await db[name].count()] as const)),
  ) as BackupCounts;
  return {
    exportedAt: backup.exportedAt,
    rows: [
      row('Words', 'words'),
      row('Packs', 'packs'),
      row('Sentences', 'examples'),
      row('Sessions', 'sessions'),
      row('Answers', 'attempts'),
    ],
    lostWords: await missing('words', backup.wordIds),
    lostAnswers: await missing('attempts', backup.attemptIds),
    empty: emptyLibrary(counts) && isEmpty(await emptySettings()),
  };
}
