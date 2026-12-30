import { beforeEach, describe, it, expect } from 'vitest';
import { db } from '../db/database';
import {
  defaultConfig as adaptiveDefaults,
  defaultSettings,
  independent,
  type Config,
  type Session,
  type Question,
  plannedCount,
} from '../domain/models';
import { undoAnswer } from './undo';
import { checkedSnapshot, portable, snapshotDelta } from '../sync/snapshot';
import { createBackup } from '../backup/snapshot';
import { restoreBackup } from '../backup/restore';
import { summarize, wordMetrics } from '../analytics/metrics';
import { starterWords } from '../domain/starter';
import { meaningAnswers } from '../domain/meanings';
import { attempt } from '../test-fixtures';
import { matchingRound } from './exercises';
import {
  generateQuestions,
  startSession,
  submitAnswer,
  advance,
  finishSession,
  selectPool,
  acceptManually,
} from './engine';
const defaultConfig = { ...adaptiveDefaults, adaptive: false, maxRetries: 0 };
const words = starterWords();
const packWords = words.slice(0, 24).map((w) => ({ ...w, packIds: ['practice-pack'] }));
const packConfig: Config = {
  ...defaultConfig,
  packIds: ['practice-pack'],
  packActivity: 'practice',
  count: 18,
};
const targetIds = (s: Session) => new Set(s.questions.flatMap((q) => q.targets.map((w) => w.id)));
const scoredCount = (questions: Question[]) =>
  questions.reduce((n, q) => n + q.targets.length - (q.matchingSupportIds?.length ?? 0), 0);
beforeEach(async () => {
  await db.delete();
  await db.open();
  await db.words.bulkAdd(words);
  await db.settings.put(defaultSettings);
});
describe('session engine', () => {
  it('chooses up to ten eligible pack words before generating multiple exercise types', async () => {
    await db.words.bulkPut(packWords);
    const config = { ...packConfig, exercises: ['ja-en-type', 'en-ja-type', 'matching'] } as const;
    const plan = (seed: number) =>
      generateQuestions(
        packWords,
        { ...config, exercises: [...config.exercises] },
        seed,
        undefined,
        {
          packWords,
        },
      );
    const planned = (questions: Question[]) =>
      new Set(questions.flatMap((q) => q.targets.map((w) => w.id)));
    const questions = plan(1);
    expect(planned(questions).size).toBe(10);
    expect(scoredCount(questions)).toBe(18);
    expect(new Set(questions.map((q) => q.exercise)).size).toBeGreaterThan(1);
    expect(planned(plan(7))).not.toEqual(planned(questions));
    // A session with a question count goes round the whole pack instead (issue #27 phase 5).
    const counted = await startSession({ ...config, exercises: [...config.exercises] });
    expect(scoredCount(counted.questions)).toBe(18);
    expect(targetIds(counted).size).toBe(18);
    await finishSession(counted.id);

    const standalone = await startSession({
      ...packConfig,
      packActivity: undefined,
      exercises: ['ja-en-type'],
    });
    expect(targetIds(standalone).size).toBe(18);
    await finishSession(standalone.id);

    await db.words.bulkPut(packWords.slice(0, 8).map((w) => ({ ...w, japanese: w.reading })));
    const readingOnly = await startSession({
      ...packConfig,
      exercises: ['reading'],
      wordIds: packWords.slice(0, 12).map((w) => w.id),
    });
    expect(targetIds(readingOnly)).toEqual(new Set(packWords.slice(8, 12).map((w) => w.id)));
  });

  it('keeps follow-ups and corrective retries within the original word selection', async () => {
    await db.words.bulkPut(packWords);
    const practice = await startSession({ ...packConfig, adaptive: true, mode: 'practice' });
    const first = practice.questions[0];
    expect(first.exercise).toBe('introduction');
    await submitAnswer(practice.id, first.targets[0].id, '', { hint: false, durationMs: 1 });
    const followed = (await db.sessions.get(practice.id))!;
    expect(followed.questions.find((q) => q.phase === 'followup')?.targets[0].id).toBe(
      first.targets[0].id,
    );
    expect(targetIds(followed)).toEqual(targetIds(practice));
    await finishSession(practice.id);

    const recall = await startSession({ ...packConfig, exercises: ['ja-en-type'], maxRetries: 1 });
    const failed = recall.questions[0];
    await submitAnswer(recall.id, failed.targets[0].id, 'wrong', { hint: false, durationMs: 1 });
    const retried = (await db.sessions.get(recall.id))!;
    expect(retried.questions.find((q) => q.phase === 'corrective')?.targets[0].id).toBe(
      failed.targets[0].id,
    );
    expect(targetIds(retried)).toEqual(targetIds(recall));
  });

  it('resumes saved targets and rotates to other words when an unlimited pack session adds a batch', async () => {
    await db.words.bulkPut(packWords);
    const practice = await startSession({
      ...packConfig,
      unlimited: true,
      exercises: ['ja-en-type'],
    });
    const options = { hint: false, durationMs: 1 };
    const first = practice.questions[0];
    await submitAnswer(practice.id, first.targets[0].id, first.expected[0], options);
    db.close();
    await db.open();
    const resumed = (await db.sessions.get(practice.id))!;
    expect(resumed.questions).toEqual(practice.questions);
    expect(resumed.feedback?.vocabularyId).toBe(first.targets[0].id);
    await advance(practice.id);
    for (const q of resumed.questions.slice(1)) {
      await submitAnswer(practice.id, q.targets[0].id, q.expected[0], options);
      await advance(practice.id);
    }
    const extended = (await db.sessions.get(practice.id))!;
    expect(extended.planned).toBeGreaterThan(practice.planned);
    // The next batch asks words the session has not asked yet (7A).
    const next = extended.questions.slice(practice.questions.length);
    expect(next.some((q) => targetIds(practice).has(q.targets[0].id))).toBe(false);
  });

  it('rejects insufficient eligible vocabulary instead of fabricating choices', () => {
    expect(() =>
      generateQuestions([words[0]], { ...defaultConfig, exercises: ['matching'] }, 1),
    ).toThrow(/eligible/);
    expect(() =>
      generateQuestions([words[34]], { ...defaultConfig, exercises: ['reading'] }, 1),
    ).toThrow(/eligible/);
  });
  it('generates deterministic targets and exact planned lengths', () => {
    for (const count of [1, 6, 7, 12, 13]) {
      const c = { ...defaultConfig, count };
      const q = generateQuestions(words, c, 42);
      expect(scoredCount(q)).toBe(count);
      expect(q.map((q) => [q.exercise, q.targets.map((w) => w.id)])).toEqual(
        generateQuestions(words, c, 42).map((q) => [q.exercise, q.targets.map((w) => w.id)]),
      );
    }
  });
  it('never generates a one-pair matching round, even at a session boundary', () => {
    expect(() =>
      generateQuestions(words, { ...defaultConfig, count: 1, exercises: ['matching'] }, 1),
    ).toThrow(/two/);
    for (const count of [2, 3, 6, 7, 13, 19]) {
      const q = generateQuestions(words, { ...defaultConfig, count, exercises: ['matching'] }, 3);
      expect(scoredCount(q)).toBe(count);
      expect(q.every((q) => q.targets.length >= 2)).toBe(true);
      if (count >= 5) expect(q.every((q) => q.targets.length === 5)).toBe(true);
    }
  });

  it('finds five unambiguous pairs even when the first candidate blocks a full round', () => {
    const [target, ...partners] = words.slice(0, 5);
    const blocker = {
      ...words[5],
      meaningDetails: undefined,
      meanings: partners.flatMap((w) => w.meanings),
    };
    const candidates = [blocker, ...partners, partners[0]];
    expect(matchingRound(target, candidates, [target, ...candidates], 5)).toEqual([
      target,
      ...partners,
    ]);
  });

  it('fills a preparation round with introduced pack words and only credits pending targets', async () => {
    const [first, second, ...partners] = packWords.slice(0, 7);
    const introduced = partners
      .slice(0, 4)
      .map((w) => ({ ...w, familiarity: 'familiar' as const }));
    await db.words.bulkPut([first, second, ...introduced, partners[4]]);
    const options = { hint: false, durationMs: 1 };
    const s = await startSession({
      ...packConfig,
      preparation: true,
      wordIds: [first.id, second.id],
      exercises: ['matching'],
      count: 3,
    });
    const [q] = s.questions;
    expect(s.questions).toHaveLength(1);
    expect(q.targets).toHaveLength(5);
    expect(
      q.targets
        .filter((w) => !q.matchingSupportIds?.includes(w.id))
        .map((w) => w.id)
        .sort(),
    ).toEqual([first.id, second.id].sort());
    expect(q.matchingSupportIds).toHaveLength(3);
    expect(q.matchingSupportIds?.every((id) => introduced.some((w) => w.id === id))).toBe(true);
    for (const word of q.targets) await submitAnswer(s.id, word.id, word.id, options);
    const saved = await db.attempts.where('sessionId').equals(s.id).toArray();
    expect(saved).toHaveLength(5);
    expect(saved.filter(independent)).toHaveLength(2);
    expect(summarize(saved)).toMatchObject({ total: 2, correct: 2, accuracy: 1 });
    expect(wordMetrics(saved.filter((a) => a.preparationSupport)).count).toBe(0);
  });

  it('keeps out-of-target partners unscored in focused practice and out of protected assessments', () => {
    const [target, ...partners] = words.slice(0, 6);
    const config = { ...defaultConfig, count: 1, exercises: ['matching' as const] };
    const history = partners.map((word, i) => attempt(i, { vocabularyId: word.id }));
    const [q] = generateQuestions([target], config, 2, undefined, {
      attempts: history,
      matchingScope: [target, ...partners],
    });
    expect(q.targets).toHaveLength(5);
    expect(q.matchingSupportIds).toHaveLength(4);
    const assessment = generateQuestions(
      [target, ...partners],
      { ...config, count: 5, mode: 'assessment' },
      2,
      undefined,
      {
        attempts: history,
        matchingScope: [target, ...partners],
      },
    );
    expect(assessment).toHaveLength(1);
    expect(assessment[0].targets).toHaveLength(5);
    expect(assessment[0].matchingSupportIds).toBeUndefined();
  });
  it('keeps short rounds usable even when the last planned target needs a repeat partner', () => {
    for (const [poolSize, count, sizes] of [
      [2, 5, [2, 2, 2]],
      [3, 4, [3, 3]],
    ] as const) {
      const q = generateQuestions(
        words.slice(0, poolSize),
        { ...defaultConfig, count, exercises: ['matching'] },
        1,
      );
      expect(q.map((q) => q.targets.length)).toEqual(sizes);
      expect(scoredCount(q)).toBe(count);
    }
  });
  it('prevents duplicate submissions and persists completion', async () => {
    const s = await startSession({ ...defaultConfig, count: 1, exercises: ['ja-en-type'] });
    const q = s.questions[0];
    await Promise.all([
      submitAnswer(s.id, q.targets[0].id, q.expected[0], { hint: false, durationMs: 10 }),
      submitAnswer(s.id, q.targets[0].id, q.expected[0], { hint: false, durationMs: 10 }),
    ]);
    expect(await db.attempts.count()).toBe(1);
    await advance(s.id);
    expect((await db.sessions.get(s.id))?.status).toBe('completed');
  });
  it('counts matching errors as attempts and correct targets as planned progress', async () => {
    const s = await startSession({ ...defaultConfig, count: 6, exercises: ['matching'] });
    const q = s.questions[0];
    const a = q.targets[0],
      b = q.targets[1];
    await submitAnswer(s.id, a.id, b.id, { hint: false, durationMs: 10 });
    expect((await db.sessions.get(s.id))?.resolved).toHaveLength(0);
    await advance(s.id);
    await submitAnswer(s.id, a.id, a.id, { hint: false, durationMs: 10 });
    expect((await db.sessions.get(s.id))?.resolved).toEqual([a.id]);
    expect(await db.attempts.count()).toBe(2);
    // A18: the two five-pair boards carry four support pairs that are not planned questions.
    expect(s.questions.reduce((n, question) => n + question.targets.length, 0)).toBe(10);
    expect(scoredCount(s.questions)).toBe(6);
    expect(s.planned).toBe(6);
    expect((await db.sessions.get(s.id))?.planned).toBe(s.planned);
    await advance(s.id);
    await submitAnswer(s.id, a.id, a.id, { hint: false, durationMs: 10 });
    expect(await db.attempts.count()).toBe(2);
  });
  it('preserves manual acceptance provenance and the original expected answer snapshot', async () => {
    // A word with one meaning: several meanings require choosing one (AUD-05, tested separately).
    const single = (await db.words.toArray()).find((word) => word.meanings.length === 1)!;
    const s = await startSession({
      ...defaultConfig,
      count: 1,
      exercises: ['ja-en-type'],
      wordIds: [single.id],
    });
    const q = s.questions[0];
    await submitAnswer(s.id, q.targets[0].id, 'my alternative', { hint: false, durationMs: 3 });
    await acceptManually(s.id, 'my alternative');
    expect((await db.attempts.toArray())[0]).toMatchObject({
      result: 'correct',
      automaticResult: 'incorrect',
    });
    // An accepted answer of the word's meaning, not a new meaning (AUD-05).
    const saved = (await db.words.get(q.targets[0].id))!;
    expect(saved.meanings).not.toContain('my alternative');
    expect(meaningAnswers(saved)).toContain('my alternative');
    expect((await db.attempts.toArray())[0].expected).not.toContain('my alternative');
    expect(await undoAnswer('practice')).toBe(true);
    expect(await db.attempts.count()).toBe(0);
    expect(meaningAnswers((await db.words.get(q.targets[0].id))!)).toContain('my alternative');
    await finishSession(s.id);
    const future = await startSession({ ...s.config, wordIds: [q.targets[0].id] });
    expect(
      await submitAnswer(future.id, q.targets[0].id, 'my alternative', {
        hint: false,
        durationMs: 1,
      }),
    ).toMatchObject({ result: 'correct', automaticResult: 'correct' });
  });
  it('awards one-time practice credit and keeps accepted feedback and undo portable', async () => {
    await db.words.bulkPut(words.map((word) => ({ ...word, packIds: [] })));
    const s = await startSession({
      ...defaultConfig,
      count: 8,
      maxRetries: 1,
      exercises: ['ja-en-type'],
    });
    const q = s.questions[0];
    const word = q.targets[0];
    const answer = 'valid but unlisted wording';
    const options = { hint: false, durationMs: 1 };
    const rejected = (await submitAnswer(s.id, word.id, answer, options))!;
    const rejectedBackup = portable(await createBackup());
    expect((await db.sessions.get(s.id))?.questions).toHaveLength(9);
    await acceptManually(s.id);
    const acceptedBackup = checkedSnapshot(portable(await createBackup()));
    const accepted = acceptedBackup.attempts.find(({ id }) => id === rejected.id)!;
    expect(snapshotDelta(rejectedBackup, acceptedBackup).tables.attempts.upsert).toEqual([
      accepted,
    ]);
    expect(accepted).toMatchObject({ result: 'correct', automaticResult: 'incorrect' });
    expect(summarize([accepted])).toMatchObject({ accuracy: 1, correct: 1, overrides: 1 });
    expect(summarize([{ ...accepted, result: 'manual' }])).toMatchObject({
      accuracy: null,
      correct: 0,
    });
    const history = [false, false, true, true].map((correct, i) => ({
      ...rejected,
      id: 'history-' + i,
      sessionId: 'earlier-' + i,
      result: correct ? ('correct' as const) : ('incorrect' as const),
      automaticResult: correct ? ('correct' as const) : ('incorrect' as const),
      timestamp: new Date(Date.UTC(2020, 0, 1, 0, 0, i)).toISOString(),
    }));
    expect(wordMetrics(history).weak).toBe(true);
    expect(wordMetrics([...history, accepted]).weak).toBe(false);
    expect(independent({ ...accepted, readingAssisted: true })).toBe(false);
    expect(independent({ ...accepted, phase: 'corrective' })).toBe(false);
    await restoreBackup(acceptedBackup);
    const restored = await db.sessions.get(s.id);
    expect(restored?.feedback).toMatchObject({
      id: rejected.id,
      result: 'correct',
      automaticResult: 'incorrect',
    });
    expect(restored?.questions).toEqual(s.questions);
    expect((await db.words.get(word.id))?.meanings).toEqual(word.meanings);
    expect(await undoAnswer('practice')).toBe(true);
    expect(await db.attempts.get(rejected.id)).toBeUndefined();
    expect((await db.sessions.get(s.id))?.feedback).toBeUndefined();
    expect(await submitAnswer(s.id, word.id, answer, options)).toMatchObject({
      result: 'incorrect',
    });
  });

  it.each([
    { mode: 'exam', feedbackMode: 'immediate' },
    { mode: 'exam', feedbackMode: 'deferred' },
    { mode: 'assessment' },
    { guidedCheck: true },
  ] satisfies Partial<Config>[])(
    'rejects manual acceptance in protected activity %o',
    async (protection) => {
      const s = await startSession({ ...defaultConfig, count: 1, exercises: ['ja-en-type'] });
      await db.sessions.update(s.id, { config: { ...s.config, ...protection } });
      const word = s.questions[0].targets[0];
      const answer = 'unlisted wording';
      const rejected = await submitAnswer(s.id, word.id, answer, { hint: false, durationMs: 1 });
      const submitted = await db.sessions.get(s.id);
      await acceptManually(s.id);
      await acceptManually(s.id, answer);
      expect(await db.sessions.get(s.id)).toEqual(submitted);
      expect((await db.words.get(word.id))?.meanings).toEqual(word.meanings);
      expect((await db.words.get(word.id))?.meaningDetails).toEqual(word.meaningDetails);
      expect(await db.attempts.toArray()).toEqual([rejected]);
      expect(rejected?.result).toBe('incorrect');
    },
  );
  it('keeps unpracticed separate from weak selection and excludes archives', () => {
    expect(selectPool(words, [], { ...defaultConfig, selection: 'weak' })).toHaveLength(0);
    expect(selectPool([{ ...words[0], archived: true }], [], defaultConfig)).toHaveLength(0);
    expect(selectPool(words, [], { ...defaultConfig, selection: 'unpracticed' })).toHaveLength(60);
  });
  it('extends unlimited sessions and survives database reopening', async () => {
    const s = await startSession({ ...defaultConfig, unlimited: true, exercises: ['ja-en-type'] });
    for (const q of s.questions) {
      await submitAnswer(s.id, q.targets[0].id, q.expected[0], { hint: false, durationMs: 2 });
      await advance(s.id);
    }
    db.close();
    await db.open();
    const saved = await db.sessions.get(s.id);
    expect(saved?.status).toBe('active');
    expect(saved!.questions.length).toBeGreaterThan(s.questions.length);
    expect(await db.attempts.count()).toBe(s.questions.length);
  });
});

// A18: matching support pairs never count toward the requested scored question count.
it('A18: ordinary practice plans exactly the requested scored question count', async () => {
  const config: Config = {
    ...defaultConfig,
    adaptive: false,
    exercises: [
      'matching',
      'ja-en-choice',
      'en-ja-choice',
      'ja-en-type',
      'word-building',
      'reading',
    ],
    count: 12,
    maxRetries: 0,
  };
  for (let i = 0; i < 4; i++) {
    const session = await startSession(config);
    expect(scoredCount(session.questions)).toBe(12);
    expect(session.planned).toBe(12);
    await db.sessions.clear();
  }
});

it('A18: scored count, planned total and five-pair boards agree across practice modes', () => {
  const pack = words.map((w) => ({ ...w, packIds: ['p'] }));
  const history = words
    .slice(0, 30)
    .map((w, i) => attempt(i, { id: 'h' + i, vocabularyId: w.id, sessionId: 'old' }));
  const exercises: Config['exercises'] = [
    'matching',
    'ja-en-choice',
    'en-ja-choice',
    'ja-en-type',
    'word-building',
    'reading',
  ];
  let fivePairBoards = 0;
  for (const [pool, packIds, evidence] of [
    [words, [], {}],
    [words, [], { attempts: history }],
    [pack, ['p'], { attempts: history, packWords: pack }],
  ] as const)
    for (const count of [5, 7, 12, 13])
      for (let seed = 1; seed < 60; seed++) {
        const config: Config = {
          ...defaultConfig,
          count,
          exercises,
          packIds: [...packIds],
          packActivity: packIds.length ? 'practice' : undefined,
        };
        const questions = generateQuestions([...pool], config, seed, undefined, {
          ...evidence,
          attempts: evidence.attempts ? [...evidence.attempts] : [],
        });
        expect(scoredCount(questions)).toBe(count);
        expect(plannedCount(questions)).toBe(count);
        for (const question of questions.filter((q) => q.exercise === 'matching')) {
          expect(question.targets.length).toBeGreaterThanOrEqual(2);
          if (question.targets.length === 5) fivePairBoards++;
        }
      }
  // Boards keep five pairs with eligible support instead of shrinking to the remaining count.
  expect(fivePairBoards).toBeGreaterThan(100);
});
