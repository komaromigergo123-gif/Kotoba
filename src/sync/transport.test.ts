import { beforeEach, expect, it, vi } from 'vitest';
import { starterWords } from '../domain/starter';
import type { Backup } from '../backup/snapshot';

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  read: vi.fn(),
  rpc: vi.fn(),
  header: vi.fn(),
  retryAfter: vi.fn(),
}));
vi.mock('./client', () => ({
  cloud: {
    auth: { getSession: mocks.getSession },
    from: () => ({
      select: () => {
        const query = {
          eq: () => query,
          setHeader: (name: string, value: string) => {
            mocks.header(name, value);
            return query;
          },
          maybeSingle: mocks.read,
        };
        return query;
      },
    }),
    rpc: (...args: unknown[]) => ({
      setHeader: (name: string, value: string) => {
        mocks.header(name, value);
        return mocks.rpc(...args);
      },
    }),
  },
  takeRetryAfter: mocks.retryAfter,
}));
const session = (id: string, token = `token-${id}`) => ({
  data: { session: { user: { id }, access_token: token } },
  error: null,
});
const snapshot = (id: string): Backup => ({
  format: 'kotoba',
  version: 5,
  exportedAt: '',
  words: [{ ...starterWords()[0], id, packIds: [] }],
  packs: [],
  folders: [],
  examples: [],
  sessions: [],
  attempts: [],
  settings: [],
  metadata: [],
  packLearning: [],
  undoCheckpoints: [],
  corrections: [],
  studyTime: [],
});
beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
});
it('scopes cached revisions to their authenticated account', async () => {
  const { createTransport } = await import('./transport');
  mocks.getSession.mockResolvedValue(session('one'));
  mocks.read
    .mockResolvedValueOnce({ data: { revision: 1 } })
    .mockResolvedValueOnce({ data: { revision: 1, snapshot: snapshot('one') } });
  expect((await createTransport('one').pull()).snapshot?.words[0].id).toBe('one');
  mocks.getSession.mockResolvedValue(session('two'));
  mocks.read
    .mockResolvedValueOnce({ data: { revision: 1 } })
    .mockResolvedValueOnce({ data: { revision: 1, snapshot: snapshot('two') } });
  expect((await createTransport('two').pull()).snapshot?.words[0].id).toBe('two');
  expect(mocks.read).toHaveBeenCalledTimes(4);
});
it('rejects an account change before uploading local data', async () => {
  const { createTransport } = await import('./transport');
  mocks.getSession.mockResolvedValue(session('other'));
  await expect(createTransport('original').push(0, snapshot('original'), null)).rejects.toThrow(
    'Account changed',
  );
  expect(mocks.rpc).not.toHaveBeenCalled();
});
it('checks only revision metadata after reload when the acknowledged revision is unchanged', async () => {
  const { createTransport } = await import('./transport');
  mocks.getSession.mockResolvedValue(session('owner'));
  mocks.read.mockResolvedValue({ data: { revision: 7 } });
  expect(await createTransport('owner').pull(false, 7)).toEqual({ revision: 7, snapshot: null });
  expect(mocks.read).toHaveBeenCalledTimes(1);
});
it('downloads and validates changed revisions and explicit readback even with a known revision', async () => {
  const { createTransport } = await import('./transport');
  mocks.getSession.mockResolvedValue(session('owner'));
  mocks.read
    .mockResolvedValueOnce({ data: { revision: 8 } })
    .mockResolvedValueOnce({ data: { revision: 8, snapshot: snapshot('changed') } })
    .mockResolvedValueOnce({ data: { revision: 8 } })
    .mockResolvedValueOnce({ data: { revision: 8, snapshot: snapshot('verified') } });
  expect((await createTransport('owner').pull(false, 7)).snapshot?.words[0].id).toBe('changed');
  expect((await createTransport('owner').pull(true, 8)).snapshot?.words[0].id).toBe('verified');
  expect(mocks.read).toHaveBeenCalledTimes(4);
});
it('does not use another account acknowledgement to skip a download', async () => {
  const { createTransport } = await import('./transport');
  mocks.getSession.mockResolvedValue(session('other'));
  await expect(createTransport('owner').pull(false, 7)).rejects.toThrow('Account changed');
  expect(mocks.read).not.toHaveBeenCalled();
});
it('explains a missing v0.14.0 RPC without echoing response content', async () => {
  const { createTransport } = await import('./transport');
  mocks.getSession.mockResolvedValue(session('owner'));
  mocks.rpc.mockResolvedValue({
    error: { code: 'PGRST202', message: 'private content', details: 'token' },
  });
  await expect(createTransport('owner').push(0, snapshot('owner'), null)).rejects.toThrow(
    /^Apply the Kotoba v0.14.0 Supabase migration before syncing. Local data is preserved.$/,
  );
});
it('sends deltas only within the acknowledged generation and replacements as full snapshots (A37)', async () => {
  const { createTransport } = await import('./transport');
  mocks.getSession.mockResolvedValue(session('owner'));
  const stored = { ...snapshot('owner'), version: 13 } as Backup;
  mocks.read
    .mockResolvedValueOnce({ data: { revision: 3 } })
    .mockResolvedValueOnce({ data: { revision: 3, snapshot: stored } });
  mocks.rpc.mockResolvedValue({ data: 4, error: null });
  const transport = createTransport('owner');
  await transport.pull();
  const edited = { ...stored, words: [{ ...stored.words[0], notes: 'edited' }] };
  await transport.push(3, edited, null);
  expect(mocks.rpc).toHaveBeenLastCalledWith('save_learning_snapshot_v13', {
    expected_revision: 3,
    payload: expect.objectContaining({ format: 'kotoba-delta' }),
    expected_generation: null,
    replace_generation: false,
    operation_id: null,
    content_hash: null,
  });
  const replaced = {
    ...edited,
    metadata: [{ key: 'study-time-generation', value: 'fresh' }],
  };
  mocks.rpc.mockResolvedValue({ data: 5, error: null });
  await transport.push(4, replaced, null);
  expect(mocks.rpc).toHaveBeenLastCalledWith('save_learning_snapshot_v13', {
    expected_revision: 4,
    payload: replaced,
    expected_generation: null,
    replace_generation: true,
    operation_id: null,
    content_hash: null,
  });
  // Later ordinary edits are deltas against the replacement, naming its generation.
  mocks.rpc.mockResolvedValue({ data: 6, error: null });
  await transport.push(5, { ...replaced, packs: [] }, 'fresh');
  expect(mocks.rpc).toHaveBeenLastCalledWith(
    'save_learning_snapshot_v13',
    expect.objectContaining({
      payload: expect.objectContaining({ format: 'kotoba-delta' }),
      expected_generation: 'fresh',
      replace_generation: false,
    }),
  );
});
it('adopts format 13 with a full snapshot when the stored library is older', async () => {
  const { createTransport } = await import('./transport');
  mocks.getSession.mockResolvedValue(session('owner'));
  const stored = { ...snapshot('owner'), version: 12 } as Backup;
  mocks.read
    .mockResolvedValueOnce({ data: { revision: 2 } })
    .mockResolvedValueOnce({ data: { revision: 2, snapshot: stored } });
  mocks.rpc.mockResolvedValue({ data: 3, error: null });
  const transport = createTransport('owner');
  await transport.pull();
  const local = { ...stored, version: 13 } as Backup;
  await transport.push(2, local, null);
  expect(mocks.rpc).toHaveBeenLastCalledWith(
    'save_learning_snapshot_v13',
    expect.objectContaining({ payload: local, replace_generation: false }),
  );
});
it('pins each request to the token of the checked session (A39)', async () => {
  const { createTransport } = await import('./transport');
  mocks.getSession.mockResolvedValueOnce(session('owner', 'first'));
  mocks.getSession.mockResolvedValueOnce(session('owner', 'refreshed'));
  mocks.read
    .mockResolvedValueOnce({ data: { revision: 2 } })
    .mockResolvedValueOnce({ data: { revision: 2, snapshot: snapshot('owner') } });
  await createTransport('owner').pull();
  // A same-owner token refresh between operations is used for the next request only.
  expect(mocks.header.mock.calls).toEqual([
    ['Authorization', 'Bearer first'],
    ['Authorization', 'Bearer refreshed'],
  ]);
  mocks.getSession.mockResolvedValue(session('other'));
  await expect(createTransport('owner').verify!()).rejects.toThrow('Account changed');
});
it('classifies transient, contention and terminal failures (A38)', async () => {
  const { createTransport } = await import('./transport');
  const { RetryableSyncError } = await import('./errors');
  mocks.getSession.mockResolvedValue(session('owner'));
  const failure = async (status: number, code = '') => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { code, message: 'secret' }, status });
    return createTransport('owner')
      .push(0, snapshot('owner'), null)
      .catch((error: unknown) => error);
  };
  expect(await failure(0)).toMatchObject({ kind: 'network' });
  expect(await failure(409, '40001')).toMatchObject({ kind: 'contention' });
  mocks.retryAfter.mockReturnValueOnce(12000);
  expect(await failure(503)).toMatchObject({ kind: 'server', retryAfterMs: 12000 });
  for (const status of [408, 429, 500, 502, 504])
    expect(await failure(status)).toBeInstanceOf(RetryableSyncError);
  for (const [status, code] of [
    [400, 'P0001'],
    [401, 'PGRST301'],
    [403, '42501'],
  ] as const) {
    const error = await failure(status, code);
    expect(error).not.toBeInstanceOf(RetryableSyncError);
    expect(String(error)).not.toContain('secret');
  }
});
it('reads an operation receipt with the pinned credential (A39)', async () => {
  const { createTransport } = await import('./transport');
  mocks.getSession.mockResolvedValue(session('owner', 'pinned'));
  mocks.read.mockResolvedValueOnce({ data: { revision: 4, content_hash: 'a'.repeat(64) } });
  expect(await createTransport('owner').receipt!('op')).toEqual({
    revision: 4,
    hash: 'a'.repeat(64),
  });
  expect(mocks.header).toHaveBeenLastCalledWith('Authorization', 'Bearer pinned');
  mocks.read.mockResolvedValueOnce({ data: null, error: null });
  expect(await createTransport('owner').receipt!('missing')).toBeNull();
});
