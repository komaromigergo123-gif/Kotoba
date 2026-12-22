import { describe, expect, it } from 'vitest';
import { attempt } from '../test-fixtures';
import type { Attempt, Word } from '../domain/models';
import { guidedFixture } from '../guided/fixture';
import { effectiveDifficulty, recentAccuracy, wordMetrics } from './metrics';

// v0.17.0 (12A, 15A): synthetic attempts only.
const at = (i: number, overrides: Partial<Attempt>) =>
  attempt(i, { sessionId: `s${i}`, phase: 'initial', ...overrides });
const miss = (i: number, overrides: Partial<Attempt> = {}) =>
  at(i, {
    exercise: 'ja-en-choice',
    skill: 'recognition',
    result: 'incorrect',
    expected: ['save', 'rescue'],
    ...overrides,
  });
const typed = (i: number, overrides: Partial<Attempt> = {}) =>
  at(i, { exercise: 'ja-en-type', skill: 'meaning', answer: 'save', ...overrides });
const weak = (attempts: Attempt[]) => wordMetrics(attempts).weakSkills;

describe('harder answers recover the equivalent easier weakness (12A)', () => {
  it('typing the meaning recovers choosing it, with the usual three in a row', () => {
    const failures = [miss(1), miss(2)];
    expect(weak(failures).recognition).toBe(true);
    const two = [...failures, typed(3), typed(4)];
    expect(wordMetrics(two)).toMatchObject({ weak: true, recoveryStreaks: { recognition: 2 } });
    expect(weak([...two, typed(5)]).recognition).toBe(false);
    // Easier and harder successes share the streak; a miss in between starts it again.
    const easy = miss(4, { result: 'correct', answer: 'save' });
    expect(weak([...failures, typed(3), easy, typed(5)]).recognition).toBe(false);
    expect(weak([...failures, typed(3), typed(4), miss(5), typed(6)]).recognition).toBe(true);
  });
  it('never recovers through assistance, ratings, retries or another sense', () => {
    const failures = [miss(1), miss(2)];
    for (const change of [
      { hint: true },
      { readingAssisted: true },
      { phase: 'corrective' as const },
      {
        exercise: 'mental' as const,
        result: 'self-assessed' as const,
        assessment: 'knew' as const,
      },
      // A homograph's meaning is accepted for the question but names another sense.
      { answer: 'other homograph' },
    ])
      expect(weak([...failures, ...[3, 4, 5].map((i) => typed(i, change))]).recognition).toBe(true);
  });
  it('covers every failure: a missed Japanese choice needs Japanese production', () => {
    const production = [1, 2].map((i) =>
      miss(i, { exercise: 'en-ja-choice', prompt: 'save', expected: ['救う'] }),
    );
    expect(weak([...production, typed(3), typed(4), typed(5)]).recognition).toBe(true);
    const build = (i: number, prompt = 'save') =>
      at(i, { exercise: 'word-building', skill: 'construction', prompt, answer: '救う' });
    expect(weak([...production, build(3), build(4), build(5)]).recognition).toBe(false);
    expect(weak([...production, ...[3, 4, 5].map((i) => build(i, 'help'))]).recognition).toBe(true);
    const both = [production[0], miss(2)];
    expect(weak([...both, build(3), build(4), build(5)]).recognition).toBe(true);
  });
  it('typing a blank covers choosing it in the same sentence only', () => {
    const failures = [1, 2].map((i) =>
      miss(i, { exercise: 'sentence-choice', contextKey: 'one', expected: ['救う'] }),
    );
    const blank = (i: number, contextKey: string) =>
      at(i, { exercise: 'sentence-completion', skill: 'contextual', contextKey, answer: '救う' });
    expect(weak([...failures, ...[3, 4, 5].map((i) => blank(i, 'one'))]).recognition).toBe(false);
    expect(weak([...failures, ...[3, 4, 5].map((i) => blank(i, 'two'))]).recognition).toBe(true);
  });
  it('leaves other skills and manual marks to their own evidence', () => {
    const reading = [1, 2].map((i) =>
      at(i, { exercise: 'reading', skill: 'reading', result: 'incorrect', expected: ['すくう'] }),
    );
    expect(weak([...reading, typed(3), typed(4), typed(5)]).reading).toBe(true);
    const word: Word = {
      ...guidedFixture(1, false).words[0],
      manuallyDifficult: true,
      difficultyRecovery: { enabled: false, markedAt: '2019-01-01T00:00:00.000Z' },
    };
    const recovered = [miss(1), miss(2), typed(3), typed(4), typed(5)];
    expect(wordMetrics(recovered).weak).toBe(false);
    expect(effectiveDifficulty(word, wordMetrics(recovered))).toBe(true);
  });
  it('a harder success never makes an easier skill weak or strong on its own', () => {
    const metrics = wordMetrics([typed(1), typed(2), typed(3)]);
    expect(metrics.weakSkills.recognition).toBe(false);
    expect(metrics.bySkill.recognition).toEqual([]);
  });
});

it('recent accuracy follows the latest checked answers only (15A)', () => {
  const earned = Array.from({ length: 50 }, (_, i) => typed(i));
  const errors = Array.from({ length: 40 }, (_, i) => typed(100 + i, { result: 'incorrect' }));
  expect(recentAccuracy(earned)).toEqual({ count: 30, accuracy: 1 });
  expect(recentAccuracy([...errors, ...earned])).toEqual({ count: 30, accuracy: 0 });
  expect(recentAccuracy([])).toEqual({ count: 0, accuracy: null });
  const isolated = errors.map((a) => ({ ...a, sessionId: 'isolated-x' }));
  expect(recentAccuracy([...earned, ...isolated]).accuracy).toBe(1);
});
