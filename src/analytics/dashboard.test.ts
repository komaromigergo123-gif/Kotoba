import { expect, it } from 'vitest';
import { starterWords } from '../domain/starter';
import { attempt } from '../test-fixtures';
import { learningDashboard } from './dashboard';
import { metricsByWord } from './metrics';

it('counts mutually exclusive current evidence and dates only actual selected vocabulary encounters', () => {
  const words = starterWords()
    .slice(0, 2)
    .map((w, i) => ({ ...w, id: `w${i}`, manuallyDifficult: i === 0 }));
  const attempts = [
    attempt(1, { vocabularyId: 'w0', timestamp: '2026-11-01T12:00:00Z' }),
    attempt(2, { vocabularyId: 'w0', timestamp: '2026-11-02T12:00:00Z' }),
    attempt(3, { vocabularyId: 'deleted', timestamp: '2026-11-02T12:00:00Z' }),
  ];
  const all = learningDashboard(words, attempts, metricsByWord(attempts), 'all');
  expect(all.distribution.reduce((n, row) => n + row.count, 0)).toBe(2);
  expect(all.strong).toBe(0);
  expect(
    learningDashboard(words, attempts, metricsByWord(attempts), 'all', Date.now(), null).evidence,
  ).toHaveLength(3);
  expect(all.history).toEqual([
    { date: '2026-11-01', encountered: 1 },
    { date: '2026-11-02', encountered: 1 },
  ]);
  const recent = learningDashboard(
    words,
    attempts,
    metricsByWord(attempts),
    '7',
    Date.parse('2026-11-29T12:00:00Z'),
  );
  expect(recent.history).toEqual([]);
  expect(recent.distribution).toEqual(all.distribution);
});
