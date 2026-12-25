import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFreshness, HOLD_MS, type CheckOutcome } from './freshness';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());
function setup() {
  const pending: ((outcome: CheckOutcome) => void)[] = [];
  const check = vi.fn(() => new Promise<CheckOutcome>((resolve) => pending.push(resolve)));
  const freshness = createFreshness(check);
  const saved = vi.fn();
  const answer = async () => {
    void freshness.ready().then(saved);
    await vi.advanceTimersByTimeAsync(0);
  };
  const finish = async (outcome: CheckOutcome) => {
    pending.shift()!(outcome);
    await vi.advanceTimersByTimeAsync(0);
  };
  return { check, freshness, saved, answer, finish };
}

describe('progress from other devices before saving (issues #23, 10 and #24)', () => {
  it('holds the first answer after returning until the check completes, once', async () => {
    const { check, freshness, saved, answer, finish } = setup();
    freshness.returned();
    freshness.returned();
    await answer();
    await vi.advanceTimersByTimeAsync(500);
    expect(check).toHaveBeenCalledOnce();
    expect(freshness.holding()).toBe(true);
    expect(saved).not.toHaveBeenCalled();
    await finish('fresh');
    expect(saved).toHaveBeenCalledOnce();
    expect(freshness.holding()).toBe(false);
    // A moment later nothing is asked again.
    freshness.returned();
    freshness.active();
    expect(check).toHaveBeenCalledOnce();
  });

  it('studying on after a quiet while checks in the background and never holds an answer', async () => {
    const { check, freshness, saved, answer, finish } = setup();
    freshness.active();
    expect(check).toHaveBeenCalledOnce();
    await answer();
    expect(saved).toHaveBeenCalledOnce();
    await finish('fresh');
    await vi.advanceTimersByTimeAsync(16_000);
    freshness.active();
    expect(check).toHaveBeenCalledTimes(2);
    await answer();
    expect(saved).toHaveBeenCalledTimes(2);
    // Leaving and coming back while that check still runs waits for it.
    await vi.advanceTimersByTimeAsync(4000);
    freshness.returned();
    expect(check).toHaveBeenCalledTimes(2);
    await answer();
    expect(saved).toHaveBeenCalledTimes(2);
    await finish('fresh');
    expect(saved).toHaveBeenCalledTimes(3);
  });

  it('never waits without a connection or an account', async () => {
    const { freshness, saved, answer, finish } = setup();
    await answer();
    expect(saved).toHaveBeenCalledOnce();
    freshness.returned();
    await answer();
    await finish('released');
    expect(saved).toHaveBeenCalledTimes(2);
  });

  it('a slow account holds an answer briefly, then study goes on by itself', async () => {
    const { check, freshness, saved, answer, finish } = setup();
    freshness.returned();
    await answer();
    await vi.advanceTimersByTimeAsync(HOLD_MS - 1);
    expect(saved).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(saved).toHaveBeenCalledOnce();
    // Still slow: later returns wait for nothing until a check succeeds.
    await vi.advanceTimersByTimeAsync(5000);
    freshness.returned();
    await answer();
    expect(saved).toHaveBeenCalledTimes(2);
    expect(check).toHaveBeenCalledOnce();
    await finish('fresh');
    await vi.advanceTimersByTimeAsync(5000);
    freshness.returned();
    expect(freshness.holding()).toBe(true);
    await finish('fresh');
  });

  it('an unreachable account releases at once and is not waited for again', async () => {
    const { check, freshness, saved, answer, finish } = setup();
    freshness.returned();
    await answer();
    await finish('unreachable');
    expect(saved).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(5000);
    freshness.returned();
    expect(check).toHaveBeenCalledTimes(2);
    expect(freshness.holding()).toBe(false);
    await finish('unreachable');
    // Any synchronization that succeeds makes the next return careful again.
    freshness.confirmed();
    await vi.advanceTimersByTimeAsync(5000);
    freshness.returned();
    expect(freshness.holding()).toBe(true);
    await finish('fresh');
  });
});
