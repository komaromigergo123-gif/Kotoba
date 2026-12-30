import { beforeEach, describe, expect, it } from 'vitest';
import { createBackup } from '../backup/snapshot';
import { restoreBackup } from '../backup/restore';
import { db } from '../db/database';
import { plannedCount, scoredTargets, type Session } from '../domain/models';
import { continuePack } from '../guided/continuePack';
import { guidedFixture } from '../guided/fixture';
import { guidedPreferencesSchema, packLearningSchema, type PackLearning } from '../guided/models';
import { saveGuidedPreferences } from '../guided/service';
import {
  finalExamConfig,
  learnedPracticeConfig,
  packContents,
  packPracticeConfig,
} from '../progression/policy';
import { attempt } from '../test-fixtures';
import { excludeFromPack } from '../vocabulary/exclusions';
import { advance, finishSession, startSession, submitAnswer } from './engine';
import { registry, seeded } from './exercises';

// Question count of a learned pack's practice (issue #27 phase 5). Synthetic data only.
const packId = 'guided-pack';
beforeEach(async () => {
  await db.delete();
  await db.open();
});
/** A pack whose final exam is passed, with an optional saved question count. */
async function learned(size: number, preferences: Partial<PackLearning['preferences']> = {}) {
  const f = guidedFixture(size, false);
  await db.words.bulkPut(f.words);
  await db.packs.bulkPut(f.packs);
  await db.settings.put(f.settings);
  await db.packLearning.put({
    version: 1,
    packId,
    preferences: guidedPreferencesSchema.parse(preferences),
    completedCollection: true,
    packDeleted: false,
    deletedVocabularyIds: [],
    groups: Array.from({ length: Math.ceil(size / 10) }, (_, i) => {
      const ids = f.words.slice(i * 10, i * 10 + 10).map((w) => w.id);
      return {
        id: `group-${i}`,
        wordIds: ids,
        introduced: Object.fromEntries(ids.map((id) => [id, { source: 'discovered' as const }])),
        phase: 'complete' as const,
        sessionIds: [],
        checkSkipped: false,
        finishedEarly: false,
        nextGroupUnlocked: true as const,
      };
    }),
  });
  const config = finalExamConfig(f.settings.config, packId, f.words);
  const time = '2026-12-01T10:00:00.000Z';
  const questions = f.words.map((word, i) => ({
    ...registry['ja-en-type'].generate(word, f.words, seeded(i), config, 1),
    id: `exam-${i}`,
  }));
  await db.sessions.put({
    id: 'exam',
    config,
    seed: 1,
    questions,
    index: 0,
    resolved: [],
    hintedQuestionIds: [],
    planned: size,
    status: 'completed',
    startedAt: time,
    endedAt: time,
    officialExam: { packId, contents: packContents(f.words, []) },
  });
  await db.attempts.bulkPut(
    questions.map((q, i) =>
      attempt(i, {
        id: `exam-attempt-${i}`,
        sessionId: 'exam',
        questionId: q.id,
        vocabularyId: q.targets[0].id,
        exercise: 'ja-en-type',
        skill: 'meaning',
        phase: 'initial',
        timestamp: time,
        result: 'correct',
      }),
    ),
  );
  return f;
}
const session = async (id: string) => (await db.sessions.get(id))!;
const next = async () =>
  session(new URLSearchParams((await continuePack(packId)).split('?')[1]).get('session')!);
const asked = (s: Session) => s.questions.flatMap((q) => scoredTargets(q).map((w) => w.id));
async function answer(id: string, correct: (word: string) => boolean = () => true) {
  const s = await session(id);
  const q = s.questions[s.index];
  const target = q.targets.find((w) => !s.resolved.includes(w.id))!;
  if (q.exercise === 'mental') {
    await db.sessions.update(id, { mentalRevealedIds: [q.id] });
    await submitAnswer(id, target.id, '', {
      hint: false,
      durationMs: 1,
      assessment: correct(target.id) ? 'knew' : 'did-not-know',
    });
  } else
    await submitAnswer(id, target.id, q.choices.length ? target.id : q.expected[0], {
      hint: false,
      durationMs: 1,
      result: correct(target.id) ? undefined : 'revealed',
    });
  const after = await session(id);
  if (after.feedback) await advance(id, after.feedback.id);
}
async function complete(id: string, correct?: (word: string) => boolean) {
  for (let i = 0; i < 400 && (await session(id)).status === 'active'; i++)
    await answer(id, correct);
  return session(id);
}

describe('practice after the exam', () => {
  it('stays unlimited until a count is chosen, and older packs keep their preferences', async () => {
    await learned(12);
    expect('learnedQuestionCount' in (await db.packLearning.get(packId))!.preferences).toBe(false);
    const s = await next();
    expect(s.config).toMatchObject({ unlimited: true, packActivity: 'practice' });
    await finishSession(s.id);
    await saveGuidedPreferences(packId, { learnedQuestionCount: 10 });
    expect((await next()).config).toMatchObject({ unlimited: false, count: 10 });
  });
  it('ends after the chosen count with results and offers the next session', async () => {
    await learned(30, { learnedQuestionCount: 10 });
    const first = await next();
    expect(plannedCount(first.questions)).toBe(10);
    expect(await complete(first.id)).toMatchObject({ status: 'completed', planned: 10 });
    const second = await next();
    expect(second.id).not.toBe(first.id);
    expect(asked(second).some((id) => asked(first).includes(id))).toBe(false);
  });
  it('asks every word once before any returns, over consecutive sessions', async () => {
    const f = await learned(47, { learnedQuestionCount: 20 });
    const order: string[] = [];
    for (let i = 0; i < 7; i++) order.push(...asked(await complete((await next()).id)));
    expect(order).toHaveLength(140);
    // Whole rounds, wherever a session ends: 47 words each.
    for (let round = 0; round < 2; round++)
      expect(new Set(order.slice(round * 47, round * 47 + 47)).size).toBe(47);
    expect(new Set(order).size).toBe(f.words.length);
  }, 60_000);
  it('returns missed words early without ever holding back the strong ones', async () => {
    const f = await learned(60, { learnedQuestionCount: 20 });
    const weak = new Set(f.words.slice(0, 6).map((w) => w.id));
    const counts = new Map<string, number>();
    const sessions = [];
    for (let i = 0; i < 9; i++) {
      const s = await complete((await next()).id, (id) => !weak.has(id));
      sessions.push(s);
      expect(plannedCount(s.questions)).toBe(20);
      const ids = asked(s);
      ids.forEach((id, at) => expect(ids[at + 1]).not.toBe(id));
      for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    const [strong, often] = [
      f.words.filter((w) => !weak.has(w.id)).map((w) => counts.get(w.id) ?? 0),
      [...weak].map((id) => counts.get(id) ?? 0),
    ];
    expect(Math.min(...strong)).toBeGreaterThanOrEqual(2);
    expect(Math.max(...strong) - Math.min(...strong)).toBeLessThanOrEqual(1);
    expect(Math.min(...often)).toBeGreaterThan(Math.max(...strong) - 1);
    expect(often.reduce((a, b) => a + b) / 6).toBeGreaterThan(
      strong.reduce((a, b) => a + b) / strong.length + 0.5,
    );
  }, 60_000);
  it('goes on where an early finish and an unlimited session stopped', async () => {
    const f = await learned(40, { learnedQuestionCount: 20 });
    const first = await next();
    for (let i = 0; i < 40 && (await session(first.id)).index < 5; i++) await answer(first.id);
    await finishSession(first.id);
    const answered = new Set(
      (await db.attempts.where('sessionId').equals(first.id).toArray())
        .filter((a) => !a.preparationSupport)
        .map((a) => a.vocabularyId),
    );
    const free = await startSession({
      ...packPracticeConfig(f.settings.config, packId, false),
      introducedOnly: true,
    });
    for (let i = 0; i < 40 && (await session(free.id)).index < 5; i++) await answer(free.id);
    await finishSession(free.id);
    for (const a of await db.attempts.where('sessionId').equals(free.id).toArray())
      if (!a.preparationSupport) answered.add(a.vocabularyId);
    const s = await next();
    expect(
      asked(s)
        .slice(0, 40 - answered.size)
        .some((id) => answered.has(id)),
    ).toBe(false);
  }, 60_000);
  it('repeats a pack smaller than the count, and keeps the count when a word is excluded', async () => {
    const f = await learned(8, { learnedQuestionCount: 20 });
    const s = await next();
    expect(plannedCount(s.questions)).toBe(20);
    expect(new Set(asked(s).slice(0, 8)).size).toBe(8);
    await answer(s.id);
    const later = asked(await session(s.id)).at(-1)!;
    await excludeFromPack(later, packId);
    const after = await session(s.id);
    expect(plannedCount(after.questions)).toBe(20);
    expect(asked(after).slice(2)).not.toContain(later);
    expect(f.words).toHaveLength(8);
  });
  it('leaves exam preparation, difficult practice and group practice as they were', async () => {
    const f = await learned(20, { learnedQuestionCount: 30, questionCount: 15 });
    await db.sessions.delete('exam');
    await db.attempts.clear();
    const s = await next();
    expect(s.config).toMatchObject({ preparation: true, count: 15 });
    expect(learnedPracticeConfig(f.settings.config, packId).unlimited).toBe(true);
  });
  it('is saved with the pack in backups and removed by an older version only', async () => {
    await learned(12, { learnedQuestionCount: 25 });
    const backup = await createBackup();
    await db.delete();
    await db.open();
    await restoreBackup(backup);
    const saved = (await db.packLearning.get(packId))!;
    expect(saved.preferences.learnedQuestionCount).toBe(25);
    // v0.17.7 drops the field when it writes the pack; the pack is then unlimited again.
    const { learnedQuestionCount: _dropped, ...older } = saved.preferences;
    await db.packLearning.put(packLearningSchema.parse({ ...saved, preferences: older }));
    expect((await next()).config.unlimited).toBe(true);
    await expect(saveGuidedPreferences(packId, { learnedQuestionCount: 0 })).rejects.toThrow();
  });
});
