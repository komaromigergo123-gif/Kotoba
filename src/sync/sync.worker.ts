/// <reference lib="webworker" />
import { ZodError } from 'zod';
import type { ChangeSet } from '../db/changes';
import { db } from '../db/database';
import { useLocalReader } from './engine';
import { RetryableSyncError } from './errors';
import { runSyncJob, syncSummary } from './job';
import { createLocalReader } from './localReader';
import type { ToPage, ToWorker, WireError } from './port';
import { RecoveryCapacityError } from './recovery';
import { useSessionSource, type SessionAnswer } from './session';
import { syncLimit } from './snapshot';

/**
 * Synchronization away from the page (v0.17.6). Reading, comparing, validating and storing the
 * library takes long enough on a phone to delay a tap, so it runs here with its own database
 * connection, as another tab would. The page keeps the sign-in, the schedule and the Web Lock;
 * it hands over a session per request, and nothing about the account is stored here.
 */
declare const self: DedicatedWorkerGlobalScope;
const post = (message: ToPage) => self.postMessage(message);

let asked = 0;
const waiting = new Map<number, (value: unknown) => void>();
const ask = <T>(question: { ask: 'session' } | { ask: 'changes'; since: number }) =>
  new Promise<T>((resolve) => {
    const id = ++asked;
    waiting.set(id, resolve as (value: unknown) => void);
    post({ type: 'ask', id, ...question });
  });

useSessionSource(() => ask<SessionAnswer>({ ask: 'session' }));
useLocalReader(createLocalReader((since) => ask<ChangeSet>({ ask: 'changes', since })));

function wire(error: unknown): WireError {
  if (error instanceof RetryableSyncError)
    return {
      kind: 'retryable',
      message: error.message,
      retry: error.kind,
      after: error.retryAfterMs,
    };
  if (error instanceof RecoveryCapacityError) return { kind: 'capacity' };
  if (error instanceof ZodError)
    // Positions and codes only: messages and values could repeat what the learner saved.
    return {
      kind: 'validation',
      issues: error.issues.map(({ code, path }) => ({
        code,
        path: path.map((part) => (typeof part === 'symbol' ? '' : part)),
      })),
    };
  return { kind: 'error', message: error instanceof Error ? error.message : '' };
}
self.onmessage = async ({ data }: MessageEvent<ToWorker>) => {
  if (data.type === 'answer') {
    waiting.get(data.id)?.(data.value);
    waiting.delete(data.id);
    return;
  }
  const { id, job } = data;
  const pulse = setInterval(() => post({ type: 'alive' }), 2000);
  try {
    if (!db.isOpen()) await db.open();
    const summary = await runSyncJob(job, {
      stage: (stage) => post({ type: 'stage', id, stage }),
      current: () => post({ type: 'current', id }),
    });
    post({ type: 'done', id, summary, limit: syncLimit() });
  } catch (error) {
    post({
      type: 'failed',
      id,
      error: wire(error),
      summary: await syncSummary().catch(() => undefined),
    });
  } finally {
    clearInterval(pulse);
  }
};
post({ type: 'ready' });
