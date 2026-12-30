import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RetryKind } from './errors';
import { ZodError } from 'zod';

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  connect: vi.fn(),
  sync: vi.fn(),
  resolve: vi.fn(),
  state: vi.fn(),
}));
vi.mock('./client', () => ({ cloud: { auth: { getSession: mocks.getSession } } }));
vi.mock('./router', () => ({
  runSync: (
    _owner: string,
    action: string,
    confirmation: { library?: string; conflictRevision?: number; choices?: unknown } | undefined,
  ) => {
    if (action === 'connect' || action === 'upload')
      return mocks.connect(action === 'upload', confirmation?.library);
    if (action === 'sync' || action === 'retry') return mocks.sync(action === 'retry');
    const { conflictRevision, library, choices } = confirmation ?? {};
    return mocks.resolve(action, conflictRevision, library, choices);
  },
}));
vi.mock('./engine', () => ({
  readSyncState: mocks.state,
  hasPendingChanges: async (state: { base: string }) => state.base !== 'base',
}));
vi.mock('./snapshot', () => ({ portableTables: [] }));
const authenticated = () => ({
  data: { session: { user: { id: 'owner', email: 'test@example.test' } } },
  error: null,
});
beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.stubGlobal('navigator', {
    onLine: true,
    locks: {
      request: async (_: string, options: unknown, work = options as () => unknown) =>
        (work as () => unknown)(),
    },
  });
  mocks.getSession.mockResolvedValue(authenticated());
  mocks.state.mockResolvedValue(undefined);
});
it('executes an explicit upload queued behind an automatic authentication check', async () => {
  let release!: (value: ReturnType<typeof authenticated>) => void;
  mocks.getSession.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  const { syncNow } = await import('./service');
  const automatic = syncNow();
  const explicit = syncNow('upload', { owner: 'owner', library: 'base' });
  release(authenticated());
  await Promise.all([automatic, explicit]);
  expect(mocks.connect).toHaveBeenCalledExactlyOnceWith(true, 'base');
});
it('revalidates the confirmed account inside the lock after queued sync work', async () => {
  let release!: () => void;
  vi.stubGlobal('navigator', {
    onLine: true,
    locks: {
      request: async (_name: string, _options: unknown, work: () => unknown) => {
        await new Promise<void>((resolve) => (release = resolve));
        return work();
      },
    },
  });
  const { syncNow, syncSnapshot } = await import('./service');
  const upload = syncNow('upload', { owner: 'owner', library: 'base' });
  const switched = authenticated();
  switched.data.session.user.id = 'other';
  mocks.getSession.mockResolvedValue(switched);
  release();
  await upload;
  expect(mocks.connect).not.toHaveBeenCalled();
  expect(syncSnapshot().message).toBe('Account changed. Review the action again.');
});
it('retains explicit failures across background checks and permits an explicit retry', async () => {
  mocks.connect.mockRejectedValueOnce(new Error('Backup contains conflicting guided sessions.'));
  const { syncNow, syncSnapshot } = await import('./service');
  await syncNow('upload');
  expect(syncSnapshot().phase).toBe('failed');
  await syncNow();
  expect(syncSnapshot().message).toBe('Backup contains conflicting guided sessions.');
  expect(mocks.sync).not.toHaveBeenCalled();
  mocks.state.mockResolvedValue({ owner: 'owner', base: 'base' });
  await syncNow('upload');
  expect(syncSnapshot().phase).toBe('synced');
  expect(syncSnapshot().message).toBe('');
});
it('handles session errors and rejects anonymous sessions before touching the library', async () => {
  mocks.getSession.mockResolvedValueOnce({ data: { session: null }, error: { message: 'secret' } });
  const { syncNow, syncSnapshot } = await import('./service');
  await syncNow('upload');
  expect(syncSnapshot().message).toBe('Unable to read authentication. Sign in again.');
  mocks.getSession.mockResolvedValueOnce({ data: { session: { user: { is_anonymous: true } } } });
  await syncNow('upload');
  expect(syncSnapshot().message).toContain('Email/password authentication is required');
  expect(mocks.connect).not.toHaveBeenCalled();
});
it('does not echo validation values, dictionary keys or a secondary state-read failure', async () => {
  mocks.connect.mockRejectedValue(
    new ZodError([
      {
        code: 'custom',
        path: ['words', 2, 'private dictionary key'],
        message: 'private vocabulary',
      },
    ]),
  );
  mocks.state.mockRejectedValueOnce(new Error('secondary read failure'));
  const { syncNow, syncSnapshot } = await import('./service');
  await syncNow('upload');
  expect(syncSnapshot().message).toContain('Backup validation failed');
  expect(syncSnapshot().message).not.toMatch(/private|secondary/);
});

describe('automatic retries (A38)', () => {
  const connected = () => mocks.state.mockResolvedValue({ owner: 'owner', base: 'base' });
  // Imported after resetModules so the class is the one the service module sees.
  let transient: (kind?: RetryKind, retryAfterMs?: number) => Error;
  beforeEach(async () => {
    const { RetryableSyncError } = await import('./errors');
    transient = (kind = 'network', retryAfterMs) =>
      new RetryableSyncError(`transient ${kind}`, kind, retryAfterMs);
  });
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0.5); // No jitter: exactly 1, 2 and 4 s.
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('retries a transient failure while keeping the diagnostic, then clears it on success', async () => {
    connected();
    mocks.sync.mockRejectedValueOnce(transient()).mockResolvedValue(undefined);
    const { syncNow, syncSnapshot } = await import('./service');
    await syncNow();
    expect(syncSnapshot()).toMatchObject({ phase: 'failed', message: 'transient network' });
    await vi.advanceTimersByTimeAsync(999);
    expect(mocks.sync).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(mocks.sync).toHaveBeenCalledTimes(2);
    expect(syncSnapshot()).toMatchObject({ phase: 'synced', message: '', retryable: false });
  });

  it('uses 1, 2 and 4 s, then the ordinary cadence; background checks are never blocked', async () => {
    connected();
    mocks.sync.mockRejectedValue(transient('local-edit'));
    const { syncNow } = await import('./service');
    await syncNow();
    for (const [delay, calls] of [
      [1000, 2],
      [2000, 3],
      [4000, 4],
    ] as const) {
      await vi.advanceTimersByTimeAsync(delay - 1);
      expect(mocks.sync).toHaveBeenCalledTimes(calls - 1);
      await vi.advanceTimersByTimeAsync(1);
      expect(mocks.sync).toHaveBeenCalledTimes(calls);
    }
    await vi.advanceTimersByTimeAsync(60000);
    expect(mocks.sync).toHaveBeenCalledTimes(4);
    // The failure is not sticky: the next background check (cadence, online, focus) runs.
    mocks.sync.mockResolvedValue(undefined);
    await syncNow();
    expect(mocks.sync).toHaveBeenCalledTimes(5);
  });

  it('honours Retry-After only up to the foreground cadence', async () => {
    connected();
    mocks.sync
      .mockRejectedValueOnce(transient('server', 12000))
      .mockRejectedValueOnce(transient('server', 3_600_000))
      .mockResolvedValue(undefined);
    const { syncNow } = await import('./service');
    await syncNow();
    await vi.advanceTimersByTimeAsync(11999);
    expect(mocks.sync).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(mocks.sync).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(30000);
    expect(mocks.sync).toHaveBeenCalledTimes(3);
  });

  it('never repeats a confirmation action and keeps its failure for review', async () => {
    mocks.connect.mockRejectedValue(transient('contention'));
    const { syncNow, syncSnapshot } = await import('./service');
    await syncNow('upload', { owner: 'owner', library: 'base' });
    await vi.advanceTimersByTimeAsync(60000);
    expect(mocks.connect).toHaveBeenCalledTimes(1);
    await syncNow();
    expect(mocks.sync).not.toHaveBeenCalled();
    expect(syncSnapshot()).toMatchObject({ phase: 'failed', retryable: false });
  });

  // v0.16.3 (issue #14): the global alert flashed while an automatic retry was about to succeed.
  it('raises attention for a transient failure only once its retries are exhausted', async () => {
    connected();
    mocks.sync.mockRejectedValue(transient('server'));
    const { syncNow, syncSnapshot } = await import('./service');
    await syncNow();
    expect(syncSnapshot()).toMatchObject({ phase: 'failed', retryable: true, attention: false });
    await vi.advanceTimersByTimeAsync(1000 + 2000);
    expect(syncSnapshot().attention).toBe(false);
    await vi.advanceTimersByTimeAsync(4000);
    expect(mocks.sync).toHaveBeenCalledTimes(4);
    expect(syncSnapshot()).toMatchObject({ phase: 'failed', retryable: true, attention: true });
    // A later attempt keeps the persistent failure visible while it runs, then clears it.
    let finish!: () => void;
    mocks.sync.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)));
    const running = syncNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(syncSnapshot()).toMatchObject({ phase: 'syncing', attention: true });
    finish();
    await running;
    expect(syncSnapshot()).toMatchObject({ phase: 'synced', attention: false, message: '' });
  });

  it('never raises attention for local edits during a synchronization', async () => {
    connected();
    mocks.sync.mockRejectedValue(transient('local-edit'));
    const { syncNow, syncSnapshot } = await import('./service');
    await syncNow();
    await vi.advanceTimersByTimeAsync(60000);
    expect(mocks.sync).toHaveBeenCalledTimes(4);
    expect(syncSnapshot()).toMatchObject({ phase: 'failed', retryable: true, attention: false });
    // Answers saved meanwhile are still pending and the next check delivers them.
    mocks.sync.mockResolvedValue(undefined);
    await syncNow();
    expect(syncSnapshot()).toMatchObject({ phase: 'synced', attention: false });
  });

  it('keeps terminal failures and conflicts actionable at once', async () => {
    connected();
    mocks.sync.mockRejectedValueOnce(new Error('Update Kotoba before synchronizing.'));
    const { syncNow, syncSnapshot } = await import('./service');
    await syncNow('retry');
    expect(syncSnapshot()).toMatchObject({ phase: 'failed', retryable: false, attention: true });
    mocks.state.mockResolvedValue({ owner: 'owner', base: 'base', conflict: { revision: 2 } });
    mocks.sync.mockRejectedValueOnce(transient('contention'));
    await syncNow('retry');
    expect(syncSnapshot().phase).toBe('conflict');
  });

  it('retries a token refresh that could not reach the server for the bound account', async () => {
    connected();
    const { AuthRetryableFetchError } = await import('@supabase/supabase-js');
    mocks.getSession
      .mockResolvedValueOnce({
        data: { session: null },
        error: new AuthRetryableFetchError('Failed to fetch', 0),
      })
      .mockResolvedValue(authenticated());
    mocks.sync.mockResolvedValue(undefined);
    const { syncNow, syncSnapshot } = await import('./service');
    await syncNow();
    expect(syncSnapshot()).toMatchObject({ phase: 'failed', retryable: true, attention: false });
    expect(syncSnapshot().message).toContain('Authentication could not be refreshed');
    await vi.advanceTimersByTimeAsync(1000);
    expect(syncSnapshot()).toMatchObject({ phase: 'synced', attention: false });
    // A refused refresh is still a terminal sign-in problem.
    mocks.getSession.mockResolvedValueOnce({
      data: { session: null },
      error: { message: 'Invalid Refresh Token' },
    });
    await syncNow();
    expect(syncSnapshot()).toMatchObject({
      phase: 'failed',
      retryable: false,
      attention: true,
      message: 'Unable to read authentication. Sign in again.',
    });
  });

  it('drops one account’s schedule and diagnostic when another account signs in', async () => {
    connected();
    mocks.sync.mockRejectedValueOnce(transient()).mockResolvedValue(undefined);
    const { syncNow, syncSnapshot } = await import('./service');
    await syncNow();
    const switched = authenticated();
    switched.data.session.user.id = 'other';
    mocks.getSession.mockResolvedValue(switched);
    mocks.state.mockResolvedValue({ owner: 'other', base: 'base' });
    await syncNow();
    expect(syncSnapshot()).toMatchObject({ owner: 'other', phase: 'synced', message: '' });
    await vi.advanceTimersByTimeAsync(60000);
    expect(mocks.sync).toHaveBeenCalledTimes(2);
  });
});
it('an explicit Sync now asks for a complete local read; background checks may skip it (A15)', async () => {
  mocks.state.mockResolvedValue({ owner: 'owner', revision: 1, base: 'base' });
  const { syncNow } = await import('./service');
  await syncNow('retry');
  await syncNow();
  expect(mocks.sync.mock.calls).toEqual([[true], [false]]);
});

describe('waiting is bounded (v0.17.7)', () => {
  it('gives up a lock another window keeps, and tries again', async () => {
    vi.useFakeTimers();
    try {
      let asked = 0;
      vi.stubGlobal('navigator', {
        onLine: true,
        locks: {
          request: (_name: string, { signal }: { signal: AbortSignal }, work: () => unknown) =>
            asked++
              ? Promise.resolve(work())
              : new Promise((_resolve, reject) => {
                  signal.addEventListener('abort', () => reject(signal.reason as Error));
                }),
        },
      });
      const { syncNow, syncSnapshot } = await import('./service');
      const waiting = syncNow();
      await vi.advanceTimersByTimeAsync(6 * 60_000);
      await waiting;
      expect(syncSnapshot()).toMatchObject({ phase: 'failed' });
      expect(syncSnapshot().message).toContain('Another Kotoba window');
      expect(mocks.sync).not.toHaveBeenCalled();
      await syncNow('retry');
      expect(mocks.sync).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
  it('does not wait forever for a sign-in that never answers', async () => {
    vi.useFakeTimers();
    try {
      mocks.getSession.mockReturnValueOnce(new Promise(() => {}));
      const { syncNow, syncSnapshot } = await import('./service');
      const waiting = syncNow();
      await vi.advanceTimersByTimeAsync(100_000);
      await waiting;
      expect(syncSnapshot().message).toContain('sign-in could not be read');
    } finally {
      vi.useRealTimers();
    }
  });
});

it('sends a very long session less often while it goes on (issue #27 phase 4)', async () => {
  const { studySpacing } = await import('./service');
  expect([0, 10, 100].map(studySpacing)).toEqual([12_000, 12_000, 12_000]);
  expect(studySpacing(250)).toBe(30_000);
  expect(studySpacing(5000)).toBe(60_000);
});
