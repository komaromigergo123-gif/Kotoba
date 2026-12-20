import { creditKey } from '../progression/credit';
import { retainGroupUnlocks } from '../guided/models';
import { db } from '../db/database';
import { discardLegacyWordFields, ignoreLegacyWordFields } from '../domain/legacyVocabulary';
import { now, type Session, type Word, type Pack, type Example } from '../domain/models';
import type { UndoCheckpoint } from './undoModels';

export const undoScope = (s: Session) => (s.guided ? `guided:${s.guided.packId}` : 'practice');
export const undoAllowed = (s: Session) =>
  (!s.config.mode || s.config.mode === 'practice') && !s.config.guidedCheck;
const stable = (value: unknown, clean = false): string | undefined =>
  JSON.stringify(value, (_key, entry: unknown) => {
    const item = clean ? ignoreLegacyWordFields(entry) : entry;
    return item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b)))
      : item;
  });
const equal = (a: unknown, b: unknown) => stable(a, true) === stable(b, true);
const learningState = (learning?: UndoCheckpoint['learning']) =>
  learning && {
    ...learning,
    groups: learning.groups.map((g) => ({ ...g, revealedWordId: undefined })),
  };
/**
 * Revealing the current Flashcard (Mental recall) before rating it is not a conflicting change
 * (v0.16.6): Undo still returns to the previous answer, and that reveal is discarded with it.
 */
const sessionState = (current?: Session, expected?: Session) => {
  if (!current || !expected || current.feedback) return current;
  const before = expected.mentalRevealedIds ?? [];
  const added = (current.mentalRevealedIds ?? []).filter((id) => !before.includes(id));
  const shown = current.questions[current.index]?.id;
  return added.length && added.every((id) => id === shown)
    ? { ...current, mentalRevealedIds: expected.mentalRevealedIds }
    : current;
};
// Content/membership changes invalidate a checkpoint; unrelated attempts never get rewritten.
export async function readUndoGuard() {
  const [words, packs, examples] = await Promise.all([
    db.words.toArray(),
    db.packs.toArray(),
    db.examples.toArray(),
  ]);
  return undoGuard(words, packs, examples);
}
export function undoGuard(words: Word[], packs: Pack[], examples: Example[]) {
  const source = stable([
    words,
    packs.map(({ lastLearningAt: _activity, ...pack }) => pack),
    examples,
  ])!;
  let hash = 2166136261;
  let second = 5381;
  for (let i = 0; i < source.length; i++) {
    hash = Math.imul(hash ^ source.charCodeAt(i), 16777619);
    second = Math.imul(second, 33) ^ source.charCodeAt(i);
  }
  return `${source.length}:${hash >>> 0}:${second >>> 0}`;
}
export async function checkpointAnswer(s: Session, attemptId: string) {
  if (!undoAllowed(s)) {
    await db.undoCheckpoints.delete(undoScope(s));
    return;
  }
  const checkpoint: UndoCheckpoint = {
    scope: undoScope(s),
    session: s,
    attemptId,
    learning: s.guided ? await db.packLearning.get(s.guided.packId) : undefined,
    guard: await readUndoGuard(),
    createdSessions: [],
  };
  await db.undoCheckpoints.put(checkpoint);
}
export async function sealSession(s: Session) {
  const c = await db.undoCheckpoints.get(undoScope(s));
  if (c?.session?.id === s.id)
    await db.undoCheckpoints.update(c.scope, { expectedSession: await db.sessions.get(s.id) });
}
/** Called only by the idempotent guided coordinator, in its existing transaction. */
export async function sealLearning(packId: string, before: unknown) {
  const scope = `guided:${packId}`;
  const c = await db.undoCheckpoints.get(scope);
  if (!c || !equal(before, c.expectedLearning ?? c.learning)) return;
  const learning = await db.packLearning.get(packId);
  const previousIds = new Set(c.learning?.groups.flatMap((g) => g.sessionIds) ?? []);
  if (c.session) previousIds.add(c.session.id);
  const createdSessions = (
    await db.sessions.bulkGet(
      learning?.groups.flatMap((g) => g.sessionIds).filter((id) => !previousIds.has(id)) ?? [],
    )
  ).flatMap((s) => (s ? [c.createdSessions.find((existing) => existing.id === s.id) ?? s] : []));
  await db.undoCheckpoints.update(scope, { expectedLearning: learning, createdSessions });
}
export async function canUndo(c: UndoCheckpoint) {
  if (c.guard !== (await readUndoGuard())) return false;
  if (
    c.session &&
    (!undoAllowed(c.session) ||
      !equal(
        sessionState(await db.sessions.get(c.session.id), c.expectedSession),
        c.expectedSession,
      ))
  )
    return false;
  if (
    c.learning &&
    !equal(
      learningState(await db.packLearning.get(c.learning.packId)),
      learningState(c.expectedLearning ?? c.learning),
    )
  )
    return false;
  if (c.word && !equal(await db.words.get(c.word.id), c.expectedWord)) return false;
  for (const s of c.createdSessions) {
    if (
      !equal(await db.sessions.get(s.id), s) ||
      (await db.attempts.where('sessionId').equals(s.id).count())
    )
      return false;
  }
  if (!c.session && c.createdSessions.some((s) => s.status !== 'active')) return false;
  if (
    c.session &&
    (await db.sessions
      .where('status')
      .equals('active')
      .filter(
        (s) =>
          s.id !== c.session!.id &&
          !c.createdSessions.some((created) => created.id === s.id) &&
          (c.session!.guided ? s.guided?.packId === c.session!.guided.packId : !s.guided),
      )
      .count())
  )
    return false;
  return !c.attemptId || !!(await db.attempts.get(c.attemptId));
}
export async function undoAnswer(scope: string) {
  return db.transaction('rw', db.tables, async () => {
    const c = await db.undoCheckpoints.get(scope);
    if (!c) return false;
    if (!(await canUndo(c))) {
      await db.undoCheckpoints.delete(scope);
      return false;
    }
    if (c.attemptId) {
      const attempt = await db.attempts.get(c.attemptId);
      if (!attempt) return false;
      await db.corrections.add({
        id: attempt.id,
        attempt,
        question: c.session?.questions.find((q) => q.id === attempt.questionId),
        undoneAt: now(),
      });
      await db.attempts.delete(attempt.id);
    }
    if (c.session) {
      const restored = { ...c.session, revision: (c.expectedSession?.revision ?? 0) + 1 };
      await db.sessions.put(restored);
    }
    if (c.learning) {
      const current = await db.packLearning.get(c.learning.packId);
      await db.packLearning.put(retainGroupUnlocks(c.learning, current));
    }
    if (c.word) await db.words.put(discardLegacyWordFields(c.word));
    // Undoing an introduction rating withdraws the familiarity credit it granted (D39).
    if (c.learning && c.word) {
      const wordId = c.word.id;
      const restored = c.learning.groups.some(
        (group) => group.introduced[wordId]?.familiarity === 'familiar',
      );
      if (!restored) await db.metadata.delete(creditKey(wordId, c.learning.packId));
    }
    await db.sessions.bulkDelete(c.createdSessions.map((s) => s.id));
    await db.undoCheckpoints.delete(scope);
    return true;
  });
}
