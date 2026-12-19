import { describe, expect, it } from 'vitest';
import { sessionChange, WordProgress } from './WordProgress';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { packPreparation } from './policy';
import { guidedFixture } from '../guided/fixture';
import { attempt } from '../test-fixtures';
import type { Attempt } from '../domain/models';

describe('word progress session change', () => {
  // v0.14.1: percentage-point changes display with a percent sign; rounding is unchanged.
  it('shows signed whole percentages', () => {
    expect(sessionChange(15)).toBe('+15%');
    expect(sessionChange(-5)).toBe('-5%');
    expect(sessionChange(24.4)).toBe('+24%');
    expect(sessionChange(-4.6)).toBe('-5%');
    // PA-24: no change is not 0%; v0.16.2 names it Unchanged rather than a dash.
    expect(sessionChange(0)).toBe('Unchanged');
    expect(sessionChange(-0.4)).toBe('Unchanged');
  });
});

// v0.16.2 (issue #13): results list every distinct practiced word once, changed or not.
describe('session results word rows', () => {
  const words = guidedFixture(10, false).words;
  const answer = (i: number, wordIndex: number, overrides: Partial<Attempt> = {}) =>
    attempt(i, {
      id: `a${i}`,
      sessionId: 'session',
      vocabularyId: words[wordIndex].id,
      questionId: `q${wordIndex}`,
      skill: 'meaning',
      phase: 'initial',
      ...overrides,
    });
  // Words 0–2 already completed Type the meaning earlier, so this session changes nothing for
  // them; words 3–9 complete it now. Words 3 and 4 also have corrective retries.
  const earlier = [0, 1, 2].map((w) => answer(w, w, { id: `e${w}`, sessionId: 'earlier' }));
  const now = words.map((_, w) => answer(20 + w, w));
  const retries = [3, 4].map((w) => answer(40 + w, w, { id: `r${w}`, phase: 'corrective' }));

  it('lists ten words once each with seven changes and three unchanged', () => {
    const { wordProgress } = packPreparation(
      words,
      [...earlier, ...now, ...retries],
      [],
      'session',
    );
    expect(wordProgress.map(({ word }) => word.id)).toEqual(words.map(({ id }) => id));
    const labels = wordProgress.map(({ change }) => sessionChange(change));
    expect(labels.filter((label) => label === 'Unchanged')).toHaveLength(3);
    expect(labels.filter((label) => label.startsWith('+'))).toHaveLength(7);
    expect(labels.slice(0, 3)).toEqual(['Unchanged', 'Unchanged', 'Unchanged']);
  });
});

describe('word progress column captions (A86, v0.16.4)', () => {
  const entries = (count: number) =>
    guidedFixture(count, false).words.map((word, i) => ({ word, percent: 10 * i, change: i }));
  const captions = (count: number) =>
    (
      renderToStaticMarkup(createElement(WordProgress, { entries: entries(count) }))
        .split('class="word-progress-list"')[0]
        .match(/<span>Progress<\/span>/g) ?? []
    ).length;
  it('captions only the columns that hold rows', () => {
    // One practiced word fills only the first column of the desktop grid.
    expect(captions(1)).toBe(1);
    expect(captions(2)).toBe(2);
    expect(captions(3)).toBe(2);
    expect(captions(10)).toBe(2);
    // Rows themselves are unchanged: one per word.
    for (const count of [1, 2, 3])
      expect(
        renderToStaticMarkup(createElement(WordProgress, { entries: entries(count) })).match(
          /class="word-progress-row"/g,
        ),
      ).toHaveLength(count);
  });
});
