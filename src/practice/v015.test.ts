import { describe, expect, it } from 'vitest';
import { actionIds, shortcutGroups } from './shortcutPolicy';
import { MAX_QUESTION_COUNT, validQuestionCount } from './PracticeSetup';
import { formatTotalTime } from '../study/ledger';

describe('v0.15.0 product audit policies', () => {
  it('groups every current shortcut once in workflow order; retired ones stay stored (PA-22)', () => {
    const shown = shortcutGroups.flatMap((group) => group.actions);
    expect(shortcutGroups.map((group) => group.title)).toEqual([
      'Answering',
      'Ratings',
      'Audio & readings',
      'Choices',
      'Matching',
      'Tiles',
    ]);
    expect(new Set(shown).size).toBe(shown.length);
    expect([...actionIds].filter((id) => !shown.includes(id))).toEqual(['study', 'alreadyKnown']);
  });

  it('accepts one question-count range and rejects drafts that are not whole numbers (PA-02, PA-10)', () => {
    expect(MAX_QUESTION_COUNT).toBe(10000);
    for (const value of [1, 5, 100, 10000]) expect(validQuestionCount(value)).toBe(true);
    for (const value of [0, -1, 1.5, 10001, Number.NaN, Number('')])
      expect(validQuestionCount(value)).toBe(false);
  });

  it('shows no recorded time as 0m everywhere (PA-23)', () => {
    expect(formatTotalTime(0)).toBe('0m');
    expect(formatTotalTime(undefined)).toBe('0m');
    expect(formatTotalTime(26_000)).toBe('26s');
    expect(formatTotalTime(3_900_000)).toBe('1h 5m');
  });
});
