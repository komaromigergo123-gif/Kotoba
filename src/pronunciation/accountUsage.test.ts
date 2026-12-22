import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Synthetic account; the usage function is a stub, never a service.
const mock = vi.hoisted(() => ({
  user: 'a' as string | undefined,
  characters: 0,
  month: '',
  error: null as unknown,
  calls: 0,
  during: undefined as (() => void) | undefined,
}));
vi.mock('../sync/client', () => ({
  cloud: {
    auth: {
      getSession: async () => ({
        data: { session: mock.user ? { user: { id: mock.user } } : null },
      }),
    },
    rpc: () => ({
      abortSignal: async () => {
        mock.calls++;
        mock.during?.();
        return {
          data: { month: mock.month, characters: mock.characters, calls: 1, allowance: 100000 },
          error: mock.error,
        };
      },
    }),
  },
}));
const { refreshAccountUsage, USAGE_CHECK_MS, USAGE_CHECK_NEAR_MS } = await import('./accountUsage');
const capacity = await import('./capacity');
const month = () => new Date().toISOString().slice(0, 7);
let line: EventTarget & { saveData?: boolean; effectiveType?: string };

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-10T12:00:00Z') });
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  });
  line = new EventTarget();
  vi.stubGlobal('navigator', { onLine: true, connection: line });
  vi.stubGlobal('window', new EventTarget());
  Object.assign(mock, { user: 'a', characters: 0, month: month(), error: null, calls: 0 });
  mock.during = undefined;
  capacity.resetCapacityForTests();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('audio capacity across devices (issue #23, 10)', () => {
  it('counts what other devices used, asked once per interval and more often near the limit', async () => {
    mock.characters = 79_999;
    capacity.noteRequest(10);
    await refreshAccountUsage();
    expect(capacity.monthlyUsage()).toBe(79_999);
    expect(capacity.prefetchQuestions()).toBe(3);
    for (let i = 0; i < 20; i++) await refreshAccountUsage();
    expect(mock.calls).toBe(1);
    // The other device uses the rest of preparation's share.
    mock.characters = 80_000;
    vi.advanceTimersByTime(USAGE_CHECK_NEAR_MS);
    await refreshAccountUsage();
    expect(mock.calls).toBe(2);
    expect(capacity.prefetchQuestions()).toBe(0);
  });

  it('recovers from an estimate that was too high and keeps requests made meanwhile', async () => {
    capacity.noteRequest(90_000);
    expect(capacity.prefetchQuestions()).toBe(0);
    mock.characters = 1000;
    mock.during = () => capacity.noteRequest(7);
    await refreshAccountUsage();
    expect(capacity.monthlyUsage()).toBe(1007);
    expect(capacity.prefetchQuestions()).toBe(5);
  });

  it('keeps the estimate on failure without a permanent pause or repeated requests', async () => {
    capacity.noteRequest(500);
    mock.error = { message: 'unavailable' };
    await refreshAccountUsage();
    await refreshAccountUsage();
    expect([mock.calls, capacity.monthlyUsage()]).toEqual([1, 500]);
    mock.error = null;
    mock.characters = 700;
    vi.advanceTimersByTime(USAGE_CHECK_MS);
    await refreshAccountUsage();
    expect(capacity.monthlyUsage()).toBe(700);
  });

  it('asks nothing offline, signed out or while saving data, and forgets on sign-out', async () => {
    line.saveData = true;
    await refreshAccountUsage();
    line.saveData = false;
    vi.stubGlobal('navigator', { onLine: false, connection: line });
    await refreshAccountUsage();
    vi.stubGlobal('navigator', { onLine: true, connection: line });
    mock.user = undefined;
    await refreshAccountUsage();
    expect(mock.calls).toBe(0);
    mock.user = 'b';
    mock.characters = 60_000;
    await refreshAccountUsage();
    expect(capacity.monthlyUsage()).toBe(60_000);
    capacity.clearUsage();
    expect([capacity.monthlyUsage(), capacity.usageCheckedAt()]).toEqual([0, 0]);
  });

  it('counts another tab’s requests in the minute', () => {
    capacity.noteRequest(1);
    localStorage.setItem(
      capacity.requestsKey,
      JSON.stringify([Date.now() - 70_000, Date.now() - 5000, Date.now() - 10]),
    );
    expect(capacity.recentRequests()).toHaveLength(2);
    vi.advanceTimersByTime(56_000);
    expect(capacity.recentRequests()).toHaveLength(1);
  });

  it('plans again when the connection, the use or the month changes', () => {
    const seen: number[] = [];
    const stop = capacity.subscribeCapacity(() => seen.push(capacity.prefetchQuestions()));
    const change = (next: Partial<typeof line>) => {
      Object.assign(line, next);
      line.dispatchEvent(new Event('change'));
    };
    change({ saveData: true });
    change({ saveData: false });
    change({ effectiveType: '2g' });
    change({ effectiveType: '4g' });
    capacity.noteAccountUsage(85_000);
    expect(seen).toEqual([0, 5, 2, 5, 0]);
    vi.setSystemTime(new Date('2026-12-31T23:59:50Z'));
    vi.advanceTimersByTime(86_400_000);
    expect(seen.at(-1)).toBe(5);
    stop();
    const count = seen.length;
    change({ saveData: true });
    expect(seen).toHaveLength(count);
  });
});
