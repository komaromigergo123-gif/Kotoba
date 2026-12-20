import { expect, it } from 'vitest';
import { formatWhen } from './when';

it('names today and yesterday and dates older moments (v0.16.6)', () => {
  const now = new Date(2026, 11, 20, 18, 0);
  expect(formatWhen(new Date(2026, 11, 20, 9, 5).toISOString(), now)).toMatch(/^Today at /);
  expect(formatWhen(new Date(2026, 11, 19, 23, 59).toISOString(), now)).toMatch(/^Yesterday at /);
  const older = formatWhen(new Date(2026, 10, 2, 8, 0).toISOString(), now);
  expect(older).not.toMatch(/Today|Yesterday|2026/);
  expect(older).toContain(' at ');
  expect(formatWhen(new Date(2025, 10, 2, 8, 0).toISOString(), now)).toContain('2025');
  expect(formatWhen('not a date', now)).toBe('Unknown');
});
