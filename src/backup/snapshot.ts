import { sameRecord } from '../domain/sameRecord';
import { z } from 'zod';
import { db } from '../db/database';
import { timed } from '../app/startup';
import { GENERATION_KEY, freshGeneration } from '../study/generation';
import { studyTimeSchema } from '../study/ledger';
import { cleanCheckpoint, cleanCorrection, cleanSession } from '../domain/legacyVocabulary';
import { checkpointSchema, correctionSchema } from '../practice/undoModels';
import { canUndo, undoGuard } from '../practice/undo';
import { reconcileHistoricalReviews } from '../guided/reconcile';
import { packLearningSchema } from '../guided/models';
import { withBackupLock } from './lock';
import { content } from '../sync/snapshot';
import {
  wordSchema,
  packSchema,
  packFolderSchema,
  exampleSchema,
  sessionSchema,
  attemptSchema,
  settingsSchema,
  now,
} from '../domain/models';
const backupSchema = z.object({
  format: z.literal('kotoba'),
  version: z.union([
    z.literal(1),
    z.literal(2),
    z.literal(3),
    z.literal(4),
    z.literal(5),
    z.literal(6),
    z.literal(7),
    z.literal(8),
    z.literal(9),
    z.literal(10),
    z.literal(11),
    z.literal(12),
    z.literal(13),
    z.literal(14),
    z.literal(15),
    z.literal(16),
  ]),
  exportedAt: z.string(),
  words: z.array(wordSchema).max(100000),
  packs: z.array(packSchema),
  folders: z.array(packFolderSchema).default([]),
  examples: z.array(exampleSchema),
  sessions: z.array(sessionSchema),
  attempts: z.array(attemptSchema),
  settings: z.array(settingsSchema),
  metadata: z.array(z.object({ key: z.string(), value: z.string() })),
  packLearning: z.array(packLearningSchema).default([]),
  undoCheckpoints: z.array(checkpointSchema).default([]),
  corrections: z.array(correctionSchema).default([]),
  studyTime: z.array(studyTimeSchema).default([]),
});
export type Backup = z.infer<typeof backupSchema>;
/** The schema of one row of each portable table, for rows that travel by themselves (v0.17.7). */
export const rowSchemas = Object.fromEntries(
  Object.entries(backupSchema.shape).flatMap(([name, schema]) => {
    const list = schema instanceof z.ZodDefault ? schema.unwrap() : schema;
    return list instanceof z.ZodArray ? [[name, list.element as z.ZodType]] : [];
  }),
) as Record<string, z.ZodType>;
/** The saved Undo records that still apply. Call it in the transaction that reads the library. */
export async function readCheckpoints() {
  const usable = await Promise.all(
    (await db.undoCheckpoints.toArray()).map(async (checkpoint) =>
      (await canUndo(checkpoint)) ? checkpoint : undefined,
    ),
  );
  return usable.flatMap((checkpoint) => (checkpoint ? [cleanCheckpoint(checkpoint)] : []));
}
export async function createBackup(): Promise<Backup> {
  return timed('snapshot-read', () =>
    db.transaction('r', db.library, async () => ({
      format: 'kotoba' as const,
      version: 16 as const,
      exportedAt: now(),
      words: await db.words.toArray(),
      packs: await db.packs.toArray(),
      folders: await db.folders.toArray(),
      examples: await db.examples.toArray(),
      sessions: (await db.sessions.toArray()).map(cleanSession),
      attempts: await db.attempts.toArray(),
      settings: (await db.settings.toArray()).map((s) => ({
        ...s,
        pronunciation: s.pronunciation ? { ...s.pronunciation, voiceURI: '' } : undefined,
      })),
      metadata: await db.metadata.toArray(),
      packLearning: await db.packLearning.toArray(),
      undoCheckpoints: await readCheckpoints(),
      corrections: (await db.corrections.toArray()).map(cleanCorrection),
      studyTime: await db.studyTime.toArray(),
    })),
  );
}
/** The newest portable format this build reads and writes. */
export const BACKUP_VERSION = 16;
export function validateBackup(input: unknown) {
  const version = (input as { format?: unknown; version?: unknown } | null)?.version;
  if (
    typeof version === 'number' &&
    version > BACKUP_VERSION &&
    (input as { format?: unknown }).format === 'kotoba'
  )
    throw new Error(
      'Update Kotoba to open data saved by a newer version. Local data is preserved.',
    );
  const b = backupSchema.parse(input);
  if (b.version < 12 && b.undoCheckpoints.length) {
    const old = input as Backup;
    const previous = undoGuard(old.words, old.packs, old.examples);
    const current = undoGuard(b.words, b.packs, b.examples);
    for (const checkpoint of b.undoCheckpoints)
      if (checkpoint.guard === previous) checkpoint.guard = current;
  }
  b.sessions = reconcileHistoricalReviews(b.sessions, b.packLearning);
  checkBackup(b);
  return b;
}

/**
 * Semantic checks on an already parsed backup (A33). Lookups are indexed once per pass;
 * prospective Undo states reuse these checks without parsing the whole backup again.
 */
function checkBackup(b: Backup) {
  for (const key of [
    'words',
    'packs',
    'folders',
    'examples',
    'sessions',
    'attempts',
    'settings',
    'studyTime',
  ] as const) {
    const ids = b[key].map((r) => r.id);
    if (new Set(ids).size !== ids.length) throw new Error(`Duplicate IDs in ${key}.`);
  }
  const folderIds = new Set(b.folders.map((folder) => folder.id));
  if (b.packs.some((pack) => pack.folderId && !folderIds.has(pack.folderId)))
    throw new Error('A pack references a missing folder.');
  if (new Set(b.metadata.map((r) => r.key)).size !== b.metadata.length)
    throw new Error('Duplicate metadata keys.');
  if (b.version < 7 && b.sessions.some((s) => s.officialExam))
    throw new Error('Official pack exams require backup version 7.');
  for (const s of b.sessions) {
    if (!s.exam) continue;
    if (
      s.exam.timing &&
      (b.version < 16 || (s.status === 'completed') !== (s.exam.timing.state === 'finished'))
    )
      throw new Error('Timed exams require format 16 and a consistent timer.');
    // Sectioned exams with editable responses exist only from format 15 (D15).
    if (b.version < 15 || !s.officialExam)
      throw new Error('Sectioned official exams require backup version 15.');
    const ids = new Set(s.questions.map((q) => q.id));
    if (
      s.exam.sections.reduce((n, section) => n + section.count, 0) !== s.questions.length ||
      Object.keys(s.exam.responses).some((id) => !ids.has(id)) ||
      s.exam.entered.some((i) => i >= s.exam!.sections.length)
    )
      throw new Error('A sectioned exam does not match its questions.');
  }
  if (b.version < 5 && (b.undoCheckpoints.length || b.corrections.length))
    throw new Error('Undo records require backup version 5.');
  if (b.version < 11 && b.studyTime.length)
    throw new Error('Study time requires backup version 11.');
  const generations = b.metadata.filter((row) => row.key === GENERATION_KEY);
  if (generations.length && (b.version < 13 || !generations[0].value))
    throw new Error('A study-time generation requires backup version 13.');
  if (
    new Set(b.undoCheckpoints.map((c) => c.scope)).size !== b.undoCheckpoints.length ||
    new Set(b.corrections.map((c) => c.id)).size !== b.corrections.length
  )
    throw new Error('Duplicate correction records.');
  const attemptsById = new Map(b.attempts.map((a) => [a.id, a]));
  const sessions = new Map(b.sessions.map((s) => [s.id, s]));
  const learningByPack = new Map(b.packLearning.map((p) => [p.packId, p]));
  for (const c of b.undoCheckpoints) {
    if (
      (!c.session && !(c.learning && c.word)) ||
      (c.session &&
        (!c.attemptId ||
          c.session.status !== 'active' ||
          c.expectedSession?.id !== c.session.id ||
          (c.session.config.mode && c.session.config.mode !== 'practice') ||
          c.session.config.guidedCheck)) ||
      (c.word && c.word.id !== c.expectedWord?.id)
    )
      throw new Error('Invalid undo checkpoint.');
    if (
      (c.attemptId && attemptsById.get(c.attemptId)?.sessionId !== c.session?.id) ||
      (c.session && !sessions.has(c.session.id)) ||
      (c.learning && !learningByPack.has(c.learning.packId))
    )
      throw new Error('Invalid undo reference.');
    if (
      (c.session &&
        c.scope !== (c.session.guided ? 'guided:' + c.session.guided.packId : 'practice')) ||
      (c.learning && c.scope !== 'guided:' + c.learning.packId)
    )
      throw new Error('Invalid undo scope.');
    const previousIds = new Set(c.learning?.groups.flatMap((g) => g.sessionIds) ?? []);
    if (
      c.createdSessions.some(
        (s) =>
          !s.guided ||
          s.guided.packId !== c.learning?.packId ||
          previousIds.has(s.id) ||
          s.id === c.session?.id ||
          !sessions.has(s.id),
      )
    )
      throw new Error('Invalid undo transition.');
    // Validate the prospective restored state too; untrusted checkpoints cannot revive invalid references.
    const created = new Set(c.createdSessions.map((s) => s.id));
    const packLearning = b.packLearning.map((p) =>
      p.packId === c.learning?.packId ? c.learning : p,
    );
    checkBackup({
      ...b,
      undoCheckpoints: [],
      words: b.words.map((w) => (w.id === c.word?.id ? c.word : w)),
      sessions: reconcileHistoricalReviews(
        b.sessions
          .filter((s) => !created.has(s.id))
          .map((s) => (s.id === c.session?.id ? c.session : s)),
        packLearning,
      ),
      attempts: b.attempts.filter((a) => a.id !== c.attemptId),
      packLearning,
    });
  }
  if (b.corrections.some((c) => c.id !== c.attempt.id || attemptsById.has(c.id)))
    throw new Error('Invalid correction audit.');
  const words = new Set(b.words.map((w) => w.id));
  const packs = new Set(b.packs.map((p) => p.id));
  if (b.sessions.filter((s) => s.status === 'active' && !s.guided).length > 1)
    throw new Error('Backup contains multiple active sessions.');
  const activeGuided = b.sessions.filter((s) => s.status === 'active' && s.guided);
  if (new Set(activeGuided.map((s) => s.guided!.packId)).size !== activeGuided.length)
    throw new Error('Backup contains conflicting guided sessions.');
  if (b.version < 4 && (b.packLearning.length || b.sessions.some((s) => s.guided)))
    throw new Error('Guided learning requires backup version 4.');
  if (new Set(b.packLearning.map((p) => p.packId)).size !== b.packLearning.length)
    throw new Error('Duplicate pack learning state.');
  for (const learning of b.packLearning) {
    if (!packs.has(learning.packId) && !learning.packDeleted)
      throw new Error('Unknown learning pack.');
    const groups = new Set<string>();
    const references = new Set<string>();
    const historicalIds = new Set(learning.groups.flatMap((g) => g.wordIds));
    if (learning.deletedVocabularyIds.some((id) => !historicalIds.has(id)))
      throw new Error('Invalid deleted learning reference.');
    for (const group of learning.groups) {
      if (
        group.resumeSessionId &&
        (!group.sessionIds.includes(group.resumeSessionId) ||
          sessions.get(group.resumeSessionId)?.status !== 'abandoned')
      )
        throw new Error('Invalid guided continuation.');
      if (
        groups.has(group.id) ||
        new Set(group.wordIds).size !== group.wordIds.length ||
        group.wordIds.some((id) => !words.has(id) && !learning.deletedVocabularyIds.includes(id)) ||
        Object.keys(group.introduced).some((id) => !group.wordIds.includes(id)) ||
        (group.revealedWordId &&
          (!group.wordIds.includes(group.revealedWordId) || group.introduced[group.revealedWordId]))
      )
        throw new Error('Invalid learning group.');
      groups.add(group.id);
      for (const id of group.sessionIds) {
        const session = sessions.get(id);
        if (
          references.has(id) ||
          session?.guided?.packId !== learning.packId ||
          session.guided.groupId !== group.id
        )
          throw new Error('Invalid guided session reference.');
        references.add(id);
      }
    }
  }
  for (const session of activeGuided)
    if (
      !b.packLearning.some(
        (p) =>
          p.packId === session.guided!.packId &&
          !p.packDeleted &&
          p.groups.some(
            (g) => g.id === session.guided!.groupId && g.sessionIds.includes(session.id),
          ),
      )
    )
      throw new Error('Missing active learning journey.');
  if (b.words.some((w) => w.packIds.some((id) => !packs.has(id))))
    throw new Error('Unknown pack reference.');
  if (b.examples.some((e) => e.vocabularyIds.some((id) => !words.has(id))))
    throw new Error('Unknown sentence vocabulary reference.');
  for (const s of b.sessions) {
    const deleted = new Set(b.version >= 3 ? s.deletedVocabularyIds : []);
    const snapshotIds = new Set(
      s.questions.flatMap((q) => [
        ...q.targets.map((w) => w.id),
        ...q.choices.map((c) => c.id),
        ...(q.example?.vocabularyIds ?? []),
      ]),
    );
    if (
      [...deleted].some((id) => !snapshotIds.has(id)) ||
      (s.status === 'active' && [...deleted].some((id) => !words.has(id)))
    )
      throw new Error('Invalid deleted vocabulary history reference.');
    if (
      s.index >= s.questions.length ||
      s.questions.some(
        (q) =>
          q.targets.some((w) => !words.has(w.id) && !deleted.has(w.id)) ||
          q.example?.vocabularyIds.some((id) => !words.has(id) && !deleted.has(id)),
      )
    )
      throw new Error('Invalid session question reference.');
    if (s.resolved.some((id) => !s.questions[s.index].targets.some((w) => w.id === id)))
      throw new Error('Invalid resolved target.');
  }
  const questions = new Map(
    b.sessions.map((s) => [s.id, new Map(s.questions.map((q) => [q.id, q]))]),
  );
  for (const a of b.attempts) {
    const s = sessions.get(a.sessionId);
    if (
      (!words.has(a.vocabularyId) &&
        !(b.version >= 3 && s?.deletedVocabularyIds?.includes(a.vocabularyId))) ||
      !questions
        .get(a.sessionId)
        ?.get(a.questionId)
        ?.targets.some((w) => w.id === a.vocabularyId)
    )
      throw new Error('Invalid attempt reference.');
  }
  for (const s of b.sessions) {
    if (!s.feedback) continue;
    const saved = attemptsById.get(s.feedback.id);
    if (!saved) throw new Error('Missing feedback attempt.');
    // Active feedback is rendered and advanced from; it must be this question's saved attempt.
    if (s.status !== 'active') continue;
    const question = s.questions[s.index];
    if (
      saved.sessionId !== s.id ||
      saved.questionId !== question.id ||
      !question.targets.some((w) => w.id === saved.vocabularyId) ||
      !sameRecord(saved, s.feedback)
    )
      throw new Error('Session feedback does not match its saved attempt.');
  }
}
/** Rows of `deviceState` that belong to this device rather than to the library being replaced. */
const deviceRow = (key: string) =>
  key.startsWith('sync-') || key.startsWith('restore-rollback-') || key === 'backups';

export async function restoreBackup(input: unknown) {
  const b = validateBackup(input);
  await withBackupLock(() => replaceLibrary(b));
}
/**
 * Replaces every library table with the validated `b` in one transaction. `expected` is the
 * content the caller saved a copy of; `copy` is that copy's key, which then becomes the only
 * rollback copy. Call it under the backup lock.
 */
export async function replaceLibrary(b: Backup, expected?: string, copy?: string) {
  await db.transaction('rw', db.tables, async () => {
    if (expected !== undefined && content(await createBackup(), false) !== expected)
      throw new LibraryChangedError();
    const own = await db.settings.get('user');
    for (const t of db.portable) await t.clear();
    // Keep account binding, conflict recovery and the backup folder across portable restores.
    await db.deviceState.filter((row) => !deviceRow(row.key)).delete();
    if (copy)
      await db.deviceState
        .filter((row) => row.key.startsWith('restore-rollback-') && row.key !== copy)
        .delete();
    await db.words.bulkAdd(b.words);
    await db.packs.bulkAdd(b.packs);
    await db.folders.bulkAdd(b.folders);
    await db.examples.bulkAdd(b.examples);
    await db.sessions.bulkAdd(b.sessions);
    await db.attempts.bulkAdd(b.attempts);
    // The backup folder is this device's permission, so its schedule is not the file's either
    // (v0.17.0): another device's schedule would report backups that never run here.
    await db.settings.bulkAdd(
      b.settings.map(({ automaticBackups: _file, ...row }) => ({
        ...row,
        ...(own?.automaticBackups ? { automaticBackups: own.automaticBackups } : {}),
      })),
    );
    await db.metadata.bulkAdd(b.metadata);
    await db.packLearning.bulkAdd(b.packLearning);
    await db.undoCheckpoints.bulkAdd(b.undoCheckpoints);
    await db.corrections.bulkAdd(b.corrections);
    await db.studyTime.bulkAdd(b.studyTime);
    // The file's ledger is restored under a fresh generation, never the file's marker (A37).
    await db.metadata.put(freshGeneration());
  });
}
export class LibraryChangedError extends Error {
  constructor() {
    super('Your library changed while it was being saved. Nothing was replaced; try again.');
    this.name = 'LibraryChangedError';
  }
}
