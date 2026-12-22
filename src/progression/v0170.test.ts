import { describe, expect, it } from 'vitest';
import { attempt } from '../test-fixtures';
import { guidedFixture } from '../guided/fixture';
import { guidedPreferencesSchema, type PackLearning } from '../guided/models';
import { packProgression } from '../guided/progression';
import { registry, seeded } from '../practice/exercises';
import { defaultConfig, type Attempt, type ExerciseId, type Session } from '../domain/models';
import { finalExamConfig, packContents, packPreparation } from './policy';
import { packExercises, preparationWeights, skillProgress } from './skills';

// v0.17.0 progress and exam decisions 15–23: synthetic data only.
const packId = 'guided-pack';
const f = guidedFixture(12, false);
const answerFor = (
  wordId: string,
  exercise: ExerciseId,
  i: number,
  overrides: Partial<Attempt> = {},
) =>
  attempt(i, {
    id: `${wordId}-${exercise}-${i}`,
    sessionId: `session-${i}`,
    vocabularyId: wordId,
    exercise,
    skill: registry[exercise].skill,
    phase: 'initial',
    ...(exercise === 'mental'
      ? { result: 'self-assessed', assessment: 'knew', readingAssisted: false }
      : {}),
    ...overrides,
  });
const journey = (size = 10): PackLearning => ({
  version: 1,
  packId,
  preferences: guidedPreferencesSchema.parse({}),
  completedCollection: false,
  packDeleted: false,
  deletedVocabularyIds: [],
  groups: [
    {
      id: 'g1',
      wordIds: f.words.slice(0, size).map((w) => w.id),
      introduced: Object.fromEntries(
        f.words.slice(0, size).map((w) => [w.id, { source: 'discovered' as const }]),
      ),
      phase: 'complete',
      sessionIds: [],
      checkSkipped: false,
      finishedEarly: false,
    },
  ],
});
const stage = (attempts: Attempt[], size = 10, sessions: Session[] = [], credits?: Set<string>) =>
  packProgression(packId, f.words, journey(size), sessions, attempts, [], undefined, credits);
const prepared = f.words.flatMap((word, w) =>
  packExercises.map((exercise, i) => answerFor(word.id, exercise, w * 20 + i)),
);

describe('intentionally unchanged credit (17A, 18B, 19B, 20B)', () => {
  it('a positive Flashcard rating keeps its weight, and self-ratings alone unlock the next group', () => {
    expect(preparationWeights.mental).toBe(20);
    const introduced = f.words.slice(0, 10);
    const credits = new Set(introduced.map((w) => w.id));
    // Already familiar grants the easy exercises that apply; without a Flashcard it is not enough.
    const before = stage([], 10, [], credits);
    expect(before.nextGroupUnlock?.ready).toBe(false);
    const after = stage(
      introduced.map((word, i) => answerFor(word.id, 'mental', i)),
      10,
      [],
      credits,
    );
    expect(after.groupProgress!.percent).toBeGreaterThanOrEqual(40);
    expect(after.nextGroupUnlock?.ready).toBe(true);
    expect(after.recent.count).toBe(0);
  });
  it('the final pair of a board is full evidence', () => {
    const pair = answerFor('w', 'matching', 1);
    expect([...skillProgress([pair])]).toEqual(['matching']);
    // Only unscored support pairs are left out.
    expect(skillProgress([{ ...pair, preparationSupport: true }]).size).toBe(0);
  });
});

it('shows 30% as 30% below the 40% unlock (21A)', () => {
  // Three of ten words fully prepared: the group stands at 30%.
  const attempts = prepared.filter((a) =>
    f.words.slice(0, 3).some((word) => word.id === a.vocabularyId),
  );
  const { nextGroupUnlock, groupProgress } = stage(attempts);
  expect(groupProgress!.percent).toBeCloseTo(30, 6);
  expect(nextGroupUnlock).toMatchObject({ percent: 30, ready: false });
});

it('keeps earned preparation through 40 later errors while recent accuracy falls (15A)', () => {
  const errors = Array.from({ length: 40 }, (_, i) =>
    answerFor(f.words[i % 12].id, 'ja-en-type', 1000 + i, { result: 'incorrect' }),
  );
  const before = stage(prepared, 12);
  const after = stage([...prepared, ...errors], 12);
  expect(before.preparation.percent).toBe(100);
  expect(after.preparation.percent).toBe(100);
  expect(after.unlocked).toBe(true);
  expect(after.next).toBe('exam');
  expect(before.recent.accuracy).toBe(1);
  expect(after.recent).toEqual({ count: 30, accuracy: 0 });
});

it('a failed retake never replaces the pass, and difficult words never block the exam (16A, 23A)', () => {
  const exam = (id: string, minute: number, right: number) => {
    const config = finalExamConfig(defaultConfig, packId, f.words);
    const questions = f.words.map((word, i) => ({
      ...registry['ja-en-type'].generate(word, f.words, seeded(i), config, 1),
      id: `${id}-${i}`,
    }));
    const time = new Date(Date.UTC(2026, 11, 1, 10, minute)).toISOString();
    const session: Session = {
      id,
      config,
      seed: 1,
      questions,
      index: 0,
      resolved: [],
      hintedQuestionIds: [],
      planned: 12,
      status: 'completed',
      startedAt: time,
      endedAt: time,
      officialExam: { packId, contents: packContents(f.words, []) },
    };
    const attempts = questions.map((q, i) =>
      answerFor(q.targets[0].id, 'ja-en-type', 2000 + minute * 100 + i, {
        sessionId: id,
        questionId: q.id,
        timestamp: time,
        result: i < right ? 'correct' : 'incorrect',
      }),
    );
    return { session, attempts };
  };
  const pass = exam('pass', 1, 12);
  const retake = exam('retake', 5, 6);
  const { exams, next, detail } = stage([...prepared, ...pass.attempts, ...retake.attempts], 12, [
    pass.session,
    retake.session,
  ]);
  expect(next).toBe('learned');
  expect(exams.learnedResult?.session.id).toBe('pass');
  expect(exams.history[0].session.id).toBe('retake');
  expect(detail).toBe('Exam · 100.0% · Grade S');
  // Flagged words leave the first attempt open.
  const flagged = [0, 1].map((i) =>
    answerFor(f.words[0].id, 'ja-en-type', 3000 + i, { result: 'incorrect' }),
  );
  expect(stage([...prepared, ...flagged], 12)).toMatchObject({ next: 'exam', unlocked: true });
  expect(packPreparation(f.words, [...prepared, ...flagged]).ready).toBe(12);
});
