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
  preparationConfig,
} from '../progression/policy';
import { packExamHistory } from '../progression/examHistory';
import { attempt } from '../test-fixtures';
import {
  advance,
  generateQuestions,
  practiceExamMistakes,
  startSession,
  submitAnswer,
} from './engine';

const packId = 'exam-release-pack';
const words = Array.from({ length: 48 }, (_, index): Word => ({
  ...starterWords()[0],
  id: `word-${index}`,
  japanese: String.fromCodePoint(0x4e00 + index),
  reading: 'よみ',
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
    [1, 6],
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
});

describe('official exam planning', () => {
  it('allocates the 48-word mix and spreads contextual eligibility across the full exam', () => {
    const a = newExam(words, 5, examples.slice(0, 7));
    const b = newExam(words, 127, examples.slice(0, 7));
    for (const questions of [a, b]) {
      expect(mix(questions)).toEqual({
        'ja-en-type': 24,
        'word-building': 10,
        reading: 7,
        'context-meaning': 5,
        'sentence-completion': 2,
      });
      expect(
        scored(questions)
          .map(([id]) => id)
          .sort(),
      ).toEqual(words.map(({ id }) => id).sort());
      expect(questions.every((q, i) => !i || q.exercise !== questions[i - 1].exercise)).toBe(true);
      expect(
        questions
          .filter((q) => q.contextualVariant || q.exercise === 'context-meaning')
          .every((q) => examples.slice(0, 7).some((example) => example.id === q.example?.id)),
      ).toBe(true);
    }
    expect(scored(a)).not.toEqual(scored(b));
  });

  it('handles integer rounding and redistributes missing contextual, reading and ambiguous construction slots', () => {
    expect(mix(newExam(words, 9, []))).toEqual({
      'ja-en-type': 29,
      'word-building': 11,
      reading: 8,
    });
    expect(mix(newExam(words.slice(0, 3), 9))).toEqual({ 'ja-en-type': 2, 'word-building': 1 });
    const kana = words.slice(0, 20).map((word, index) => ({
      ...word,
      japanese: `かな${index}`,
      meanings: index < 8 ? ['shared meaning'] : word.meanings,
    }));
    const plan = newExam(kana, 9, []);
    expect(Object.keys(mix(plan)).sort()).toEqual(['ja-en-type', 'word-building']);
    expect(plan).toHaveLength(kana.length);
    expect(
      plan
        .filter((q) => q.exercise === 'word-building')
        .every((q) => !q.equivalents?.length && q.targets[0].meanings[0] !== 'shared meaning'),
    ).toBe(true);
    const allAmbiguous = newExam(kana.slice(0, 8), 11, []);
    expect(mix(allAmbiguous)).toEqual({ 'ja-en-type': 8 });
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
    expect(examResult(done, evidence)).toMatchObject({
      correct: 1,
      incorrect: 0,
      unanswered: 1,
      complete: false,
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
      officialExam: { packId, contents: packContents(words), configuration: 'word-building-v1' },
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
      officialExam: { packId, contents: packContents(words) },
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
