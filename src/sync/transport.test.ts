import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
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
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
/** The last upload with its JSON text decoded; the hash must be the SHA-256 of that text. */
function lastUpload() {
  const [name, args] = mocks.rpc.mock.lastCall as [string, Record<string, unknown>];
  const text = args.payload_text as string;
  expect(args.content_hash).toBe(sha256(text));
  return {
    ...args,
    name,
    content_hash: text && sha256(text),
    payload: JSON.parse(text) as unknown,
  };
}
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
it('explains a missing v0.14.7 RPC without echoing response content', async () => {
  const { createTransport } = await import('./transport');
  mocks.getSession.mockResolvedValue(session('owner'));
  mocks.rpc.mockResolvedValue({
    error: { code: 'PGRST202', message: 'private content', details: 'token' },
  });
  await expect(createTransport('owner').push(0, snapshot('owner'), null)).rejects.toThrow(
    /^Apply the Kotoba v0.14.7 Supabase migration before syncing. Local data is preserved.$/,
  );
});
it('sends deltas only within the acknowledged generation and replacements as full snapshots (A37)', async () => {
  const { createTransport } = await import('./transport');
  mocks.getSession.mockResolvedValue(session('owner'));
  const stored = { ...snapshot('owner'), version: 16 } as Backup;
  mocks.read
    .mockResolvedValueOnce({ data: { revision: 3 } })
    .mockResolvedValueOnce({ data: { revision: 3, snapshot: stored } });
  mocks.rpc.mockResolvedValue({ data: 4, error: null });
  const transport = createTransport('owner');
  await transport.pull();
  const edited = { ...stored, words: [{ ...stored.words[0], notes: 'edited' }] };
  await transport.push(3, edited, null);
  expect(lastUpload()).toEqual({
    name: 'save_learning_snapshot_v16',
    expected_revision: 3,
    payload_text: expect.any(String),
    payload: expect.objectContaining({ format: 'kotoba-delta' }),
    expected_generation: null,
    replace_generation: false,
    operation_id: null,
    content_hash: expect.any(String),
  });
  const replaced = {
    ...edited,
    metadata: [{ key: 'study-time-generation', value: 'fresh' }],
  };
  mocks.rpc.mockResolvedValue({ data: 5, error: null });
  await transport.push(4, replaced, null);
  expect(lastUpload()).toEqual({
    name: 'save_learning_snapshot_v16',
    expected_revision: 4,
    payload_text: expect.any(String),
    payload: replaced,
    expected_generation: null,
    replace_generation: true,
    operation_id: null,
    content_hash: expect.any(String),
  });
  // Later ordinary edits are deltas against the replacement, naming its generation.
  mocks.rpc.mockResolvedValue({ data: 6, error: null });
  await transport.push(5, { ...replaced, packs: [] }, 'fresh');
  expect(lastUpload()).toMatchObject({
    payload: { format: 'kotoba-delta' },
    expected_generation: 'fresh',
    replace_generation: false,
  });
});
it.each([12, 13, 14, 15])(
  'adopts format 16 with a full snapshot when the stored library is format %i',
  async (version) => {
    const { createTransport } = await import('./transport');
    mocks.getSession.mockResolvedValue(session('owner'));
    const stored = { ...snapshot('owner'), version } as Backup;
    mocks.read
      .mockResolvedValueOnce({ data: { revision: 2 } })
      .mockResolvedValueOnce({ data: { revision: 2, snapshot: stored } });
    mocks.rpc.mockResolvedValue({ data: 3, error: null });
    const transport = createTransport('owner');
    await transport.pull();
    const local = { ...stored, version: 16 } as Backup;
    await transport.push(2, local, null);
    expect(lastUpload()).toMatchObject({
      name: 'save_learning_snapshot_v16',
      payload: local,
      replace_generation: false,
    });
  },
);
it('names the update when a writer barrier refuses this version (D11)', async () => {
  const { createTransport } = await import('./transport');
  mocks.getSession.mockResolvedValue(session('owner'));
  mocks.rpc.mockResolvedValue({
    error: { code: '0A000', message: 'Update Kotoba to v9.0.0 before synchronizing' },
    status: 400,
  });
  await expect(createTransport('owner').push(0, snapshot('owner'), null)).rejects.toThrow(
    /^Update Kotoba before synchronizing. Local data is preserved.$/,
  );
});
it('names the update when the account holds a newer format instead of reporting invalid data', async () => {
  const { createTransport } = await import('./transport');
  mocks.getSession.mockResolvedValue(session('owner'));
  mocks.read.mockResolvedValueOnce({ data: { revision: 4 } }).mockResolvedValueOnce({
    data: { revision: 4, snapshot: { ...snapshot('owner'), version: 17 } },
  });
  await expect(createTransport('owner').pull()).rejects.toThrow(
    /^Update Kotoba to open data saved by a newer version. Local data is preserved.$/,
  );
});
it('records the SHA-256 of the exact payload text before dispatching an operation (A39)', async () => {
  const { createTransport } = await import('./transport');
  mocks.getSession.mockResolvedValue(session('owner'));
  mocks.rpc.mockResolvedValue({ data: 1, error: null });
  const order: string[] = [];
  mocks.rpc.mockImplementation(async () => {
    order.push('dispatch');
    return { data: 1, error: null };
  });
  let recorded = '';
  const sent = snapshot('owner');
  await createTransport('owner').push(0, sent, null, {
    id: 'op',
    record: async (hash) => {
      order.push('record');
      recorded = hash;
    },
  });
  expect(order).toEqual(['record', 'dispatch']);
  const upload = lastUpload();
  expect(upload).toMatchObject({
    operation_id: 'op',
    payload: JSON.parse(JSON.stringify(sent)),
  });
  expect(recorded).toBe(upload.content_hash);
  // Nothing is sent when the pending write cannot be recorded first.
  mocks.rpc.mockClear();
  await expect(
    createTransport('owner').push(0, snapshot('owner'), null, {
      id: 'op-2',
      record: async () => {
        throw new Error('Storage full');
      },
    }),
  ).rejects.toThrow('Storage full');
  expect(mocks.rpc).not.toHaveBeenCalled();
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

describe('the first upload after a reload (AUD-02)', () => {
  // One word stamped once (A66): snapshots built in different milliseconds must not differ in
  // their timestamps, or an unchanged word would rightly be sent as changed.
  const word = starterWords()[0];
  const current = (ids: string[]): Backup => ({
    ...snapshot(ids[0]),
    version: 16,
    words: ids.map((id) => ({ ...word, id, packIds: [] })),
  });
  async function reloaded() {
    const { createTransport } = await import('./transport');
    const { content } = await import('./snapshot');
    mocks.getSession.mockResolvedValue(session('owner'));
    // The acknowledged revision is still the server's: nothing is downloaded or cached.
    mocks.read.mockResolvedValue({ data: { revision: 7 } });
    const transport = createTransport('owner');
    expect(await transport.pull(false, 7)).toEqual({ revision: 7, snapshot: null });
    expect(mocks.read).toHaveBeenCalledTimes(1);
    mocks.rpc.mockResolvedValue({ data: 8, error: null, status: 200 });
    return { transport, content };
  }

  it('builds a delta against the persisted acknowledged base', async () => {
    const { transport, content } = await reloaded();
    const base = current(['one', 'two']);
    // The changed snapshot is built a moment later (A66): word one is still unchanged.
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 5 });
    const changed = current(['one', 'three']);
    vi.useRealTimers();
    await transport.push(7, changed, null, undefined, {
      revision: 7,
      content: content(base),
      version: 16,
    });
    const sent = lastUpload() as Record<string, unknown>;
    expect(sent.payload).toEqual({
      format: 'kotoba-delta',
      tables: { words: { upsert: [changed.words[1]], remove: ['two'] } },
    });
    expect(sent.expected_revision).toBe(7);
    expect(sent.replace_generation).toBe(false);
  });

  it('sends a full snapshot when the version, revision or base is unknown, or the format changes', async () => {
    const { transport, content } = await reloaded();
    const base = current(['one']);
    const changed = current(['one', 'two']);
    for (const acknowledged of [
      undefined,
      { revision: 7, content: content(base) },
      { revision: 6, content: content(base), version: 16 },
      { revision: 7, content: '', version: 16 },
      // An account that still holds format 14 adopts format 16 through a full snapshot.
      { revision: 7, content: content(base), version: 14 },
    ]) {
      await transport.push(7, changed, null, undefined, acknowledged);
      expect((lastUpload().payload as Backup).format).toBe('kotoba');
    }
  });

  it('keeps study-time replacements full', async () => {
    const { transport, content } = await reloaded();
    const { freshGeneration } = await import('../study/generation');
    const base = current(['one']);
    const changed: Backup = { ...current(['one']), metadata: [freshGeneration()] };
    await transport.push(7, changed, null, undefined, {
      revision: 7,
      content: content(base),
      version: 16,
    });
    const sent = lastUpload() as Record<string, unknown>;
    expect((sent.payload as Backup).format).toBe('kotoba');
    expect(sent.replace_generation).toBe(true);
  });

  it('still downloads a changed remote revision', async () => {
    const { createTransport } = await import('./transport');
    mocks.getSession.mockResolvedValue(session('owner'));
    const remote = current(['remote']);
    mocks.read
      .mockResolvedValueOnce({ data: { revision: 9 } })
      .mockResolvedValueOnce({ data: { revision: 9, snapshot: remote }, error: null });
    const result = await createTransport('owner').pull(false, 7);
    expect(result.revision).toBe(9);
    expect(result.snapshot?.words.map((w) => w.id)).toEqual(['remote']);
  });
});
it('retries a lost refresh during a remote operation without sending or exposing data', async () => {
  const { AuthRetryableFetchError } = await import('@supabase/supabase-js');
  const { createTransport } = await import('./transport');
  const transport = createTransport('owner');
  mocks.getSession
    .mockResolvedValueOnce(session('owner'))
    .mockResolvedValueOnce({
      data: { session: null },
      error: new AuthRetryableFetchError('private detail', 0),
    })
    .mockResolvedValueOnce(session('owner'));
  await transport.verify!();
  const failure = await transport.push(0, snapshot('one'), null).catch((error) => error);
  expect(failure).toMatchObject({ kind: 'network' });
  expect(failure.message).not.toContain('private detail');
  expect(mocks.rpc).not.toHaveBeenCalled();
  mocks.rpc.mockResolvedValueOnce({ data: 1 });
  await expect(transport.push(0, snapshot('one'), null)).resolves.toBe(1);
});
