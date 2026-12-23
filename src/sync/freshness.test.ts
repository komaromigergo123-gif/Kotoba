import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFreshness, FRESH_TIMEOUT_MS, type CheckOutcome } from './freshness';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());
function setup() {
  const pending: ((outcome: CheckOutcome) => void)[] = [];
  const check = vi.fn(() => new Promise<CheckOutcome>((resolve) => pending.push(resolve)));
  const freshness = createFreshness(check);
  const saved = vi.fn();
  const answer = () => void freshness.ready().then(saved);
  const finish = async (outcome: CheckOutcome) => {
    pending.shift()!(outcome);
    await vi.advanceTimersByTimeAsync(0);
  };
  return { check, freshness, saved, answer, finish };
}

describe('progress from other devices before saving (issue #23, 10)', () => {
  it('holds an answer until the check after returning completes, once', async () => {
    const { check, freshness, saved, answer, finish } = setup();
    freshness.returned();
    freshness.returned();
    // Only a waiting action shows anything.
    expect(freshness.holding()).toBe(false);
    answer();
    expect(freshness.holding()).toBe(true);
    await vi.advanceTimersByTimeAsync(500);
    expect(check).toHaveBeenCalledOnce();
    expect(freshness.snapshot()).toBe('checking');
    expect(saved).not.toHaveBeenCalled();
    await finish('fresh');
    expect(saved).toHaveBeenCalledOnce();
    expect(freshness.holding()).toBe(false);
    expect(freshness.snapshot()).toBe('idle');
    // A moment later nothing is asked again; after a while it is.
    freshness.returned();
    freshness.active();
    expect(check).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(16_000);
    freshness.active();
    expect(check).toHaveBeenCalledTimes(2);
  });

  it('never waits without a connection or an account', async () => {
    const { freshness, saved, answer, finish } = setup();
    answer();
    await vi.advanceTimersByTimeAsync(0);
    expect(saved).toHaveBeenCalledOnce();
    freshness.returned();
    answer();
    await finish('released');
    expect(saved).toHaveBeenCalledTimes(2);
  });

  it('bounds the wait, then offers Try again or this device, asked once', async () => {
    const { check, freshness, saved, answer, finish } = setup();
    freshness.returned();
    answer();
    await vi.advanceTimersByTimeAsync(FRESH_TIMEOUT_MS);
    expect(freshness.snapshot()).toBe('unreachable');
    expect(saved).not.toHaveBeenCalled();
    // The slow check is still running: trying again waits for it a little longer.
    freshness.retry();
    expect(freshness.snapshot()).toBe('checking');
    expect(check).toHaveBeenCalledOnce();
    await finish('unreachable');
    expect(freshness.snapshot()).toBe('unreachable');
    freshness.proceed();
    await vi.advanceTimersByTimeAsync(0);
    expect(saved).toHaveBeenCalledOnce();
    // Still failing: study goes on without another question.
    await vi.advanceTimersByTimeAsync(5000);
    freshness.returned();
    expect(freshness.snapshot()).toBe('idle');
    await finish('unreachable');
    expect(freshness.snapshot()).toBe('idle');
    // Once a synchronization succeeds the next return waits again.
    freshness.confirmed();
    await vi.advanceTimersByTimeAsync(5000);
    freshness.returned();
    expect(freshness.snapshot()).toBe('checking');
    await finish('fresh');
  });

  it('a late success releases the waiting answer by itself', async () => {
    const { freshness, saved, answer, finish } = setup();
    freshness.returned();
    answer();
    await vi.advanceTimersByTimeAsync(FRESH_TIMEOUT_MS + 1000);
    await finish('fresh');
    expect(freshness.snapshot()).toBe('idle');
    expect(saved).toHaveBeenCalledOnce();
  });
});
