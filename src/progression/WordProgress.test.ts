import { describe, expect, it } from 'vitest';
import { sessionChange } from './WordProgress';

describe('word progress session change', () => {
  // v0.14.1: percentage-point changes display with a percent sign; rounding is unchanged.
  it('shows signed whole percentages', () => {
    expect(sessionChange(15)).toBe('+15%');
    expect(sessionChange(-5)).toBe('-5%');
    expect(sessionChange(24.4)).toBe('+24%');
    expect(sessionChange(-4.6)).toBe('-5%');
    // PA-24: no change is a dash, not 0%.
    expect(sessionChange(0)).toBe('—');
    expect(sessionChange(-0.4)).toBe('—');
  });
});
