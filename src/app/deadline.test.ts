import { afterEach, expect, it, vi } from 'vitest';
import { requestDeadline } from './deadline';

const original = {
  any: Object.getOwnPropertyDescriptor(AbortSignal, 'any')!,
  timeout: Object.getOwnPropertyDescriptor(AbortSignal, 'timeout')!,
};

afterEach(() => {
  for (const [member, descriptor] of Object.entries(original))
    Object.defineProperty(AbortSignal, member, descriptor);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it.each(['any', 'timeout'] as const)(
  'cleans up cancellation with missing AbortSignal.%s',
  (method) => {
    vi.useFakeTimers();
    Object.defineProperty(AbortSignal, method, { value: undefined });
    const caller = new AbortController();
    const remove = vi.spyOn(caller.signal, 'removeEventListener');
    const cancelled = requestDeadline(100, caller.signal);
    const timed = requestDeadline(250, caller.signal);
    const failure = new DOMException('Dismissed', 'AbortError');
    vi.advanceTimersByTime(100);
    expect(cancelled.signal.reason).toMatchObject({ name: 'TimeoutError' });
    expect(timed.signal.aborted).toBe(false);
    caller.abort(failure);
    expect(timed.signal.reason).toBe(failure);
    expect(remove).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
    expect(requestDeadline(100, caller.signal).signal.reason).toBe(failure);
    expect(vi.getTimerCount()).toBe(0);
  },
);

it('disposes a fallback deadline when its response is consumed', () => {
  vi.useFakeTimers();
  Object.defineProperty(AbortSignal, 'timeout', { value: undefined });
  const caller = new AbortController();
  const deadline = requestDeadline(100, caller.signal);
  deadline.dispose();
  caller.abort();
  vi.advanceTimersByTime(100);
  expect(deadline.signal.aborted).toBe(false);
  expect(vi.getTimerCount()).toBe(0);
});
