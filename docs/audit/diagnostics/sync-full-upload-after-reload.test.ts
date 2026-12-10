// Audit diagnostic (2026-12-10): after a page load the transport has no cached remote snapshot, a
// matching revision skips the download, and the first upload of every app session is therefore a
// full snapshot rather than a delta. A45/D08 assumed full uploads happen only on first upload,
// adoption, study-time replacement, restore or a conflict resolution.
import { beforeEach, expect, it, vi } from 'vitest';
import { starterWords } from '../../../src/domain/starter';
import type { Backup } from '../../../src/backup/snapshot';

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  read: vi.fn(),
  rpc: vi.fn(),
}));
vi.mock('../../../src/sync/client', () => ({
  cloud: {
    auth: { getSession: mocks.getSession },
    from: () => ({
      select: () => {
        const query = { eq: () => query, setHeader: () => query, maybeSingle: mocks.read };
        return query;
      },
    }),
    rpc: (...args: unknown[]) => ({ setHeader: () => mocks.rpc(...args) }),
  },
  takeRetryAfter: () => undefined,
}));
const library = (words: number): Backup => ({
  format: 'kotoba',
  version: 15,
  exportedAt: new Date().toISOString(),
  words: starterWords()
    .slice(0, words)
    .map((w) => ({ ...w, packIds: [] })),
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
it('uploads a full snapshot for the first change after a reload, a delta only afterwards', async () => {
  const { createTransport } = await import('../../../src/sync/transport');
  mocks.getSession.mockResolvedValue({
    data: { session: { user: { id: 'owner' }, access_token: 't' } },
    error: null,
  });
  // Acknowledged revision 7 is still the server's revision: no snapshot is downloaded.
  mocks.read.mockResolvedValue({ data: { revision: 7 } });
  const transport = createTransport('owner');
  expect(await transport.pull(false, 7)).toEqual({ revision: 7, snapshot: null });
  mocks.rpc.mockResolvedValue({ data: 8, error: null, status: 200 });
  const changed = library(20);
  await transport.push(7, changed, null);
  const first = JSON.parse(mocks.rpc.mock.lastCall![1].payload_text);
  console.log(
    'first upload after reload:',
    first.format,
    'bytes',
    mocks.rpc.mock.lastCall![1].payload_text.length,
  );
  expect(first.format).toBe('kotoba'); // a full library, not 'kotoba-delta'
  // The next change in the same page is a delta against the just-sent snapshot.
  mocks.rpc.mockResolvedValue({ data: 9, error: null, status: 200 });
  await transport.push(8, { ...changed, words: changed.words.slice(0, 19) }, null);
  const second = JSON.parse(mocks.rpc.mock.lastCall![1].payload_text);
  console.log(
    'second upload:',
    second.format,
    'bytes',
    mocks.rpc.mock.lastCall![1].payload_text.length,
  );
  expect(second.format).toBe('kotoba-delta');
});
