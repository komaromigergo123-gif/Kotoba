import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../db/database';
import {
  defaultConfig,
  defaultSettings,
  type Example,
  type Question,
  type Session,
  type Word,
} from '../domain/models';
import { starterWords } from '../domain/starter';
import { packExercises } from '../progression/skills';
import {
  currentOfficialExam,
  examResult,
  finalExamConfig,
  packContents,
  packExamUnlocked,
  packPreparation,
  preparationConfig,
} from '../progression/policy';
import { packExamHistory } from '../progression/examHistory';
import { attempt, withoutGeneration } from '../test-fixtures';
import { generationOf } from '../study/generation';
import { registry, seeded } from './exercises';
import { balanceExamCategories, examSections } from './officialExam';
import { quickPractice } from './quickPractice';
import { checkedSnapshot, content } from '../sync/snapshot';
import { createBackup } from '../backup/snapshot';
import { restoreBackup } from '../backup/restore';
import { packLearningSchema } from '../guided/models';
import { packProgression } from '../guided/progression';
import { startOfficialExam } from '../guided/continuePack';
import {
  advance,
  finishSession,
  generateQuestions,
  practiceExamMistakes,
  startSession,
  submitAnswer,
} from './engine';

const packId = 'exam-release-pack';
const words = Array.from({ length: 76 }, (_, index): Word => ({
  ...starterWords()[0],
  id: `word-${index}`,
  japanese: String.fromCodePoint(0x4e00 + index),
  reading: `よみ${index}`,
  meanings: [`meaning ${index}`],
  packIds: [packId],
  familiarity: 'familiar',
}));
const examples = words.map((word): Example => ({
  id: `example-${word.id}`,
  japanese: `${word.japanese}です。`,
  translation: `This is ${word.meanings[0]}.`,
  vocabularyIds: [word.id],
  targetVocabularyId: word.id,
  targetSurface: word.japanese,
  contextMeanings: word.meanings,
  segments: [
    { text: word.japanese, blank: true, acceptedAnswers: [word.japanese] },
    { text: 'です。', blank: false, acceptedAnswers: [] },
  ],
}));
// Official exams saved before F03 fingerprinted word fields only.
const legacyContents = (members: typeof words) =>
  JSON.stringify(JSON.parse(packContents(members, [])).slice(0, -1));
const scored = (questions: Question[]) =>
  questions.flatMap((question) =>
    question.targets
      .filter((word) => !question.matchingSupportIds?.includes(word.id))
      .map((word) => [word.id, question.exercise] as const),
  );
const mix = (questions: Question[]) =>
  Object.fromEntries(
    [...new Set(questions.map((q) => q.exercise))].map((id) => [
      id,
      questions.filter((q) => q.exercise === id).length,
    ]),
  );
const extra = (count: number) =>
  Array.from({ length: Math.max(0, count) }, (_, index): Word => ({
    ...words[0],
    id: `extra-${index}`,
    japanese: String.fromCodePoint(0x4f00 + index),
    reading: `ほか${index}`,
    meanings: [`extra ${index}`],
  }));
const newExam = (members: Word[], seed: number, authored: Example[] = examples) =>
  generateQuestions(members, finalExamConfig(defaultConfig, packId, members), seed, undefined, {
    officialExam: true,
    examples: authored,
    answerWords: members,
  });

describe('preparation makes a second pass only over unfinished requirements', () => {
  it.each([
    [20, 10],
    [5, 10],
    [2, 10],
    [1, 5],
  ])('turns %i unfinished words into %i scored targets', (size, total) => {
    const members = words.slice(0, size);
    const config = preparationConfig(defaultConfig, packId, members, [], examples);
    const questions = generateQuestions(members, config, 73, undefined, { examples });
    const targets = scored(questions);
    expect(targets).toHaveLength(total);
    expect(new Set(targets.map((target) => JSON.stringify(target))).size).toBe(total);
    expect(
      new Set(questions.flatMap((q) => q.targets.map((word) => word.id))).size,
    ).toBeLessThanOrEqual(10);
    expect(new Set(targets.map(([id]) => id)).size).toBe(Math.min(size, 10));
  });

  it('uses a five-pair board with four unscored partners when only matching remains', () => {
    const members = words.slice(0, 5);
    const evidence = members.flatMap((word, i) =>
      packExercises
        .filter((id) => i !== 0 || id !== 'matching')
        .map((id, j) =>
          attempt(i * 20 + j, {
            vocabularyId: word.id,
            exercise: id,
            phase: 'initial',
            result: id === 'mental' ? 'self-assessed' : 'correct',
            assessment: id === 'mental' ? 'knew' : undefined,
            readingAssisted: false,
          }),
        ),
    );
    const config = preparationConfig(defaultConfig, packId, members, evidence, examples);
    const questions = generateQuestions(
      members,
      { ...config, introducedOnly: true },
      12,
      undefined,
      {
        attempts: evidence,
        examples,
        packWords: members,
      },
    );
    expect(scored(questions)).toEqual([[members[0].id, 'matching']]);
    expect(questions[0].targets).toHaveLength(5);
    expect(questions[0].matchingSupportIds).toHaveLength(4);
  });

  it('adapts per word across seeded preparation sessions and eventually offers any unfinished exercise', () => {
    const members = words.slice(0, 10);
    const authored = examples.slice(0, 10).map((example) => ({ ...example, distractors: ['犬'] }));
    const recognition = ['matching', 'ja-en-choice', 'en-ja-choice'] as const;
    const recall = ['mental', 'ja-en-type', 'reading', 'word-building'] as const;
    const draw = (
      familiarity: Word['familiarity'],
      attempts = [] as ReturnType<typeof attempt>[],
    ) => {
      const pool = members.map((word) => ({ ...word, familiarity }));
      const config = preparationConfig(defaultConfig, packId, pool, attempts, authored);
      return Array.from({ length: 32 }, (_, seed) =>
        scored(generateQuestions(pool, config, seed, undefined, { attempts, examples: authored })),
      );
    };
    const count = (targets: ReturnType<typeof scored>, ids: readonly Question['exercise'][]) =>
      targets.filter(([, id]) => ids.includes(id)).length;
    const early = draw('unfamiliar');
    const middle = draw('partial').flat();
    const late = draw('familiar').flat();
    expect(count(early.flat(), recognition)).toBeGreaterThan(early.flat().length / 2);
    expect(count(middle, recall)).toBeGreaterThan(count(early.flat(), recall));
    expect(count(late, recall)).toBeGreaterThan(count(middle, recall));
    expect(count(early.flat(), ['sentence-choice'])).toBeGreaterThan(
      count(early.flat(), ['sentence-completion']),
    );
    expect(count(late, ['sentence-completion'])).toBeGreaterThan(count(late, ['sentence-choice']));
    expect(
      early.filter((session) => new Set(session.map(([, id]) => id)).size >= 3).length,
    ).toBeGreaterThan(24);

    const successes = members.flatMap((word, i) =>
      recognition.map((exercise, j) =>
        attempt(i * 3 + j, { vocabularyId: word.id, exercise, skill: 'recognition' }),
      ),
    );
    const next = draw('unfamiliar', successes).flat();
    expect(count(next, recognition)).toBe(0);
    expect(new Set(next.map(([, id]) => id))).toEqual(
      new Set([...recall, 'sentence-choice', 'sentence-completion']),
    );
    const failures = members.map((word, i) =>
      attempt(i, {
        vocabularyId: word.id,
        exercise: 'ja-en-choice',
        skill: 'recognition',
        result: 'incorrect',
      }),
    );
    const offered = (attempts: ReturnType<typeof attempt>[]) =>
      new Set(
        draw('unfamiliar', attempts)
          .flat()
          .map(([, id]) => id),
      );
    // The next session prefers another exercise for a missed word (6A); one without a miss
    // offers every unfinished exercise again.
    expect(offered(failures)).toEqual(
      new Set(packExercises.filter((exercise) => exercise !== 'ja-en-choice')),
    );
    const answered = members.map((word, i) =>
      attempt(100 + i, {
        vocabularyId: word.id,
        sessionId: 'later',
        exercise: 'ja-en-type',
        skill: 'meaning',
      }),
    );
    expect(offered([...failures, ...answered])).toEqual(
      new Set(packExercises.filter((exercise) => exercise !== 'ja-en-type')),
    );
  });
});

describe('official exam planning', () => {
  // D15: one scored question per word, balanced 25/25/25/25 and ordered as four sections.
  const order = ['ja-en-type', 'word-building', 'reading', 'sentence-completion'];
  const sectioned = (questions: Question[]) =>
    examSections(questions).map(({ exercise }) => exercise);
  it('splits 76 eligible words 19 per category in four consecutive shuffled sections', () => {
    const a = newExam(words, 5);
    const b = newExam(words, 127);
    for (const questions of [a, b]) {
      expect(mix(questions)).toEqual({
        'ja-en-type': 19,
        'word-building': 19,
        reading: 19,
        'sentence-completion': 19,
      });
      expect(sectioned(questions)).toEqual(order);
      expect(
        scored(questions)
          .map(([id]) => id)
          .sort(),
      ).toEqual(words.map(({ id }) => id).sort());
    }
    expect(scored(a)).not.toEqual(scored(b));
    // The same seed reproduces the same plan, so the entrance preview is the exam that starts.
    expect(scored(newExam(words, 5))).toEqual(scored(a));
  });

  it.each([
    [77, [20, 19, 19, 19]],
    [78, [20, 20, 19, 19]],
    [5, [2, 1, 1, 1]],
    [3, [1, 1, 1, 0]],
  ])('keeps %i words within one question of an even split', (size, expected) => {
    const counts = Object.values(
      mix(newExam(words.slice(0, Math.min(size, 76)).concat(extra(size - 76)), 9)),
    ).sort((x, y) => y - x);
    expect(counts.concat(Array(4 - counts.length).fill(0))).toEqual(expected);
  });

  it('gives restricted categories all their eligible words and balances the rest', () => {
    // Only 11 words have authored sentences, so 65 words share the other three categories.
    const plan = newExam(words, 31, examples.slice(0, 11));
    expect(mix(plan)['sentence-completion']).toBe(11);
    expect(['ja-en-type', 'word-building', 'reading'].map((id) => mix(plan)[id]).sort()).toEqual([
      21, 22, 22,
    ]);
    expect(sectioned(plan)).toEqual(order);
    expect(
      plan
        .filter((q) => q.exercise === 'sentence-completion')
        .every((q) => examples.slice(0, 11).some((example) => example.id === q.example?.id)),
    ).toBe(true);
    expect(mix(newExam(words.slice(0, 48), 9, []))).toEqual({
      'ja-en-type': 16,
      'word-building': 16,
      reading: 16,
    });
  });

  it('redistributes kana-only and ambiguous construction words without greedy loss', () => {
    const kana = words.slice(0, 20).map((word, index) => ({
      ...word,
      japanese: `かな${index}`,
      meanings: index < 8 ? ['shared meaning'] : word.meanings,
    }));
    const plan = newExam(kana, 9, []);
    expect(mix(plan)).toEqual({ 'ja-en-type': 10, 'word-building': 10 });
    expect(plan).toHaveLength(kana.length);
    expect(
      plan
        .filter((q) => q.exercise === 'word-building')
        .every((q) => !q.equivalents?.length && q.targets[0].meanings[0] !== 'shared meaning'),
    ).toBe(true);
    expect(mix(newExam(kana.slice(0, 8), 11, []))).toEqual({ 'ja-en-type': 8 });
  });

  it('reaches the optimal balance where a greedy assignment would stall', () => {
    const all = new Set(order) as ReadonlySet<(typeof order)[number]>;
    const only = (...ids: string[]) => new Set(ids) as typeof all;
    // Twelve words can only be read; balance must move flexible words out of reading.
    const pool = words.slice(0, 24);
    const eligible = (word: Word) =>
      Number(word.id.split('-')[1]) < 12 ? only('reading', 'ja-en-type') : all;
    for (let seed = 0; seed < 20; seed++) {
      const result = balanceExamCategories(pool, eligible as never, seeded(seed));
      expect([...result.values()].map((group) => group.length)).toEqual([6, 6, 6, 6]);
    }
  });
});

describe('persisted exam answers and targeted practice', () => {
  beforeEach(async () => {
    await db.delete();
    await db.open();
    await db.settings.put(defaultSettings);
    await db.words.bulkAdd(words);
    await db.examples.bulkAdd(examples);
  });

  it('commits typed answers and skips once and finalizes without feedback', async () => {
    const session = await startSession({
      ...defaultConfig,
      mode: 'assessment',
      assessmentKind: 'objective',
      feedbackMode: 'deferred',
      count: 2,
      exercises: ['ja-en-type'],
    });
    const [first, final] = session.questions;
    const submit = () =>
      submitAnswer(session.id, first.targets[0].id, first.expected[0], {
        questionId: first.id,
        revision: 0,
        hint: false,
        durationMs: 1,
      });
    const saved = await Promise.all([submit(), submit()]);
    expect(saved.filter(Boolean)).toHaveLength(1);
    expect(await db.sessions.get(session.id)).toMatchObject({ index: 1 });
    expect((await db.sessions.get(session.id))?.feedback).toBeUndefined();
    await submitAnswer(session.id, final.targets[0].id, '', {
      questionId: final.id,
      revision: 1,
      hint: false,
      durationMs: 1,
      result: 'skipped',
    });
    const done = (await db.sessions.get(session.id))!;
    const evidence = await db.attempts.toArray();
    expect(done.status).toBe('completed');
    expect(done.feedback).toBeUndefined();
    expect(evidence).toHaveLength(2);
    // F01: an explicit skip is a submitted, incorrect answer reported separately.
    expect(examResult(done, evidence)).toMatchObject({
      correct: 1,
      incorrect: 0,
      skipped: 1,
      unanswered: 0,
      complete: true,
      score: 50,
      grade: 'F',
    });
  });

  it('rolls back a failed save and recovers a legacy confirmation without a second attempt', async () => {
    const session = await startSession({
      ...defaultConfig,
      mode: 'exam',
      feedbackMode: 'deferred',
      unlimited: false,
      count: 2,
      exercises: ['ja-en-type'],
    });
    const [first] = session.questions;
    const put = vi.spyOn(db.sessions, 'put').mockRejectedValueOnce(new Error('save failed'));
    try {
      await expect(
        submitAnswer(session.id, first.targets[0].id, first.expected[0], {
          hint: false,
          durationMs: 1,
          questionId: first.id,
        }),
      ).rejects.toThrow('save failed');
    } finally {
      put.mockRestore();
    }
    expect(await db.attempts.count()).toBe(0);
    expect(await db.sessions.get(session.id)).toMatchObject({ index: 0 });
    expect((await db.sessions.get(session.id))?.feedback).toBeUndefined();
    const feedback = attempt(1, {
      sessionId: session.id,
      questionId: first.id,
      vocabularyId: first.targets[0].id,
    });
    await db.attempts.add(feedback);
    await db.sessions.update(session.id, { feedback, resolved: [feedback.vocabularyId] });
    await Promise.all([advance(session.id, feedback.id), advance(session.id, feedback.id)]);
    expect(await db.attempts.count()).toBe(1);
    expect(await db.sessions.get(session.id)).toMatchObject({
      index: 1,
      questions: session.questions,
    });
    expect((await db.sessions.get(session.id))?.feedback).toBeUndefined();
  });

  it('round-trips v0.12.4 snapshots and finishes interrupted preparation and protected exams', async () => {
    await db.packs.put({ id: packId, name: 'Historical pack', description: '', starter: false });
    const oldConfig = {
      ...finalExamConfig(defaultConfig, packId, words),
      exercises: [
        'ja-en-type',
        'word-building',
        'reading',
        'context-meaning',
        'sentence-completion',
      ] as const,
    };
    const config = { ...oldConfig, exercises: [...oldConfig.exercises] };
    const question = (index: number, id: Question['exercise']) => ({
      ...registry[id].generate(words[index], words, seeded(index), config, 1, [examples[index]]),
      phase: 'initial' as const,
    });
    const oldTypes = [38, 15, 11, 8, 4].flatMap((count, i) =>
      Array<Question['exercise']>(count).fill(config.exercises[i]),
    );
    const questions = oldTypes.map((id, i) => question(i, id));
    const contextIndex = oldTypes.indexOf('context-meaning');
    const start: Session = {
      id: 'previous-official',
      officialExam: { packId, contents: legacyContents(words) },
      config,
      seed: 1,
      startedAt: words[0].createdAt,
      status: 'abandoned',
      questions,
      index: contextIndex,
      resolved: [],
      hintedQuestionIds: [],
      planned: questions.length,
    };
    const oldAnswer = (session: Session, q: Question, i: number) =>
      attempt(i, {
        id: `${session.id}-answer-${i}`,
        sessionId: session.id,
        questionId: q.id,
        vocabularyId: q.targets[0].id,
        exercise: q.exercise,
        skill: q.skill,
        variant: q.exercise,
        prompt: q.prompt,
        expected: q.expected,
        answer: q.expected[0],
        progressionPolicy: 'skills-v1',
        phase: 'initial',
      });
    const learned: Session = { ...start, id: 'passed-official', status: 'completed', index: 75 };
    const custom: Session = {
      ...start,
      id: 'previous-custom',
      officialExam: undefined,
      config: { ...config, packActivity: undefined, count: 1, exercises: ['context-meaning'] },
      questions: [question(0, 'context-meaning')],
      index: 0,
      planned: 1,
    };
    const interrupted: Session = {
      ...custom,
      id: 'previous-preparation',
      config: {
        ...config,
        mode: 'practice',
        preparation: true,
        packActivity: 'preparation',
        feedbackMode: 'immediate',
      },
      status: 'active',
      questions: [
        question(0, 'context-meaning'),
        question(1, 'context-meaning'),
        question(0, 'word-building'),
      ],
      planned: 3,
    };
    const contextAnswer = oldAnswer(interrupted, interrupted.questions[0], 0);
    interrupted.feedback = contextAnswer;
    interrupted.resolved = [words[0].id];
    const passed = questions.map((q, i) => oldAnswer(learned, q, i));
    await db.sessions.bulkAdd([start, learned, custom, interrupted]);
    await db.attempts.bulkAdd([
      ...questions.slice(0, contextIndex).map((q, i) => oldAnswer(start, q, i)),
      ...passed,
      contextAnswer,
    ]);
    await db.settings.update('user', {
      config: { ...defaultConfig, adaptive: false, exercises: ['context-meaning'] },
    });
    const learning = packLearningSchema.parse({
      version: 1,
      packId,
      preferences: {},
      groups: [
        {
          id: 'first-group',
          wordIds: [words[0].id],
          introduced: { [words[0].id]: { source: 'discovered' } },
          phase: 'complete',
          sessionIds: [],
          nextGroupUnlocked: true,
        },
      ],
    });
    await db.packLearning.add(learning);
    await db.studyTime.add({
      id: '2a204396-5902-47c6-9add-330a75356c5a',
      day: '2026-01-01',
      exercise: 'context-meaning',
      packId,
      sessionId: learned.id,
      durationMs: 180_000,
    });
    const backup = await createBackup();
    expect(backup.version).toBe(16);
    expect(content(checkedSnapshot(backup))).toBe(content(backup));
    await restoreBackup(JSON.parse(JSON.stringify(backup)));
    // Restore keeps every record and assigns a fresh study-time generation (A37).
    const restored = await createBackup();
    expect(generationOf(restored)).not.toBe(generationOf(backup));
    expect(content(withoutGeneration(restored))).toBe(content(withoutGeneration(backup)));
    expect(quickPractice((await db.settings.get('user'))!.config).exercises).toEqual([
      'ja-en-type',
    ]);
    expect(currentOfficialExam((await db.sessions.get(learned.id))!)).toBe(false);
    expect(
      packExamHistory(packId, words, examples, [learned], new Map([[learned.id, passed]])).learned,
    ).toBe(true);
    expect(packExamUnlocked(packId, words, [], [start], true, 0)).toBe(true);
    expect(packPreparation(words, [contextAnswer], examples).entries[0].percent).toBe(0);

    await advance(interrupted.id);
    const resumedPreparation = (await db.sessions.get(interrupted.id))!;
    expect(resumedPreparation.questions).toEqual([
      interrupted.questions[0],
      interrupted.questions[2],
    ]);
    expect(await db.attempts.get(contextAnswer.id)).toEqual(contextAnswer);
    await finishSession(interrupted.id);
    const stage = packProgression(
      packId,
      words,
      await db.packLearning.get(packId),
      [],
      [],
      examples,
    );
    expect(stage.groupProgress?.percent).toBe(0);
    expect(stage.nextGroupUnlock?.ready).toBe(true);

    for (const exam of [start, custom]) {
      await db.sessions.update(exam.id, { status: 'active' });
      const current = exam.questions[exam.index];
      const answer = await submitAnswer(exam.id, current.targets[0].id, current.expected[0], {
        hint: false,
        durationMs: 1,
      });
      expect(answer).toMatchObject({ exercise: 'context-meaning', result: 'correct' });
      const resumed = (await db.sessions.get(exam.id))!;
      expect(resumed.questions).toEqual(exam.questions);
      expect(resumed.config).toEqual(exam.config);
      expect(resumed.feedback).toBeUndefined();
      await finishSession(exam.id);
    }
  });

  it.each(['ja-en-choice', 'matching'] as const)(
    'uses scoped partners for a single missed %s target',
    async (exercise) => {
      const config = {
        ...defaultConfig,
        mode: 'exam' as const,
        feedbackMode: 'deferred' as const,
        packIds: [packId],
        exercises: [exercise],
        unlimited: false,
        count: 2,
      };
      const questions = generateQuestions(words, config, 14);
      const question = questions[0];
      const exam: Session = {
        id: 'custom-exam',
        config,
        seed: 14,
        questions,
        index: 0,
        status: 'completed',
        startedAt: words[0].createdAt,
        hintedQuestionIds: [],
        resolved: [],
        planned: 2,
      };
      await db.sessions.add(exam);
      await db.attempts.add(
        attempt(1, {
          sessionId: exam.id,
          questionId: question.id,
          vocabularyId: question.targets[0].id,
          exercise,
          result: 'incorrect',
          phase: 'initial',
        }),
      );
      const practice = await practiceExamMistakes(exam.id, 0);
      expect(scored(practice.questions)).toEqual([[question.targets[0].id, exercise]]);
      expect(practice.questions[0].choices.length).toBeGreaterThan(1);
      expect(practice.questions[0].targets.every((word) => word.packIds.includes(packId))).toBe(
        true,
      );
    },
  );

  it('F03: a sentence edit outdates the earlier result but keeps earned access below full preparation', async () => {
    const introduce = (members: Word[]) =>
      db.packLearning.put(
        packLearningSchema.parse({
          version: 1,
          packId,
          preferences: {},
          groups: Array.from({ length: Math.ceil(members.length / 15) }, (_, i) => {
            const group = members.slice(i * 15, i * 15 + 15);
            return {
              id: `group-${i}`,
              wordIds: group.map((word) => word.id),
              introduced: Object.fromEntries(
                group.map((word) => [word.id, { source: 'discovered' }]),
              ),
              phase: 'complete',
              sessionIds: [],
              nextGroupUnlocked: true,
            };
          }),
        }),
      );
    await introduce(words);
    const questions = newExam(words, 31);
    const earlier: Session = {
      id: 'earned-exam',
      seed: 1,
      status: 'completed',
      index: questions.length,
      resolved: [],
      config: finalExamConfig(defaultConfig, packId, words),
      officialExam: { packId, contents: packContents(words, examples) },
      startedAt: words[0].createdAt,
      endedAt: words[0].createdAt,
      hintedQuestionIds: [],
      questions,
      planned: questions.length,
    };
    const passed = questions.flatMap((q) =>
      q.targets.map((word, i) =>
        attempt(i, {
          sessionId: earlier.id,
          questionId: q.id,
          vocabularyId: word.id,
          exercise: q.exercise,
          phase: 'initial',
        }),
      ),
    );
    await db.sessions.add(earlier);
    // No preparation evidence: access exists only because the exam was earned earlier.
    expect(packPreparation(words, [], examples).ready).toBeLessThan(words.length);
    await db.examples.update(examples[0].id, { translation: 'An edited translation.' });
    const edited = await db.examples.toArray();
    const history = packExamHistory(
      packId,
      words,
      edited,
      [earlier],
      new Map([[earlier.id, passed]]),
    );
    expect(history.history[0].currentContents).toBe(false);
    expect(history.learned).toBe(false);
    const learning = await db.packLearning.get(packId);
    expect(packProgression(packId, words, learning, [earlier], [], edited).unlocked).toBe(true);
    const retake = await startOfficialExam(
      defaultConfig,
      packId,
      words,
      packContents(words, edited),
    );
    expect(retake.officialExam?.contents).toBe(packContents(words, edited));
    expect((await db.sessions.get(earlier.id))!).toEqual(earlier);
    await db.sessions.delete(retake.id);

    // A newly added, unprepared word is not made eligible by the earlier exam.
    const added: Word = { ...words[0], id: 'added-word', japanese: '新', reading: 'しん' };
    await db.words.add(added);
    await introduce([...words, added]);
    const members = [...words, added];
    expect(
      packProgression(packId, members, await db.packLearning.get(packId), [earlier], [], edited)
        .unlocked,
    ).toBe(false);
    await expect(
      startOfficialExam(defaultConfig, packId, members, packContents(members, edited)),
    ).rejects.toThrow('fully prepare');
  });
  it('practices only incorrect and skipped requirements with current content and leaves exam history intact', async () => {
    const questions = newExam(words.slice(0, 12), 21);
    const legacy: Session = {
      id: 'legacy-pack-exam',
      seed: 1,
      status: 'completed',
      index: 2,
      resolved: [],
      config: {
        ...finalExamConfig(defaultConfig, packId, words),
        exercises: ['ja-en-type', 'word-building'],
      },
      officialExam: {
        packId,
        contents: packContents(words, examples),
        configuration: 'word-building-v1',
      },
      startedAt: words[0].createdAt,
      endedAt: words[0].createdAt,
      hintedQuestionIds: [],
      questions,
      planned: questions.length,
    };
    const recent: Session = {
      ...legacy,
      id: 'new-pack-exam',
      config: finalExamConfig(defaultConfig, packId, words),
      officialExam: { packId, contents: packContents(words, examples) },
      exam: {
        policy: 'sections-v1',
        sections: examSections(questions),
        responses: {},
        entered: [0, 1, 2],
      },
    };
    const [wrong, skipped] = [
      questions.find((q) => q.exercise === 'ja-en-type')!,
      questions.find((q) => q.exercise === 'reading')!,
    ];
    const recorded = [wrong, skipped].map((q, i) =>
      attempt(i + 1, {
        sessionId: recent.id,
        questionId: q.id,
        vocabularyId: q.targets[0].id,
        exercise: q.exercise,
        result: i ? 'skipped' : 'incorrect',
        phase: 'initial',
      }),
    );
    await db.sessions.bulkAdd([legacy, recent]);
    await db.attempts.bulkAdd(recorded);
    await db.words.update(wrong.targets[0].id, { meanings: ['new authored meaning'] });
    const history = packExamHistory(
      packId,
      words,
      examples,
      [legacy, recent],
      new Map([[recent.id, recorded]]),
    );
    expect(history.history.map((entry) => entry.currentFormat)).toEqual([false, true]);
    expect(currentOfficialExam(recent)).toBe(true);
    const practice = await practiceExamMistakes(recent.id, 0);
    expect(practice.config).toMatchObject({
      mode: 'practice',
      packActivity: 'practice',
      packIds: [packId],
    });
    expect(scored(practice.questions).sort()).toEqual(scored([wrong, skipped]).sort());
    expect(practice.questions.find((q) => q.exercise === 'ja-en-type')?.expected).toEqual([
      'new authored meaning',
    ]);
    expect(await db.sessions.get(recent.id)).toEqual(recent);
    expect(await db.attempts.where('sessionId').equals(recent.id).toArray()).toHaveLength(2);
    expect(await db.settings.get('user')).toEqual(defaultSettings);
  });
});
