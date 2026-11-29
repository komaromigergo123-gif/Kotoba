import { afterEach, expect, it, vi } from 'vitest';
import { timed, markLocalReady } from './startup';

afterEach(() => vi.restoreAllMocks());

it('keeps successful database results when optional measurement fails', async () => {
  vi.spyOn(performance, 'measure').mockImplementation(() => {
    throw new Error('Measurement unavailable');
  });
  expect(timed('sync-result', () => 42)).toBe(42);
  await expect(timed('async-result', async () => 42)).resolves.toBe(42);
  expect(() => markLocalReady()).not.toThrow();
});

it('preserves original storage errors when measurement also fails', async () => {
  vi.spyOn(performance, 'measure').mockImplementation(() => {
    throw new Error('Measurement unavailable');
  });
  const failure = new Error('Original storage failure');
  expect(() =>
    timed('sync-failure', () => {
      throw failure;
    }),
  ).toThrow(failure);
  await expect(
    timed('async-failure', async () => {
      throw failure;
    }),
  ).rejects.toBe(failure);
});

it('runs work even if the diagnostic clock is unavailable', async () => {
  vi.spyOn(performance, 'now').mockImplementation(() => {
    throw new Error('Clock unavailable');
  });
  await expect(timed('clock-failure', async () => 'saved')).resolves.toBe('saved');
});
