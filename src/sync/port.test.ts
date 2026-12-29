import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ToPage, ToWorker } from './port';

/** Failure injection for the synchronization worker (v0.17.7): a worker that obeys a script. */
class FakeWorker {
  static all: FakeWorker[] = [];
  static script: (worker: FakeWorker, message?: ToWorker) => void = () => {};
  onmessage?: (event: { data: ToPage }) => void;
  onerror?: () => void;
  onmessageerror?: () => void;
  terminated = false;
  received: ToWorker[] = [];
  constructor() {
    FakeWorker.all.push(this);
    queueMicrotask(() => FakeWorker.script(this));
  }
  say(data: ToPage) {
    if (!this.terminated) this.onmessage?.({ data });
  }
  postMessage(message: ToWorker) {
    this.received.push(message);
    if (!this.terminated) FakeWorker.script(this, message);
  }
  terminate() {
    this.terminated = true;
  }
}
const inPage = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock('./job', () => ({ runSyncJob: inPage.run, syncSummary: async () => ({}) }));
vi.mock('./session', () => ({
  readSession: async () => ({
    data: { session: { access_token: 't', user: { id: 'owner' }, refresh_token: 'secret' } },
    error: null,
  }),
}));
const summary = { conflict: false, pending: false };
const job = { owner: 'owner', action: 'sync' as const };
const progress = { stage: vi.fn(), current: vi.fn() };
const answering = (worker: FakeWorker, message?: ToWorker) => {
  if (!message) worker.say({ type: 'ready' });
  else if (message.type === 'job') worker.say({ type: 'done', id: message.id, summary, limit: 1 });
};
let port: typeof import('./port');
beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  vi.clearAllMocks();
  FakeWorker.all = [];
  vi.stubGlobal('Worker', FakeWorker);
  vi.stubGlobal('document', {});
  inPage.run.mockResolvedValue(summary);
  port = await import('./port');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const seconds = (n: number) => vi.advanceTimersByTimeAsync(n * 1000);
/** The outcome without leaving a rejection unhandled while time passes. */
const outcome = (work: Promise<unknown>) => {
  const state: { value?: unknown; error?: { kind?: string; message: string } } = {};
  work.then(
    (value) => (state.value = value),
    (error: Error) => (state.error = error),
  );
  return state;
};

it('one worker serves every synchronization', async () => {
  FakeWorker.script = answering;
  expect(await port.executeSync(job, progress)).toBe(summary);
  expect(await port.executeSync(job, progress)).toBe(summary);
  expect(FakeWorker.all).toHaveLength(1);
  expect(inPage.run).not.toHaveBeenCalled();
});
it('a worker that fails or never gets ready leaves the job to the page', async () => {
  FakeWorker.script = (worker, message) => !message && worker.onerror?.();
  expect(await port.executeSync(job, progress)).toBe(summary);
  expect(FakeWorker.all[0].terminated).toBe(true);
  FakeWorker.script = () => {};
  const late = outcome(port.executeSync(job, progress));
  await seconds(40);
  expect(late.value).toBe(summary);
  expect(FakeWorker.all[1].terminated).toBe(true);
  // Two failures in a row: the page takes over for a while, then the worker is tried again.
  await port.executeSync(job, progress);
  expect(FakeWorker.all).toHaveLength(2);
  expect(inPage.run).toHaveBeenCalledTimes(3);
  FakeWorker.script = answering;
  await seconds(601);
  await port.executeSync(job, progress);
  expect(FakeWorker.all).toHaveLength(3);
  expect(inPage.run).toHaveBeenCalledTimes(3);
});
it('a worker that falls silent is ended, and only then does another one start', async () => {
  FakeWorker.script = (worker, message) => !message && worker.say({ type: 'ready' });
  const first = outcome(port.executeSync(job, progress));
  await seconds(50);
  expect(first.error).toBeUndefined();
  await seconds(15);
  expect(first.error).toMatchObject({ kind: 'server' });
  expect(first.error!.message).toContain('stopped responding');
  expect(FakeWorker.all[0].terminated).toBe(true);
  FakeWorker.script = answering;
  expect(await port.executeSync(job, progress)).toBe(summary);
  expect(FakeWorker.all.filter((worker) => !worker.terminated)).toHaveLength(1);
});
it('a living worker without progress is ended too; slow progress is not', async () => {
  FakeWorker.script = (worker, message) => !message && worker.say({ type: 'ready' });
  const work = outcome(port.executeSync(job, progress));
  await seconds(1);
  const [worker] = FakeWorker.all;
  for (let minute = 0; minute < 20; minute++) {
    for (let i = 0; i < 30; i++) {
      worker.say({ type: 'alive' });
      await seconds(2);
    }
    if (minute < 12 && minute % 4 === 3) worker.say({ type: 'stage', id: 1, stage: 'Uploading' });
    if (minute === 15) expect(work.error).toBeUndefined();
  }
  expect(work.error!.message).toContain('stopped responding');
  expect(worker.terminated).toBe(true);
});
it('a suspended page does not count as silence', async () => {
  FakeWorker.script = (worker, message) => !message && worker.say({ type: 'ready' });
  const work = outcome(port.executeSync(job, progress));
  await seconds(10);
  // The clock moves an hour while no timer runs.
  vi.setSystemTime(Date.now() + 3_600_000);
  await seconds(10);
  expect(work.error).toBeUndefined();
  FakeWorker.all[0].say({ type: 'done', id: 1, summary, limit: 1 });
  await seconds(0);
  expect(work.value).toBe(summary);
});
it('a crash during a job is retryable, and a late message changes nothing', async () => {
  FakeWorker.script = (worker, message) => {
    if (!message) worker.say({ type: 'ready' });
    else worker.onerror?.();
  };
  const work = outcome(port.executeSync(job, progress));
  await seconds(1);
  expect(work.error).toMatchObject({ kind: 'server' });
  FakeWorker.all[0].onmessage?.({ data: { type: 'done', id: 1, summary, limit: 1 } });
  expect(work.value).toBeUndefined();
});
it('the worker receives the identity and token, never the refresh secret', async () => {
  FakeWorker.script = (worker, message) => {
    if (!message) worker.say({ type: 'ready' });
    else if (message.type === 'job') worker.say({ type: 'ask', id: 9, ask: 'session' });
    else worker.say({ type: 'done', id: 1, summary, limit: 1 });
  };
  await port.executeSync(job, progress);
  const answer = FakeWorker.all[0].received.find((message) => message.type === 'answer')!;
  expect(JSON.stringify(answer)).toContain('"access_token":"t"');
  expect(JSON.stringify(answer)).not.toContain('secret');
});
it('a page that synchronizes itself gives up what stopped moving, which then ends at its next step', async () => {
  vi.stubGlobal('Worker', undefined);
  let continues!: () => void;
  const later = vi.fn();
  inPage.run.mockImplementationOnce(async (_job, { stage }: typeof progress) => {
    stage('Reading');
    await new Promise<void>((resolve) => (continues = resolve));
    stage('Uploading');
    later();
  });
  const work = outcome(port.executeSync(job, progress));
  await seconds(299);
  expect(work.error).toBeUndefined();
  await seconds(10);
  expect(work.error!.message).toContain('stopped responding');
  continues();
  await seconds(1);
  expect(later).not.toHaveBeenCalled();
});
