import { describe, expect, it } from 'vitest';
import type { Attempt } from '../domain/models';
import { attemptOutcome } from './sessionHistory';
import { actionLabel, bindings, defaultShortcuts, shortcutConflicts } from './shortcutPolicy';
import { contribution } from '../progression/weights';
import { outcomeLabel } from '../analytics/metrics';

// v0.16.6 (issue #18 §6): Flashcards offer Did not know and Knew it only. The partial key keeps
// rating Partially familiar in Vocabulary's Familiarize; saved partial ratings stay history.
describe('Flashcards with two ratings', () => {
  it('keeps every saved and default key mapping without reassignment', () => {
    expect(defaultShortcuts.unknown).toEqual(['Digit1']);
    expect(defaultShortcuts.partial).toEqual(['Digit2']);
    expect(defaultShortcuts.known).toEqual(['Digit3']);
    const saved = { unknown: ['KeyJ'], partial: ['KeyK'], known: ['KeyL'] };
    for (const action of ['unknown', 'partial', 'known'])
      expect(bindings(saved, action)).toEqual(saved[action as keyof typeof saved]);
    expect(shortcutConflicts(defaultShortcuts)).toEqual([]);
    expect(actionLabel('partial')).toBe('Partially familiar');
    expect(actionLabel('known')).toBe('Already familiar / Knew it');
  });

  it('reads and scores historical partial ratings as before', () => {
    const rating = (assessment: Attempt['assessment']) =>
      ({
        exercise: 'mental',
        assessment,
        result: 'self-assessed',
        readingAssisted: false,
        recallDirection: 'meaning',
        phase: 'initial',
      }) as Attempt;
    expect(outcomeLabel(rating('partial'))).toBe('Partially knew');
    expect(attemptOutcome(rating('partial'))).toEqual({ label: 'Partially knew', tone: 'neutral' });
    const knew = contribution(rating('knew'));
    expect(knew).toBeGreaterThan(0);
    expect(contribution(rating('partial'))).toBe(knew / 2);
    expect(contribution(rating('did-not-know'))).toBe(0);
  });
});
