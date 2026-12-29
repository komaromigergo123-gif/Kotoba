import { beforeEach, describe, expect, it } from 'vitest';
import { db, archiveWords, saveWord } from '../db/database';
import { guidedFixture } from '../guided/fixture';
import { continuePack } from '../guided/continuePack';
import { guidedPreferencesSchema, type PackLearning } from '../guided/models';
import { planGuidedQuestions, guidedConfig } from '../guided/policy';
import { packPracticeConfig, preparationConfig } from '../progression/policy';
import { excludeFromPack, restoreToPack } from '../vocabulary/exclusions';
import { attempt } from '../test-fixtures';
import {
  defaultConfig,
  scoredTargets,
  type Attempt,
  type Config,
  type Session,
  type Word,
} from '../domain/models';
import { groupAttempts } from '../analytics/metrics';
import { missedExercises } from './policy';
import { packExercises } from '../progression/skills';
import {
  advance,
  finishSession,
  generateQuestions,
  revealReading,
  startSession,
  submitAnswer,
} from './engine';

// v0.17.0 (issue #22): synthetic data only.
const packId = 'guided-pack';
beforeEach(async () => {
  await db.delete();
  await db.open();
});
async function seed(size: number) {
  const f = guidedFixture(size, false);
  await db.words.bulkPut(f.words);
  await db.packs.bulkPut(f.packs);
  await db.settings.put(f.settings);
  return f;
}
const session = async (id: string) => (await db.sessions.get(id))!;
const introduced = (words: Word[]): PackLearning => ({
  version: 1,
  packId,
  preferences: guidedPreferencesSchema.parse({}),
  completedCollection: true,
  packDeleted: false,
  deletedVocabularyIds: [],
  groups: Array.from({ length: Math.ceil(words.length / 10) }, (_, i) => {
    const ids = words.slice(i * 10, i * 10 + 10).map((w) => w.id);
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
/** Answers the current target; a wrong answer never matches an accepted one. */
async function answer(id: string, correct = true) {
  const s = await session(id);
  const q = s.questions[s.index];
  const target = q.targets.find((w) => !s.resolved.includes(w.id))!;
  if (q.exercise === 'mental') {
    await db.sessions.update(id, { mentalRevealedIds: [q.id] });
    await submitAnswer(id, target.id, '', {
      hint: false,
      durationMs: 1,
      assessment: correct ? 'knew' : 'did-not-know',
    });
  } else
    await submitAnswer(id, target.id, q.choices.length ? target.id : q.expected[0], {
      hint: false,
      durationMs: 1,
      result: correct ? undefined : 'revealed',
    });
  const after = await session(id);
  if (after.feedback) await advance(id, after.feedback.id);
}
const scoredIds = (s: Session) => s.questions.flatMap((q) => scoredTargets(q).map((w) => w.id));

describe('missed words return next session (6A)', () => {
  const words = guidedFixture(30, false).words;
  const miss = (word: Word, i: number, exercise: Attempt['exercise'] = 'ja-en-type') =>
    attempt(i, {
      vocabularyId: word.id,
      exercise,
      skill: 'meaning',
      phase: 'initial',
      result: 'incorrect',
    });
  it('puts missed words first with another exercise, without repeating a pair', () => {
    const missed = [words[17], words[23]];
    const attempts = missed.map((word, i) => miss(word, i));
    const config = preparationConfig(defaultConfig, packId, words, attempts);
    expect(config.wordIds?.slice(0, 2).sort()).toEqual(missed.map((w) => w.id).sort());
    for (let seed = 0; seed < 30; seed++) {
      const questions = generateQuestions(words, config, seed, undefined, {
        attempts,
        packWords: words,
      });
      const planned = questions.flatMap((q) => scoredTargets(q).map((w) => [w.id, q.exercise]));
      expect(planned).toHaveLength(10);
      for (const word of missed) {
        const own = planned.filter(([id]) => id === word.id);
        expect(own.length).toBeGreaterThan(0);
        expect(own[0][1]).not.toBe('ja-en-type');
      }
      expect(new Set(planned.map((pair) => pair.join())).size).toBe(planned.length);
    }
  });
  it('keeps the missed exercise when the word has no other, and clears after a later success', () => {
    const attempts = [miss(words[4], 0)];
    const only: Config = {
      ...packPracticeConfig(defaultConfig, packId, false),
      unlimited: false,
      count: 1,
      exercises: ['ja-en-type'],
      wordIds: [words[4].id],
    };
    expect(
      generateQuestions([words[4]], only, 1, undefined, { attempts, packWords: words })[0].exercise,
    ).toBe('ja-en-type');
    const missed = (rows: Attempt[]) => {
      const groups = groupAttempts(rows);
      return missedExercises(groups, groups.keys());
    };
    expect(missed(attempts).get(words[4].id)).toBe('ja-en-type');
    const later = attempt(5, {
      vocabularyId: words[4].id,
      sessionId: 'later',
      exercise: 'reading',
      skill: 'reading',
    });
    expect(missed([...attempts, later]).size).toBe(0);
    // Difficult-word practice and corrective retries are not the learner's next pack session.
    const isolated = { ...miss(words[5], 1), sessionId: 'isolated-x' };
    const retry = { ...miss(words[6], 2), phase: 'corrective' as const };
    expect(missed([isolated, retry]).size).toBe(0);
  });
});

it('rotates unlimited review of a finished 60-word pack through every word (7A)', async () => {
  const f = await seed(60);
  await db.packLearning.put(introduced(f.words));
  const weak = f.words.slice(40, 44);
  await db.attempts.bulkPut(
    weak.map((word, i) =>
      attempt(i, {
        id: `miss-${i}`,
        vocabularyId: word.id,
        skill: 'meaning',
        phase: 'initial',
        result: 'incorrect',
      }),
    ),
  );
  const s = await startSession({
    ...packPracticeConfig(f.settings.config, packId, false),
    exercises: packExercises.filter((id) => id !== 'matching'),
    introducedOnly: true,
  });
  for (let i = 0; i < 200; i++) await answer(s.id, i % 9 !== 0);
  const done = await session(s.id);
  expect(done.status).toBe('active');
  const asked = scoredIds(done).slice(0, 200);
  // Weakest first, then the whole pack each round without starving or repeating a word early.
  for (const word of weak) expect(asked.slice(0, 10)).toContain(word.id);
  for (let round = 0; round < 3; round++)
    expect(new Set(asked.slice(round * 60, round * 60 + 60)).size).toBe(60);
  const pairs = done.questions.slice(0, 200).map((q) => `${q.targets[0].id}/${q.exercise}`);
  expect(new Set(pairs).size).toBe(pairs.length);
}, 120000);

it('completes a rotation with matching boards and excludes a word during it', async () => {
  const f = await seed(23);
  await db.packLearning.put(introduced(f.words));
  const s = await startSession({
    ...packPracticeConfig(f.settings.config, packId, false),
    introducedOnly: true,
  });
  await excludeFromPack(f.words[20].id, packId);
  while (new Set(scoredIds(await session(s.id))).size < 22) {
    expect(scoredIds(await session(s.id)).length).toBeLessThan(40);
    await answer(s.id);
  }
  expect(scoredIds(await session(s.id))).not.toContain(f.words[20].id);
}, 60000);

it('ends a readiness session after its question count and continues with one action (8A)', async () => {
  const f = await seed(20);
  const learning = introduced(f.words);
  await db.packLearning.put({
    ...learning,
    preferences: { ...learning.preferences, questionCount: 12 },
  });
  const id = new URLSearchParams((await continuePack(packId)).split('?')[1]).get('session')!;
  expect((await session(id)).planned).toBe(12);
  // Matching support pairs need an answer without counting toward the twelve.
  for (let i = 0; i < 40 && (await session(id)).status === 'active'; i++) await answer(id);
  expect(await session(id)).toMatchObject({ status: 'completed', planned: 12 });
  const next = new URLSearchParams((await continuePack(packId)).split('?')[1]).get('session')!;
  expect(next).not.toBe(id);
  // The next session does not open with the word answered last.
  const last = (await db.attempts.where('sessionId').equals(id).sortBy('timestamp')).at(-1)!;
  expect((await session(next)).questions[0].targets[0].id).not.toBe(last.vocabularyId);
  await finishSession(next);
}, 30000);

it('plans a long session count by drawing on more words', () => {
  const words = guidedFixture(50, false).words;
  const config = preparationConfig(defaultConfig, packId, words, [], [], undefined, 150);
  const questions = generateQuestions(words, config, 3, undefined, { packWords: words });
  expect(questions.reduce((n, q) => n + scoredTargets(q).length, 0)).toBe(150);
});

it('group practice opens with another word than the one introduced last', () => {
  const words = guidedFixture(6, false).words;
  const preferences = guidedPreferencesSchema.parse({});
  const config = guidedConfig(
    preferences,
    packId,
    words.map((w) => w.id),
  );
  const last = words[5].id;
  for (let seed = 0; seed < 40; seed++) {
    const plan = planGuidedQuestions(
      words,
      [],
      [],
      [],
      preferences,
      config,
      seed,
      false,
      undefined,
      undefined,
      last,
    );
    expect(plan[0].targets[0].id).not.toBe(last);
  }
  // Without an alternative the only word still gets its practice.
  expect(
    planGuidedQuestions(
      [words[5]],
      [],
      [],
      [],
      preferences,
      config,
      1,
      false,
      undefined,
      undefined,
      last,
    )[0].targets[0].id,
  ).toBe(last);
});

it('group preparation follows the Learning focus; exam preparation is mixed (10A)', () => {
  const words = guidedFixture(10, false).words;
  const scope = { allowed: words, newest: new Set(words.map((w) => w.id)), examples: [] };
  const share = (focus: Config['objective'], grouped: boolean) => {
    const config = {
      ...preparationConfig(
        defaultConfig,
        packId,
        words,
        [],
        [],
        grouped ? scope : undefined,
        10,
        undefined,
        focus,
      ),
      preparationGroupId: grouped ? 'group' : undefined,
    };
    const all = Array.from({ length: 60 }, (_, seed) =>
      generateQuestions(words, config, seed, undefined, { packWords: words }),
    ).flat();
    return all.filter((q) => q.exercise === 'word-building').length / all.length;
  };
  expect(share('production', true)).toBeGreaterThan(3 * share('balanced', true));
  expect(share('comprehension', true)).toBeLessThan(share('balanced', true) / 3);
  // Exam preparation ignores the focus: identical plans for the same seeds.
  expect(share('production', false)).toBe(share('comprehension', false));
});

describe('edits and exclusions reach a running session at once (33A, 34A)', () => {
  const start = async (exercises: Config['exercises'], count = 6, extra: Partial<Config> = {}) =>
    startSession({
      ...defaultConfig,
      packIds: [packId],
      adaptive: false,
      selection: 'random',
      maxRetries: 0,
      exercises,
      count,
      ...extra,
    });
  const options = { hint: false, durationMs: 1 };

  it('grades the unanswered current question and the queue against an answer edited in Vocabulary', async () => {
    await seed(8);
    const s = await start(['ja-en-type'], 16);
    const q = s.questions[0];
    const word = (await db.words.get(q.targets[0].id))!;
    await saveWord({ ...word, meanings: ['entirely new meaning'] }, word);
    const after = await session(s.id);
    expect(after.questions[0]).toMatchObject({ id: q.id, expected: ['entirely new meaning'] });
    // Every question an edit does not touch is exactly the one that was planned.
    s.questions.forEach((planned, i) => {
      if (planned.targets[0].id !== word.id) expect(after.questions[i]).toEqual(planned);
      else expect(after.questions[i].expected).toEqual(['entirely new meaning']);
    });
    const saved = await submitAnswer(s.id, word.id, 'entirely new meaning', options);
    expect(saved?.result).toBe('correct');
    // An answered question keeps its snapshot after another edit.
    const again = (await db.words.get(word.id))!;
    await saveWord({ ...again, meanings: ['third meaning'] }, again);
    const answered = await session(s.id);
    expect(answered.questions[0].expected).toEqual(['entirely new meaning']);
    expect(answered.feedback?.expected).toEqual(['entirely new meaning']);
  });

  it('keeps option order, tiles and help already used', async () => {
    await seed(12);
    const choice = await start(['ja-en-choice'], 3);
    const q = choice.questions[0];
    const word = (await db.words.get(q.targets[0].id))!;
    await saveWord({ ...word, notes: 'only a note' }, word);
    expect((await session(choice.id)).questions[0].choices).toEqual(q.choices);
    const changed = (await db.words.get(word.id))!;
    await saveWord({ ...changed, meanings: ['renamed'] }, changed);
    expect((await session(choice.id)).questions[0].choices).toEqual(
      q.choices.map((c) => (c.id === word.id ? { ...c, label: 'renamed' } : c)),
    );
    await finishSession(choice.id);

    const building = await start(['word-building'], 3, { readingDisplay: 'hidden' });
    const tiles = building.questions[0].tiles;
    const target = (await db.words.get(building.questions[0].targets[0].id))!;
    await db.sessions.update(building.id, { hintedQuestionIds: [building.questions[0].id] });
    await saveWord({ ...target, meanings: ['a clearer prompt'] }, target);
    const built = await session(building.id);
    expect(built.questions[0]).toMatchObject({
      id: building.questions[0].id,
      prompt: 'a clearer prompt',
      tiles,
    });
    const saved = await submitAnswer(building.id, target.id, target.japanese, options);
    expect(saved).toMatchObject({ result: 'correct', hint: true });
    await finishSession(building.id);

    // Another written form needs other tiles.
    const spelled = await start(['word-building'], 3);
    const other = (await db.words.get(spelled.questions[0].targets[0].id))!;
    await saveWord({ ...other, japanese: '新語彙' }, other);
    const respelled = (await session(spelled.id)).questions[0];
    expect(respelled.expected).toContain('新語彙');
    expect(respelled.tiles).toEqual(expect.arrayContaining(['新', '語', '彙']));
  });

  it('skips an excluded current word without scoring, in Word building and on a revealed card', async () => {
    const f = await seed(6);
    for (const exercise of ['word-building', 'mental'] as const) {
      const s = await start([exercise], 3);
      const [first, second] = s.questions;
      if (exercise === 'mental') await db.sessions.update(s.id, { mentalRevealedIds: [first.id] });
      await excludeFromPack(first.targets[0].id, packId);
      const after = await session(s.id);
      expect(after).toMatchObject({ status: 'active', index: 0, resolved: [], planned: 2 });
      expect(after.questions[0].id).toBe(second.id);
      expect(await db.attempts.where('sessionId').equals(s.id).count()).toBe(0);
      await finishSession(s.id);
      await restoreToPack(first.targets[0].id, packId);
      expect((await db.words.get(first.targets[0].id))!.packIds).toContain(packId);
    }
    expect(f.words).toHaveLength(6);
  });

  it('removes an excluded pair from a started board and keeps the others', async () => {
    await seed(8);
    const s = await start(['matching'], 5);
    const board = s.questions[0];
    const [a, b, c, d, e] = board.targets.map((w) => w.id);
    await submitAnswer(s.id, a, a, options);
    await excludeFromPack(b, packId);
    let now = await session(s.id);
    expect(now.questions[0].targets.map((w) => w.id)).toEqual([a, c, d, e]);
    expect(now.questions[0].choices.map((x) => x.id)).toEqual(
      board.choices.map((x) => x.id).filter((id) => id !== b),
    );
    expect(now.resolved).toEqual([a]);
    await submitAnswer(s.id, c, c, options);
    await submitAnswer(s.id, d, d, options);
    // The last open pair leaves: the board is complete and its Continue shows the results.
    await excludeFromPack(e, packId);
    now = await session(s.id);
    expect(now.feedback?.vocabularyId).toBe(d);
    expect(now.questions[0].targets).toHaveLength(3);
    await advance(s.id, now.feedback!.id);
    expect((await session(s.id)).status).toBe('completed');
    expect(await db.attempts.where('sessionId').equals(s.id).count()).toBe(3);
  });

  it('keeps the labels of pairs an edit does not touch', async () => {
    await seed(8);
    const s = await start(['matching'], 5);
    const board = s.questions[0];
    const word = (await db.words.get(board.targets[1].id))!;
    await saveWord({ ...word, meanings: ['edited pair', 'second'] }, word);
    expect((await session(s.id)).questions[0].choices).toEqual(
      board.choices.map((c) => (c.id === word.id ? { ...c, label: 'edited pair' } : c)),
    );
  });

  it('gives a board left with one word another exercise', async () => {
    await seed(2);
    const s = await start(['matching', 'ja-en-type'], 2, {
      preferredExercises: { 'guided-word-0000': 'matching', 'guided-word-0001': 'matching' },
    });
    expect(s.questions[0].exercise).toBe('matching');
    await excludeFromPack('guided-word-0001', packId);
    const after = await session(s.id);
    expect(after.status).toBe('active');
    expect(after.questions[0]).toMatchObject({ exercise: 'ja-en-type' });
    expect(after.questions[0].targets[0].id).toBe('guided-word-0000');
  });

  it('shows results when the last question leaves, and archives like an exclusion', async () => {
    await seed(4);
    const s = await start(['ja-en-type'], 2);
    await answer(s.id);
    await archiveWords([s.questions[1].targets[0].id]);
    expect(await session(s.id)).toMatchObject({ status: 'completed', planned: 1 });
    // Nothing answered: there is nothing to show results for.
    const empty = await start(['ja-en-type'], 1);
    await excludeFromPack(empty.questions[0].targets[0].id, packId);
    expect((await session(empty.id)).status).toBe('abandoned');
  });

  it('continues an unlimited review with its next batch when its last question leaves', async () => {
    const f = await seed(14);
    await db.packLearning.put(introduced(f.words));
    const s = await startSession({
      ...packPracticeConfig(f.settings.config, packId, false),
      exercises: ['ja-en-type'],
      introducedOnly: true,
    });
    for (let i = 0; i < 9; i++) await answer(s.id);
    await excludeFromPack(s.questions[9].targets[0].id, packId);
    const after = await session(s.id);
    expect(after.status).toBe('active');
    expect(after.index).toBe(9);
    expect(after.questions.slice(9)).toHaveLength(4);
  });

  it('keeps an assisted answer assisted after an edit', async () => {
    await seed(6);
    const s = await start(['ja-en-choice'], 2, { readingDisplay: 'hidden' });
    const q = s.questions[0];
    await revealReading(s.id, q.id, q.targets[0].id);
    const keys = (await session(s.id)).readingRevealedKeys;
    const word = (await db.words.get(q.targets[0].id))!;
    await saveWord({ ...word, meanings: ['another meaning'] }, word);
    const after = await session(s.id);
    expect(after.readingRevealedKeys).toEqual(keys);
    expect(after.questions[0].id).toBe(q.id);
  });
});
