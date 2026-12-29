import { ZodError } from 'zod';
import { changesSince } from '../db/changes';
import { RetryableSyncError, type RetryKind } from './errors';
import { runSyncJob, syncSummary, type SyncJob, type SyncProgress, type SyncSummary } from './job';
import { RecoveryCapacityError } from './recovery';
import { readSession } from './session';
import { setSyncLimit } from './snapshot';

export type WireError =
  | { kind: 'retryable'; message: string; retry: RetryKind; after?: number }
  | { kind: 'capacity' }
  | { kind: 'validation'; issues: { code: string; path: (string | number)[] }[] }
  | { kind: 'error'; message: string };
export type ToWorker =
  { type: 'job'; id: number; job: SyncJob } | { type: 'answer'; id: number; value: unknown };
export type ToPage =
  | { type: 'ready' }
  /** Sent regularly while a job runs, so silence means that the worker stopped. */
  | { type: 'alive' }
  | { type: 'stage'; id: number; stage: string }
  | { type: 'current'; id: number }
  | ({ type: 'ask'; id: number } & ({ ask: 'session' } | { ask: 'changes'; since: number }))
  | { type: 'done'; id: number; summary: SyncSummary; limit: number }
  | { type: 'failed'; id: number; error: WireError; summary?: SyncSummary };

/** A failed job, with the stored state it left when that could be read. */
export class SyncJobError extends Error {
  constructor(
    readonly reason: unknown,
    readonly summary?: SyncSummary,
  ) {
    super('Synchronization job failed.');
  }
}
function unwire(error: WireError): unknown {
  if (error.kind === 'retryable')
    return new RetryableSyncError(error.message, error.retry, error.after);
  if (error.kind === 'capacity') return new RecoveryCapacityError();
  if (error.kind === 'validation')
    return new ZodError(error.issues.map((issue) => ({ ...issue, message: '' })) as never);
  return error.message ? new Error(error.message) : undefined;
}

/** Only the identity and token leave the client; the refresh secret never does. */
async function sessionAnswer() {
  const { data, error } = await readSession();
  const session = data?.session;
  return {
    data: {
      session: session
        ? {
            access_token: session.access_token,
            user: { id: session.user.id, is_anonymous: session.user.is_anonymous },
          }
        : null,
    },
    // The client's error class is recognized by these fields (`checkRefresh`).
    error: error
      ? {
          __isAuthError: (error as { __isAuthError?: boolean }).__isAuthError,
          name: (error as Error).name,
        }
      : null,
  };
}

type Running = {
  progress: SyncProgress;
  resolve: (summary: SyncSummary) => void;
  reject: (error: unknown) => void;
};
/**
 * How long each side of a job may stay silent (v0.17.7). Checks are counted, not measured by the
 * clock: a phone that suspends the page suspends the count too, so waking up is never mistaken
 * for a worker that stopped.
 */
export const WATCH = {
  everyMs: 5000,
  /** Loading the worker and opening its database connection. */
  startMs: 30_000,
  /** No sign of life at all: the worker is gone or in an endless computation. */
  silentMs: 60_000,
  /** Alive, but no step, request or question: a lost message or a transaction that never ends. */
  stalledMs: 5 * 60_000,
  /** Failures in a row after which the page synchronizes itself, and for how long. */
  failures: 2,
  restMs: 10 * 60_000,
};
const interrupted = (message = 'Synchronization was interrupted.') =>
  // Every step is recorded before it is sent (A39), so the next attempt simply continues.
  new RetryableSyncError(`${message} Retrying; local data is preserved.`, 'server');

/** Calls `expired` once the last `seen` is `limitMs` of awake time ago. */
function watch(limits: { limitMs: () => number; expired: () => void }) {
  let ticks = 0;
  const timer = setInterval(() => {
    if (++ticks * WATCH.everyMs >= limits.limitMs()) {
      clearInterval(timer);
      limits.expired();
    }
  }, WATCH.everyMs);
  return { seen: () => (ticks = 0), stop: () => clearInterval(timer) };
}

type Connection = {
  worker: Worker;
  ready: Promise<void>;
  /** Ends the worker and fails whatever it was doing. */
  fail: (error?: unknown) => void;
  running: Map<number, Running & { seen: (progress: boolean) => void }>;
};
let connection: Connection | undefined;
const supported = () => typeof Worker !== 'undefined' && typeof document !== 'undefined';
let failures = 0;
let restingUntil = 0;
let jobs = 0;
const nothing = () => {};

function connect(): Connection {
  const running: Connection['running'] = new Map();
  const worker = new Worker(new URL('./sync.worker.ts', import.meta.url), {
    type: 'module',
    name: 'kotoba-sync',
  });
  let started!: () => void;
  let refused!: (error: unknown) => void;
  const ready = new Promise<void>((resolve, reject) => {
    started = resolve;
    refused = reject;
  });
  ready.catch(nothing);
  const starting = watch({ limitMs: () => WATCH.startMs, expired: () => fail() });
  function fail(error: unknown = interrupted()) {
    starting.stop();
    // Terminating it ends its transactions and its requests: nothing it does can follow.
    worker.terminate();
    if (connection === created) {
      connection = undefined;
      if (++failures >= WATCH.failures) {
        failures = 0;
        restingUntil = Date.now() + WATCH.restMs;
      }
    }
    refused(error);
    for (const job of running.values()) job.reject(error);
    running.clear();
  }
  worker.onerror = () => fail();
  worker.onmessageerror = () => fail();
  worker.onmessage = ({ data }: MessageEvent<ToPage>) => {
    for (const job of running.values()) job.seen(data.type !== 'alive');
    if (data.type === 'alive') return;
    if (data.type === 'ready') {
      starting.stop();
      return started();
    }
    if (data.type === 'ask') {
      const answer = (value: unknown) =>
        worker.postMessage({ type: 'answer', id: data.id, value } satisfies ToWorker);
      if (data.ask === 'changes') answer(changesSince(data.since));
      else
        void sessionAnswer().then(answer, () =>
          answer({ data: { session: null }, error: { name: 'Error' } }),
        );
      return;
    }
    const job = running.get(data.id);
    if (!job) return;
    if (data.type === 'stage') job.progress.stage(data.stage);
    else if (data.type === 'current') job.progress.current();
    else {
      running.delete(data.id);
      failures = 0;
      if (data.type === 'failed') job.reject(new SyncJobError(unwire(data.error), data.summary));
      else {
        setSyncLimit(data.limit);
        job.resolve(data.summary);
      }
    }
  };
  const created: Connection = { worker, ready, fail, running };
  return created;
}

async function inWorker(job: SyncJob, progress: SyncProgress): Promise<SyncSummary> {
  const { worker, ready, fail, running } = (connection ??= connect());
  await ready;
  const id = ++jobs;
  let silent: ReturnType<typeof watch> | undefined;
  let stalled: ReturnType<typeof watch> | undefined;
  try {
    return await new Promise<SyncSummary>((resolve, reject) => {
      const expired = () => fail(interrupted('Synchronization stopped responding.'));
      silent = watch({ limitMs: () => WATCH.silentMs, expired });
      stalled = watch({ limitMs: () => WATCH.stalledMs, expired });
      running.set(id, {
        progress,
        resolve,
        reject,
        seen: (moved) => {
          silent!.seen();
          if (moved) stalled!.seen();
        },
      });
      worker.postMessage({ type: 'job', id, job } satisfies ToWorker);
    });
  } finally {
    silent?.stop();
    stalled?.stop();
  }
}

/**
 * The page's own synchronization cannot be ended from outside. One that stops moving is given
 * up: should it ever continue, its next step finds that out and ends it, and until then every
 * write it could still make is checked against the state another one left.
 */
async function inPage(job: SyncJob, progress: SyncProgress): Promise<SyncSummary> {
  let abandoned = false;
  let give!: (error: unknown) => void;
  const stopped = new Promise<never>((_resolve, reject) => {
    give = reject;
  });
  stopped.catch(nothing);
  const stalled = watch({
    limitMs: () => WATCH.stalledMs,
    expired: () => {
      abandoned = true;
      give(interrupted('Synchronization stopped responding.'));
    },
  });
  const step = <T>(report: T) => {
    if (abandoned) throw interrupted();
    stalled.seen();
    return report;
  };
  try {
    return await Promise.race([
      runSyncJob(job, {
        stage: (stage) => step(progress).stage(stage),
        current: () => step(progress).current(),
      }),
      stopped,
    ]);
  } finally {
    stalled.stop();
  }
}

/** One synchronization, in the worker while that works, otherwise in the page. */
export async function executeSync(job: SyncJob, progress: SyncProgress): Promise<SyncSummary> {
  if (!supported() || Date.now() < restingUntil) return inPage(job, progress);
  try {
    connection ??= connect();
    await connection.ready;
  } catch {
    // It never started, so the job did not either.
    return inPage(job, progress);
  }
  return inWorker(job, progress);
}
export { syncSummary };
