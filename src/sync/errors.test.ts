import { expect, it } from 'vitest';
import { maxRetryAfterMs, parseRetryAfter, retryDelay } from './errors';

it('jitters 1, 2 and 4 s by ±50% and then stops', () => {
  expect([0, 1, 2].map((attempt) => retryDelay(attempt, 0, () => 0))).toEqual([500, 1000, 2000]);
  expect([0, 1, 2].map((attempt) => retryDelay(attempt, 0, () => 0.999999))).toEqual([
    expect.closeTo(1500, 0),
    expect.closeTo(3000, 0),
    expect.closeTo(6000, 0),
  ]);
  expect(retryDelay(3)).toBeUndefined();
});

it('waits at least a bounded Retry-After', () => {
  expect(retryDelay(0, 12000, () => 0.5)).toBe(12000);
  expect(retryDelay(0, 3_600_000, () => 0.5)).toBe(maxRetryAfterMs);
  expect(retryDelay(2, 100, () => 0.5)).toBe(4000);
});

it('parses Retry-After seconds and HTTP dates', () => {
  const now = Date.parse('2026-12-08T10:00:00Z');
  expect(parseRetryAfter('7', now)).toBe(7000);
  expect(parseRetryAfter('Tue, 08 Dec 2026 10:00:05 GMT', now)).toBe(5000);
  expect(parseRetryAfter('Tue, 08 Dec 2026 09:00:00 GMT', now)).toBe(0);
  expect(parseRetryAfter('soon', now)).toBeUndefined();
  expect(parseRetryAfter(null, now)).toBeUndefined();
});
