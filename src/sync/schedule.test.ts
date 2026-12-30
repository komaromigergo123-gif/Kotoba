import Dexie, { RangeSet } from 'dexie';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// When automatic synchronization runs (issue #27): every trigger over the same pending progress.
// The clock is simulated and nothing is sent; each run of `sync` is one exchange that would upload.
const mocks = vi.hoisted(() => ({
  sync: vi.fn(),
  active: [] as { id: string; questions: number }[],
}));
vi.mock('./client', () => ({
  cloud: {
    auth: {
      getSession: async () => ({
        data: { session: { user: { id: 'owner', email: 'test@example.test' } } },
        error: null,
      }),
      onAuthStateChange: () => undefined,
    },
  },
}));
vi.mock('./port', () => ({
  executeSync: mocks.sync,
  syncSummary: async () => undefined,
  SyncJobError: class extends Error {},
}));
vi.mock('./engine', () => ({
  activeQuestions: async (practiced: (id: string) => boolean = () => true) =>
    Math.max(0, ...mocks.active.filter(({ id }) => practiced(id)).map((s) => s.questions)),
  readBinding: async () => undefined,
}));
vi.mock('./snapshot', () => ({ portableTables: ['sessions', 'attempts', 'words', 'studyTime'] }));

const SECOND = 1000;
let listeners: Record<string, (() => void)[]>;
let page: { hidden: boolean };
let service: typeof import('./service');
const listen = (name: string, work: () => void) => (listeners[name] ??= []).push(work);
const fire = (name: string) => listeners[name]?.forEach((work) => work());
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
type Mutated = { fire: (parts: object) => void };
const change = (parts: object) =>
  (Dexie.on as unknown as { storagemutated: Mutated }).storagemutated.fire(parts);
const answer = (id: string) =>
  change({
    'idb://kotoba/sessions/': new RangeSet(id),
    'idb://kotoba/attempts/': new RangeSet(`${Math.random()}`),
  });
const state = { owner: 'owner', lastSuccess: '', pending: false, bytes: 1 };

beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers();
  listeners = {};
  page = { hidden: false };
  mocks.active = [];
  mocks.sync.mockReset().mockResolvedValue(state);
  vi.stubGlobal('navigator', {
    onLine: true,
    locks: { request: async (_: string, _options: unknown, work: () => unknown) => work() },
  });
  vi.stubGlobal('document', {
    get hidden() {
      return page.hidden;
    },
    addEventListener: listen,
  });
  vi.stubGlobal('window', { addEventListener: listen });
  service = await import('./service');
  service.startSync();
  await wait(0);
  // The exchange at the start.
  expect(mocks.sync).toHaveBeenCalledTimes(1);
  mocks.sync.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
/** Answers every `every` ms for `ms`, and counts the exchanges. */
async function practice(id: string, ms: number, every: number) {
  for (let at = 0; at < ms; at += every) {
    answer(id);
    await wait(every);
  }
  return mocks.sync.mock.calls.length;
}

it('sends a long session at most once a minute, whichever trigger would be due', async () => {
  mocks.active = [{ id: 'long', questions: 500 }];
  // Ten minutes with an answer every five seconds, over twenty runs of the regular check.
  const sent = await practice('long', 600 * SECOND, 5 * SECOND);
  expect(sent).toBeGreaterThanOrEqual(9);
  expect(sent).toBeLessThanOrEqual(10);
});
it('keeps the pace in proportion between 100 and 500 questions', async () => {
  mocks.active = [{ id: 'middle', questions: 200 }];
  const sent = await practice('middle', 240 * SECOND, 5 * SECOND);
  expect(sent).toBeGreaterThanOrEqual(9);
  expect(sent).toBeLessThanOrEqual(10);
});
it('sends an ordinary session about every 12 seconds as before', async () => {
  mocks.active = [{ id: 'short', questions: 20 }];
  const sent = await practice('short', 120 * SECOND, 5 * SECOND);
  expect(sent).toBeGreaterThanOrEqual(8);
  expect(sent).toBeLessThanOrEqual(14);
});
it('never puts progress off for good while answers follow each other without a pause', async () => {
  for (const [questions, minimum] of [
    [20, 5],
    [500, 2],
  ]) {
    mocks.sync.mockClear();
    mocks.active = [{ id: 'fast', questions }];
    expect(await practice('fast', 150 * SECOND, SECOND)).toBeGreaterThanOrEqual(minimum);
  }
});
it('sends a finished long session within seconds', async () => {
  mocks.active = [{ id: 'long', questions: 500 }];
  await practice('long', 100 * SECOND, 5 * SECOND);
  mocks.sync.mockClear();
  mocks.active = [];
  answer('long');
  await wait(12 * SECOND);
  expect(mocks.sync).toHaveBeenCalledTimes(1);
});
it('does not slow a short session down because a long one is paused', async () => {
  mocks.active = [
    { id: 'paused', questions: 500 },
    { id: 'short', questions: 10 },
  ];
  expect(await practice('short', 60 * SECOND, 5 * SECOND)).toBeGreaterThanOrEqual(4);
});
it('sends an edit during a long session at the usual pace', async () => {
  mocks.active = [{ id: 'long', questions: 500 }];
  answer('long');
  await wait(20 * SECOND);
  expect(mocks.sync).not.toHaveBeenCalled();
  change({ 'idb://kotoba/words/': new RangeSet('word') });
  answer('long');
  await wait(5 * SECOND);
  expect(mocks.sync).toHaveBeenCalledTimes(1);
});
it('sends what is waiting when the page is left, comes back or is online again', async () => {
  mocks.active = [{ id: 'long', questions: 500 }];
  for (const leave of [
    () => ((page.hidden = true), fire('visibilitychange')),
    () => ((page.hidden = false), fire('visibilitychange')),
    () => fire('online'),
    () => void service.syncNow('retry'),
  ]) {
    mocks.sync.mockClear();
    answer('long');
    await wait(SECOND);
    expect(mocks.sync).not.toHaveBeenCalled();
    leave();
    await wait(0);
    expect(mocks.sync).toHaveBeenCalledTimes(1);
  }
});
it('leaving during a running synchronization still sends what was answered meanwhile', async () => {
  mocks.active = [{ id: 'long', questions: 500 }];
  let finish!: (value: typeof state) => void;
  mocks.sync.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
  void service.syncNow();
  await wait(0);
  answer('long');
  page.hidden = true;
  fire('visibilitychange');
  await wait(0);
  expect(mocks.sync).toHaveBeenCalledTimes(1);
  finish(state);
  await wait(0);
  expect(mocks.sync).toHaveBeenCalledTimes(2);
  // Nothing is waiting any more: leaving again asks for nothing.
  fire('visibilitychange');
  await wait(60 * SECOND);
  expect(mocks.sync).toHaveBeenCalledTimes(2);
});
it('looks at the account every 30 seconds while nothing is waiting, not in the background', async () => {
  mocks.active = [{ id: 'long', questions: 500 }];
  await wait(120 * SECOND);
  expect(mocks.sync).toHaveBeenCalledTimes(4);
  page.hidden = true;
  await wait(120 * SECOND);
  expect(mocks.sync).toHaveBeenCalledTimes(4);
});
