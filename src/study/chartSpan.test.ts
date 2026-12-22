import { expect, it } from 'vitest';
import { chartSpan } from './StudyStatistics';

// v0.17.0 (25A): the chart never claims a longer span than the selected date range.
const now = +new Date('2026-12-22T12:00:00'); // a Tuesday
it('keeps its usual span for all time and longer ranges', () => {
  expect(chartSpan('day', now)).toEqual({ count: 7, title: 'Last 7 days' });
  expect(chartSpan('week', now)).toEqual({ count: 8, title: 'Last 8 weeks' });
  expect(chartSpan('month', now)).toEqual({ count: 6, title: 'Last 6 months' });
  expect(chartSpan('day', now, 30)).toEqual({ count: 7, title: 'Last 7 days' });
  expect(chartSpan('month', now, 365)).toEqual({ count: 6, title: 'Last 6 months' });
});
it('shortens to the weeks and months the range touches', () => {
  expect(chartSpan('week', now, 7)).toEqual({ count: 2, title: 'Last 7 days' });
  expect(chartSpan('week', now, 30)).toEqual({ count: 5, title: 'Last 30 days' });
  expect(chartSpan('month', now, 7)).toEqual({ count: 1, title: 'Last 7 days' });
  expect(chartSpan('month', now, 90)).toEqual({ count: 4, title: 'Last 90 days' });
  // Across a year boundary.
  expect(chartSpan('month', +new Date('2027-01-03T12:00:00'), 7)).toEqual({
    count: 2,
    title: 'Last 7 days',
  });
});
