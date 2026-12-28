import { describe, expect, it } from 'vitest';
import { groupAttempts } from '../analytics/metrics';
import { guidedFixture } from '../guided/fixture';
import { attempt } from '../test-fixtures';
import type { Attempt, Word } from '../domain/models';
import { sessionRecoveryChanges } from './sessionRecovery';

// v0.16.0 (owner issue #11): results show only the recovery a session itself caused, derived
// from recorded attempts.

const base = guidedFixture(1, false).words[0];
const word: Word = { ...base, id: 'w', manuallyDifficult: false };
const miss = { result: 'incorrect' as const, automaticResult: 'incorrect' as const };
const meaning = (i: number, sessionId: string, overrides: Partial<Attempt> = {}) =>
  attempt(i, { id: `${sessionId}-${i}`, phase: 'initial', sessionId, ...overrides });
const reading = (i: number, sessionId: string, overrides: Partial<Attempt> = {}) =>
  meaning(i, sessionId, {
    exercise: 'reading',
    variant: 'reading',
    skill: 'reading',
    ...overrides,
  });
const changes = (sessionId: string, history: Attempt[], words = [word]) =>
  sessionRecoveryChanges(sessionId, words, groupAttempts(history));

describe('session recovery changes', () => {
  const weak = [
    meaning(0, 'a', miss),
    meaning(1, 'a', miss),
    reading(2, 'a', miss),
    reading(3, 'a', miss),
  ];

  it('reports streak progress per skill and nothing for unchanged words', () => {
    const history = [...weak, meaning(10, 's'), meaning(11, 's')];
    expect(changes('s', history)).toEqual([
      {
        word,
        cleared: false,
        remaining: ['Meaning', 'Reading'],
        steps: [
          {
            reason: 'meaning',
            label: 'Meaning',
            before: 0,
            after: 2,
            status: 'progress',
          },
        ],
      },
    ]);
    // A session without answers for a difficult word reports nothing for it.
    expect(changes('other', history)).toEqual([]);
  });

  it('distinguishes a recovered skill from a word that is no longer difficult', () => {
    const partial = [...weak, meaning(10, 's'), meaning(11, 's'), meaning(12, 's')];
    expect(changes('s', partial)[0]).toMatchObject({
      cleared: false,
      remaining: ['Reading'],
      steps: [{ reason: 'meaning', status: 'recovered' }],
    });
    const complete = [
      ...weak,
      meaning(5, 'b'),
      meaning(6, 'b'),
      meaning(7, 'b'),
      reading(10, 's'),
      reading(11, 's'),
      reading(12, 's'),
    ];
    expect(changes('s', complete)[0]).toMatchObject({
      cleared: true,
      steps: [{ reason: 'reading', status: 'recovered' }],
    });
  });

  it('does not credit a resumed session for a different device correcting a separate skill', () => {
    const history = [
      ...weak,
      meaning(5, 's'),
      reading(6, 'other'),
      reading(7, 'other'),
      reading(8, 'other'),
      meaning(9, 's'),
    ];
    expect(changes('s', history)[0].steps.map((step) => step.reason)).toEqual(['meaning']);
    expect(changes('other', history)[0].steps).toMatchObject([
      { reason: 'reading', status: 'recovered' },
    ]);
  });

  it('reports a reset streak', () => {
    const history = [...weak, meaning(5, 'b'), meaning(6, 'b'), meaning(10, 's', miss)];
    expect(changes('s', history)[0].steps).toEqual([
      { reason: 'meaning', label: 'Meaning', before: 2, after: 0, status: 'reset' },
    ]);
  });

  it('ignores answers after the session and undone answers', () => {
    const history = [...weak, meaning(10, 's'), meaning(20, 'later'), meaning(21, 'later')];
    expect(changes('s', history)[0].steps[0]).toMatchObject({ before: 0, after: 1 });
    // Undo removes the attempt; the session then caused no change.
    expect(changes('s', weak)).toEqual([]);
  });

  it('follows a recoverable manual mark and never a persistent one', () => {
    const markedAt = new Date(2020, 0, 1, 0, 0, 1).toISOString();
    const marked = {
      ...word,
      manuallyDifficult: true,
      difficultyRecovery: { enabled: true, markedAt },
    };
    const history = [meaning(10, 's'), meaning(11, 's'), meaning(12, 's')];
    expect(changes('s', history, [marked])).toEqual([
      {
        word: marked,
        cleared: true,
        remaining: [],
        steps: [
          { reason: 'manual', label: 'Marked difficult', before: 0, after: 0, status: 'recovered' },
        ],
      },
    ]);
    const persistent = { ...marked, difficultyRecovery: { enabled: false, markedAt } };
    expect(changes('s', history, [persistent])).toEqual([]);
  });
});
