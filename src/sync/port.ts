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
let worker: Worker | undefined;
/** The worker could not start or stopped; the page then synchronizes itself as before v0.17.6. */
let unavailable = typeof Worker === 'undefined' || typeof document === 'undefined';
let jobs = 0;
const running = new Map<number, Running>();
let started: Promise<boolean> | undefined;

function start() {
  started ??= new Promise<boolean>((resolve) => {
    const failed = () => {
      unavailable = true;
      worker?.terminate();
      worker = undefined;
      resolve(false);
      // Every step is recorded before it is sent (A39), so the next attempt simply continues.
      for (const job of running.values())
        job.reject(
          new RetryableSyncError(
            'Synchronization was interrupted. Retrying; local data is preserved.',
            'local-edit',
          ),
        );
      running.clear();
    };
    try {
      const created = new Worker(new URL('./sync.worker.ts', import.meta.url), {
        type: 'module',
        name: 'kotoba-sync',
      });
      worker = created;
      created.onerror = failed;
      created.onmessage = ({ data }: MessageEvent<ToPage>) => {
        if (data.type === 'ready') return resolve(true);
        if (data.type === 'ask') {
          const answer = (value: unknown) =>
            created.postMessage({ type: 'answer', id: data.id, value } satisfies ToWorker);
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
          if (data.type === 'failed')
            job.reject(new SyncJobError(unwire(data.error), data.summary));
          else {
            setSyncLimit(data.limit);
            job.resolve(data.summary);
          }
        }
      };
    } catch {
      failed();
    }
  });
  return started;
}

export async function executeSync(job: SyncJob, progress: SyncProgress): Promise<SyncSummary> {
  if (!unavailable && (await start()))
    return new Promise((resolve, reject) => {
      const id = ++jobs;
      running.set(id, { progress, resolve, reject });
      worker!.postMessage({ type: 'job', id, job } satisfies ToWorker);
    });
  return runSyncJob(job, progress);
}
export { syncSummary };
