import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db/database';
import {
  defaultConfig,
  plannedCount,
  scoredTargets,
  type Attempt,
  type ExerciseId,
  type Question,
  type Session,
  type Word,
} from '../domain/models';
import { guidedFixture } from '../guided/fixture';
import { saveGuidedPreferences } from '../guided/service';
import { continuePack } from '../guided/continuePack';
import { excludeFromPack } from '../vocabulary/exclusions';
import { attempt } from '../test-fixtures';
import { packPreparation, preparationConfig } from '../progression/policy';
import { guidedPreferencesSchema } from '../guided/models';
import { advance, finishSession, generateQuestions, submitAnswer } from './engine';

/** A pack's exam preparation asks the chosen number of questions (owner issue #26, 1A). */
const packId = 'guided-pack';
const scoredPairs = (questions: Question[]) =>
  questions.flatMap((q) => scoredTargets(q).map((w) => `${w.id}/${q.exercise}`));
const done = (word: Word, exercise: ExerciseId, i: number): Attempt =>
  attempt(i, {
    id: `done-${word.id}-${exercise}`,
    sessionId: 'earlier',
    questionId: `done-${word.id}-${exercise}`,
    vocabularyId: word.id,
    exercise,
    skill: exercise === 'reading' ? 'reading' : 'meaning',
    phase: 'initial',
    result: exercise === 'mental' ? 'self-assessed' : 'correct',
    assessment: exercise === 'mental' ? 'knew' : undefined,
    readingAssisted: false,
    progressionPolicy: 'skills-v1',
  });
/** Answers that leave each word exactly its last `left` requirements. */
function history(words: Word[], left: (word: Word, i: number) => number) {
  const { entries } = packPreparation(words, []);
  return entries.flatMap(({ word, remaining }, i) =>
    remaining
      .slice(0, Math.max(0, remaining.length - left(word, i)))
      .map((id, n) => done(word, id, i * 20 + n)),
  );
}
const plan = (words: Word[], attempts: Attempt[], count: number, seed: number) =>
  generateQuestions(
    words,
    preparationConfig(defaultConfig, packId, words, attempts, [], undefined, count),
    seed,
    undefined,
    { attempts, packWords: words },
  );

describe('planning the chosen length', () => {
  const words = guidedFixture(60, false).words;
  it('looks past the first ten words when they only supply 27 questions', () => {
    // 60 words with 2 or 3 requirements left: 27 for ten words, far more in the pack.
    const attempts = history(words, (_, i) => (i % 10 < 7 ? 3 : 2));
    for (let seed = 0; seed < 20; seed++) {
      const questions = plan(words, attempts, 50, seed);
      expect(plannedCount(questions)).toBe(50);
      const pairs = scoredPairs(questions);
      expect(new Set(pairs).size).toBe(50);
      const completed = new Set(attempts.map((a) => `${a.vocabularyId}/${a.exercise}`));
      expect(pairs.filter((pair) => completed.has(pair))).toEqual([]);
    }
  });
  it.each([10, 20, 50, 37])('fills %i questions in a nearly prepared pack', (count) => {
    const attempts = history(words, () => 1);
    expect(plannedCount(plan(words, attempts, count, 3))).toBe(count);
  });
  it('stops at what is left when only 27 requirements remain', () => {
    const attempts = history(words, (_, i) => (i < 27 ? 1 : 0));
    const left = packPreparation(words, attempts).entries.reduce(
      (sum, entry) => sum + entry.remaining.length,
      0,
    );
    expect(left).toBe(27);
    const questions = plan(words, attempts, 50, 5);
    expect(plannedCount(questions)).toBe(27);
    expect(new Set(scoredPairs(questions)).size).toBe(27);
  });
  it('fills a session with matching boards only and keeps support pairs unscored', () => {
    const { entries } = packPreparation(words, []);
    const attempts = entries.flatMap(({ word, remaining }, i) =>
      remaining.filter((id) => id !== 'matching').map((id, n) => done(word, id, i * 20 + n)),
    );
    const questions = plan(words, attempts, 50, 7);
    expect(questions.every((q) => q.exercise === 'matching')).toBe(true);
    expect(plannedCount(questions)).toBe(50);
    expect(new Set(scoredPairs(questions)).size).toBe(50);
  });
  it('still opens with the words missed last time', () => {
    const missed = [words[41], words[52]];
    const attempts = [
      ...history(words, () => 2),
      ...missed.map((word, i) =>
        attempt(5000 + i, {
          id: `miss-${i}`,
          sessionId: 'later',
          vocabularyId: word.id,
          exercise: 'ja-en-type',
          skill: 'meaning',
          phase: 'initial',
          result: 'incorrect',
        }),
      ),
    ];
    const questions = plan(words, attempts, 50, 11);
    expect(plannedCount(questions)).toBe(50);
    expect(
      questions
        .slice(0, 2)
        .map((q) => q.targets[0].id)
        .sort(),
    ).toEqual(missed.map((w) => w.id).sort());
  });
});

describe('consecutive sessions', () => {
  beforeEach(async () => {
    await db.delete();
    await db.open();
  });
  const session = async (id: string) => (await db.sessions.get(id))!;
  const start = async () =>
    session(new URLSearchParams((await continuePack(packId)).split('?')[1]).get('session')!);
  async function seed(size: number, count: number) {
    const f = guidedFixture(size, false);
    await db.words.bulkPut(f.words);
    await db.packs.bulkPut(f.packs);
    await db.settings.put(f.settings);
    const ids = f.words.map((w) => w.id);
    await db.packLearning.put({
      version: 1,
      packId,
      preferences: guidedPreferencesSchema.parse({ questionCount: count }),
      completedCollection: true,
      packDeleted: false,
      deletedVocabularyIds: [],
      groups: Array.from({ length: Math.ceil(ids.length / 10) }, (_, i) => {
        const wordIds = ids.slice(i * 10, i * 10 + 10);
        return {
          id: `group-${i}`,
          wordIds,
          introduced: Object.fromEntries(
            wordIds.map((id) => [id, { source: 'discovered' as const }]),
          ),
          phase: 'complete' as const,
          sessionIds: [],
          checkSkipped: false,
          finishedEarly: false,
          nextGroupUnlocked: true as const,
        };
      }),
    });
    return f.words;
  }
  async function answer(id: string) {
    const s = await session(id);
    const q = s.questions[s.index];
    const target = q.targets.find((w) => !s.resolved.includes(w.id))!;
    if (q.exercise === 'mental') await db.sessions.update(id, { mentalRevealedIds: [q.id] });
    await submitAnswer(id, target.id, q.choices.length ? target.id : q.expected[0], {
      hint: false,
      durationMs: 1,
      assessment: q.exercise === 'mental' ? 'knew' : undefined,
    });
    const after = await session(id);
    if (after.feedback) await advance(id, after.feedback.id);
  }
  const recorded = async (s: Session) =>
    (await db.attempts.where('sessionId').equals(s.id).toArray()).filter(
      (a) => !a.preparationSupport && a.phase === 'initial',
    ).length;

  it('plans, shows and records 50 questions in each session while the pack has them', async () => {
    const words = await seed(40, 50);
    const total = packPreparation(words, [], await db.examples.toArray()).entries.reduce(
      (sum, entry) => sum + entry.remaining.length,
      0,
    );
    let left = total;
    const seen: number[] = [];
    while (left > 0 && seen.length < 12) {
      const s = await start();
      expect(s.config).toMatchObject({ preparation: true, count: 50 });
      expect(plannedCount(s.questions)).toBe(Math.min(50, left));
      for (let i = 0; i < 200 && (await session(s.id)).status === 'active'; i++) await answer(s.id);
      const ended = await session(s.id);
      expect(ended.status).toBe('completed');
      expect(plannedCount(ended.questions)).toBe(ended.planned);
      expect(await recorded(ended)).toBe(ended.planned);
      seen.push(ended.planned!);
      left = packPreparation(
        words,
        await db.attempts.toArray(),
        await db.examples.toArray(),
      ).entries.reduce((sum, entry) => sum + entry.remaining.length, 0);
    }
    expect(seen.slice(0, -1).every((n) => n === 50)).toBe(true);
    expect(seen.reduce((a, b) => a + b, 0)).toBe(total);
  }, 120000);

  it('replaces questions whose requirement is completed elsewhere during practice', async () => {
    await seed(40, 20);
    const s = await start();
    const pending = scoredPairs(s.questions.slice(1, 9)).map((pair) => pair.split('/'));
    await db.attempts.bulkPut(
      pending.map(([id, exercise], i) =>
        done(
          s.questions.flatMap((q) => q.targets).find((w) => w.id === id)!,
          exercise as ExerciseId,
          i,
        ),
      ),
    );
    for (let i = 0; i < 200 && (await session(s.id)).status === 'active'; i++) await answer(s.id);
    const ended = await session(s.id);
    expect(ended.planned).toBe(20);
    expect(await recorded(ended)).toBe(20);
    expect(new Set(scoredPairs(ended.questions)).size).toBe(20);
  }, 60000);

  it('replaces the questions of a word excluded from the pack', async () => {
    await seed(40, 20);
    const s = await start();
    await answer(s.id);
    const gone = (await session(s.id)).questions[3].targets[0].id;
    await excludeFromPack(gone, packId);
    for (let i = 0; i < 200 && (await session(s.id)).status === 'active'; i++) await answer(s.id);
    const ended = await session(s.id);
    expect(ended.questions.slice(1).some((q) => q.targets.some((w) => w.id === gone))).toBe(false);
    expect(ended.planned).toBe(20);
  }, 60000);
  it('keeps an interrupted session as it was planned', async () => {
    await seed(40, 20);
    const s = await start();
    await saveGuidedPreferences(packId, { questionCount: 50 });
    expect((await session(s.id)).planned).toBe(20);
    await finishSession(s.id);
    expect((await start()).planned).toBe(50);
  }, 60000);
});
