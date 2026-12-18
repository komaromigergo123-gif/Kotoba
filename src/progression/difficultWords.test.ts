import { describe, expect, it } from 'vitest';
import { effectiveDifficulty, manualRecoveryStreak, wordMetrics } from '../analytics/metrics';
import { guidedFixture } from '../guided/fixture';
import { attempt } from '../test-fixtures';
import type { Attempt, Word } from '../domain/models';
import { difficultyReasons } from './DifficultWords';

// v0.15.3 (D31): the read-only Difficult words list derives every reason and streak from the
// one authoritative difficulty calculation.

const base = guidedFixture(1, false).words[0];
const word: Word = { ...base, id: 'w', manuallyDifficult: false };
const at = (i: number) => new Date(2020, 0, 1, 0, 0, i).toISOString();
const meaning = (i: number, overrides: Partial<Attempt> = {}) =>
  attempt(i, { phase: 'initial', sessionId: `isolated-${i}`, ...overrides });
const reading = (i: number, overrides: Partial<Attempt> = {}) =>
  meaning(i, { exercise: 'reading', variant: 'reading', skill: 'reading', ...overrides });
const recognition = (i: number, overrides: Partial<Attempt> = {}) =>
  meaning(i, {
    exercise: 'ja-en-choice',
    variant: 'ja-en-choice',
    skill: 'recognition',
    ...overrides,
  });
const miss = { result: 'incorrect' as const, automaticResult: 'incorrect' as const };

describe('difficult words list (D31)', () => {
  it('keeps a distinct streak for each weak skill', () => {
    const history = [
      meaning(0, miss),
      meaning(1, miss),
      reading(2, miss),
      reading(3, miss),
      meaning(4),
      meaning(5),
      reading(6),
    ];
    const m = wordMetrics(history);
    expect(m.recoveryStreaks).toEqual({ meaning: 2, reading: 1 });
    expect(difficultyReasons(word, m)).toEqual([
      { label: 'Recalling the meaning', streak: 2 },
      { label: 'Recalling the reading', streak: 1 },
    ]);
    // Clearing one skill leaves the word difficult while the other remains.
    const cleared = wordMetrics([...history, meaning(7)]);
    expect(cleared.recoveryStreaks).toEqual({ reading: 1 });
    expect(effectiveDifficulty(word, cleared)).toBe(true);
    const both = wordMetrics([...history, meaning(7), reading(8), reading(9)]);
    expect(both.recoveryStreaks).toEqual({});
    expect(effectiveDifficulty(word, both)).toBe(false);
    expect(difficultyReasons(word, both)).toEqual([]);
  });

  // v0.16.2: one plain label per skill; every exercise of that skill shares its streak.
  it('shares one labelled streak between the exercises of a skill', () => {
    const matching = { exercise: 'matching' as const, variant: 'matching' as const };
    const choice = { exercise: 'en-ja-choice' as const, variant: 'en-ja-choice' as const };
    const history = [
      recognition(0, miss),
      recognition(1, { ...matching, ...miss }),
      recognition(2, choice),
      recognition(3, matching),
    ];
    const m = wordMetrics(history);
    expect(m.recoveryStreaks).toEqual({ recognition: 2 });
    expect(difficultyReasons(word, m)).toEqual([{ label: 'Recognizing words', streak: 2 }]);
  });

  it('never lets recognition clear recall weakness', () => {
    const history = [
      meaning(0, miss),
      meaning(1, miss),
      ...[2, 3, 4, 5].map((i) => recognition(i)),
    ];
    const m = wordMetrics(history);
    expect(m.weakSkills.meaning).toBe(true);
    expect(m.recoveryStreaks.meaning).toBe(0);
  });

  it('shows a persistent manual mark without a streak', () => {
    const marked = { ...word, manuallyDifficult: true, difficultyRecovery: undefined };
    const m = wordMetrics([meaning(0), meaning(1), meaning(2), meaning(3)]);
    expect(manualRecoveryStreak(marked, m)).toBeUndefined();
    expect(effectiveDifficulty(marked, m)).toBe(true);
    expect(difficultyReasons(marked, m)).toEqual([
      { label: 'Marked difficult', note: 'Stays until you remove the mark', manual: true },
    ]);
    const persistent = { ...marked, difficultyRecovery: { enabled: false, markedAt: at(0) } };
    expect(difficultyReasons(persistent, m)[0].note).toBe('Stays until you remove the mark');
  });

  it('counts only successes after a recoverable mark, through difficult practice', () => {
    const marked = {
      ...word,
      manuallyDifficult: true,
      difficultyRecovery: { enabled: true, markedAt: at(1) },
    };
    const streak = (history: Attempt[]) => {
      const m = wordMetrics(history);
      return effectiveDifficulty(marked, m) ? manualRecoveryStreak(marked, m) : 'clear';
    };
    // A success before the mark never counts toward it.
    expect(streak([meaning(0)])).toBe(0);
    expect(streak([meaning(0), meaning(2)])).toBe(1);
    expect(streak([meaning(0), meaning(2), meaning(3)])).toBe(2);
    expect(streak([meaning(0), meaning(2), meaning(3), meaning(4, { result: 'revealed' })])).toBe(
      0,
    );
    expect(streak([meaning(0), meaning(2), meaning(3), meaning(4)])).toBe('clear');
    // Recognition cannot clear a manual mark.
    expect(streak([2, 3, 4, 5].map((i) => recognition(i)))).toBe(0);
  });
});
