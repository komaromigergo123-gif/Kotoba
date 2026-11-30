import { generateQuestions } from '../practice/engine';
import { contribution, PREPARATION_WEIGHTS } from './weights';
import { describe, it, expect } from 'vitest';
import { preparation, preparationConfig, examResult, packContents } from './policy';
import { defaultConfig, type Attempt, type Session } from '../domain/models';
import { starterWords } from '../domain/starter';
const attempt = (changes: Partial<Attempt> = {}): Attempt => ({
  id: 'a',
  sessionId: 's',
  vocabularyId: 'word',
  questionId: 'q',
  exercise: 'ja-en-type',
  variant: '',
  skill: 'recall',
  prompt: '',
  expected: ['answer'],
  answer: 'answer',
  result: 'correct',
  hint: false,
  reveal: false,
  durationMs: 1,
  timestamp: new Date().toISOString(),
  ...changes,
});
describe('pack preparation', () => {
  it('uses weighted evidence while preserving previously earned readiness', () => {
    expect(preparation([attempt({ exercise: 'ja-en-choice', skill: 'recognition' })]).percent).toBe(
      5,
    );
    const meaning = attempt();
    const production = attempt({ exercise: 'en-ja-type' });
    expect(preparation([meaning, production]).percent).toBe(45);
    expect(preparation([meaning, { ...production, sessionId: 'other' }]).percent).toBe(100);
    expect(
      preparation(
        [meaning, { ...production, sessionId: 'other' }].map((a) => ({
          ...a,
          progressionPolicy: 'weighted-v1' as const,
        })),
      ).percent,
    ).toBe(45);
  });
  it('caps recognition and deduplicates skill observations including failed initial answers', () => {
    const recognition = Array.from({ length: 50 }, (_, i) =>
      attempt({ sessionId: 's' + i, exercise: 'matching', skill: 'recognition' }),
    );
    expect(preparation(recognition).percent).toBe(25);
    expect(preparation(Array.from({ length: 50 }, () => attempt())).percent).toBe(20);
    expect(preparation([attempt({ result: 'incorrect' }), attempt()]).percent).toBe(0);
    expect(
      preparation([attempt({ result: 'incorrect' }), attempt({ sessionId: 'next' })]).percent,
    ).toBe(20);
    expect(
      preparation(Array.from({ length: 5 }, (_, i) => attempt({ sessionId: 's' + i }))).percent,
    ).toBe(100);
  });
  it('credits each renderer and mental direction without treating the inherent reveal as failure', () => {
    for (const [exercise, weight] of Object.entries(PREPARATION_WEIGHTS)) {
      expect(contribution(attempt({ exercise: exercise as Attempt['exercise'] }))).toBe(weight);
    }
    for (const [direction, weight] of [
      ['meaning', 20],
      ['production', 25],
      ['reading', 15],
    ] as const) {
      const a = attempt({
        exercise: 'mental',
        result: 'self-assessed',
        assessment: 'knew',
        reveal: true,
        readingAssisted: false,
        recallDirection: direction,
      });
      expect(preparation([a]).percent).toBe(weight);
      expect(preparation([{ ...a, assessment: 'partial' }]).percent).toBe(weight / 2);
      expect(preparation([{ ...a, assessment: 'did-not-know' }]).percent).toBe(0);
      expect(preparation([{ ...a, readingAssisted: undefined }]).percent).toBe(0);
      expect(preparation([{ ...a, audioAssisted: true }]).percent).toBe(0);
      expect(preparation([{ ...a, phase: 'corrective' }]).percent).toBe(0);
    }
    expect(
      preparation([
        attempt({
          exercise: 'mental',
          result: 'revealed',
          assessment: 'knew',
          readingAssisted: false,
          reveal: true,
        }),
      ]).percent,
    ).toBe(20);
  });
  it('automatically mixes eligible preparation renderers without requiring context or particular skills', () => {
    const words = starterWords().slice(0, 12);
    const config = preparationConfig(defaultConfig, 'pack', words, []);
    expect(config).toMatchObject({
      adaptive: true,
      preparation: true,
      preferredExercises: undefined,
    });
    const seen = new Set<string>();
    for (let seed = 1; seed <= 30; seed++) {
      const questions = generateQuestions(words, { ...config, count: 40 }, seed);
      for (let i = 0; i < questions.length; i++) {
        seen.add(questions[i].exercise);
        expect(questions[i].exercise).not.toBe('introduction');
        if (i >= 2)
          expect(
            questions.slice(i - 2, i + 1).every((q) => q.exercise === questions[i].exercise),
          ).toBe(false);
      }
      expect(new Set(questions.flatMap((q) => q.targets.map((w) => w.id))).size).toBe(words.length);
    }
    expect([...seen].sort()).toEqual([
      'en-ja-type',
      'ja-en-choice',
      'ja-en-type',
      'matching',
      'mental',
      'reading',
    ]);
    const kana = { ...words[0], japanese: 'ねこ', reading: 'ねこ' };
    expect(generateQuestions([kana], { ...config, wordIds: [kana.id], count: 5 }, 1)).toHaveLength(
      5,
    );
  });
  it('never credits assisted, self-rated, revealed, skipped, incorrect or corrective answers', () => {
    for (const changes of [
      { hint: true },
      { readingAssisted: true },
      { audioAssisted: true },
      { result: 'self-assessed' },
      { result: 'revealed' },
      { result: 'skipped' },
      { result: 'incorrect' },
      { phase: 'corrective' },
      { equivalent: true },
    ]) {
      expect(preparation([attempt(changes as Partial<Attempt>)]).percent).toBe(0);
    }
  });
});
it('scores all planned targets and never completes an unanswered exam', () => {
  const word = starterWords()[0];
  const session = {
    id: 's',
    config: defaultConfig,
    status: 'completed',
    questions: [
      { id: 'q', targets: [word] },
      { id: 'unanswered', targets: [word] },
    ],
  } as Session;
  const result = examResult(session, [attempt({ vocabularyId: word.id })]);
  expect(result).toMatchObject({
    score: 50,
    correct: 1,
    unanswered: 1,
    complete: false,
    grade: 'F',
  });
});
it('distinguishes edited contents while ignoring pack word order', () => {
  const words = starterWords().slice(0, 2);
  expect(packContents(words)).toBe(packContents([...words].reverse()));
  expect(packContents(words)).not.toBe(
    packContents([{ ...words[0], meanings: ['Changed'] }, words[1]]),
  );
});
