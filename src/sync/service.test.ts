import { beforeEach, expect, it, vi } from 'vitest';
import { ZodError } from 'zod';

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  connect: vi.fn(),
  sync: vi.fn(),
  resolve: vi.fn(),
  state: vi.fn(),
}));
vi.mock('./client', () => ({ cloud: { auth: { getSession: mocks.getSession } } }));
vi.mock('./transport', () => ({ createTransport: () => ({}) }));
vi.mock('./engine', () => ({
  readSyncState: mocks.state,
  SyncEngine: class {
    connect = mocks.connect;
    sync = mocks.sync;
    resolve = mocks.resolve;
  },
}));
vi.mock('./snapshot', () => ({ portableTables: [], content: () => 'base' }));
vi.mock('../transfer/files', () => ({ createBackup: async () => ({}) }));
const authenticated = () => ({
  data: { session: { user: { id: 'owner', email: 'test@example.test' } } },
  error: null,
});
beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.stubGlobal('navigator', {
    onLine: true,
    locks: { request: async (_: string, work: () => unknown) => work() },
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
      request: async (_name: string, work: () => unknown) => {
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
