import { beforeEach, expect, it, vi } from 'vitest';
import { starterWords } from '../domain/starter';
import type { Backup } from '../transfer/files';

const mocks = vi.hoisted(() => ({ getSession: vi.fn(), read: vi.fn(), rpc: vi.fn() }));
vi.mock('./client', () => ({
  cloud: {
    auth: { getSession: mocks.getSession },
    from: () => ({ select: () => ({ maybeSingle: mocks.read }) }),
    rpc: mocks.rpc,
  },
}));
const session = (id: string) => ({ data: { session: { user: { id } } }, error: null });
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
  await expect(createTransport('original').push(0, snapshot('original'))).rejects.toThrow(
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
it('explains a missing v0.12.0 RPC without echoing response content', async () => {
  const { createTransport } = await import('./transport');
  mocks.getSession.mockResolvedValue(session('owner'));
  mocks.rpc.mockResolvedValue({
    error: { code: 'PGRST202', message: 'private content', details: 'token' },
  });
  await expect(createTransport('owner').push(0, snapshot('owner'))).rejects.toThrow(
    /^Apply the Kotoba v0.12.0 Supabase migration before syncing. Local data is preserved.$/,
  );
});
