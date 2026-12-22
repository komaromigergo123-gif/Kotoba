import Dexie from 'dexie';
import { cloud } from './client';
import { SyncEngine, hasPendingChanges, readSyncState } from './engine';
import { selectTransport } from './rowTransport';
import { portableTables } from './snapshot';
import { ZodError } from 'zod';
import { timed } from '../app/startup';
import { isAuthRetryableFetchError } from '@supabase/supabase-js';
import { RetryableSyncError, retryDelay } from './errors';
import { RecoveryCapacityError } from './recovery';
import type { Choices } from './merge';
import { createFreshness } from './freshness';

let status = {
  phase: 'disconnected',
  message: '',
  owner: '',
  email: '',
  lastSuccess: '',
  stage: '',
  /** A transient failure: background synchronization continues and the diagnostic stays. */
  retryable: false,
  /**
   * A failure the learner should see outside Account (v0.16.3): every terminal failure, and a
   * transient one only once its automatic retries are exhausted. It stays set through later
   * attempts until one succeeds, so a persistent failure never flickers. A local edit during a
   * synchronization never needs attention: the next attempt includes it.
   */
  attention: false,
  /**
   * Recovery storage is full (v0.16.5): synchronization is paused until the learner frees space
   * in the guided cleanup, which then retries. Set only by `RecoveryCapacityError`.
   */
  storageFull: false,
  /**
   * This device holds a library bound to the signed-in account (v0.16.6). Initial connection
   * and upload choices are offered only while it is false, never for an ordinary failure.
   */
  connected: false,
  /** Size of the last library this device exchanged with the account, for the early warning. */
  bytes: 0,
};
const listeners = new Set<() => void>();
function update(change: Partial<typeof status>) {
  status = { ...status, ...change };
  listeners.forEach((f) => f());
}
export const syncSnapshot = () => status;
export const subscribeSync = (f: () => void) => {
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
};
export function assertSyncAccount(actualOwner: string | undefined, expectedOwner: string) {
  if (actualOwner !== expectedOwner) throw new Error('Account changed. Review the action again.');
}

type SyncConfirmation = {
  owner: string;
  library?: string;
  conflictRevision?: number;
  choices?: Choices;
};
let running: Promise<void> | undefined;
/** When the last synchronization that completed had started. */
let completedFrom = -Infinity;
const checks = createFreshness(async () => {
  if (!navigator.onLine) return 'released';
  // A device without a bound library has no other device's progress to wait for.
  if (!(await readSyncState())?.owner) return 'released';
  const from = Date.now();
  // One already running may have read the account before this check was needed.
  for (let i = 0; i < 2 && completedFrom < from; i++) await syncNow();
  if (completedFrom >= from) return 'fresh';
  return navigator.onLine && status.phase === 'failed' && status.retryable
    ? 'unreachable'
    : 'released';
});
/** A build without a synchronization service never waits for anything. */
export const freshness: typeof checks = cloud
  ? checks
  : { ...checks, returned: () => {}, active: () => {}, retry: () => {} };
/** One owner-scoped automatic retry schedule (A38); confirmation actions never retry. */
let retry: { owner: string; attempt: number; timer?: ReturnType<typeof setTimeout> } | undefined;
function clearRetry() {
  clearTimeout(retry?.timer);
  retry = undefined;
}
function scheduleRetry(owner: string, retryAfterMs?: number) {
  const attempt = retry?.owner === owner ? retry.attempt : 0;
  clearTimeout(retry?.timer);
  const delay = retryDelay(attempt, retryAfterMs);
  retry = {
    owner,
    attempt: attempt + 1,
    // After the schedule, the ordinary foreground cadence keeps trying.
    timer: delay === undefined ? undefined : setTimeout(() => void syncNow(), delay),
  };
}
export async function syncNow(
  action: 'sync' | 'retry' | 'connect' | 'upload' | 'local' | 'remote' | 'combine' = 'sync',
  confirmation?: SyncConfirmation,
) {
  if (!cloud) return;
  const client = cloud;
  if (running) {
    const previous = running;
    await previous;
    if (action === 'sync') return;
    return syncNow(action, confirmation);
  }
  // Background checks must not erase an unresolved explicit-action failure.
  if (action === 'sync' && status.phase === 'failed' && !status.retryable) return;
  let owner: string | undefined;
  const from = Date.now();
  running = (async () => {
    try {
      if (!navigator.onLine) {
        update({ phase: 'offline' });
        return;
      }
      if (!navigator.locks)
        throw new Error(
          'Safe synchronization requires browser Web Locks support. Update this browser.',
        );
      await navigator.locks.request('kotoba-sync', async () => {
        update({ stage: 'Checking authentication' });
        const {
          data: { session },
          error: authError,
        } = await timed('authentication', () => client.auth.getSession());
        // A token refresh that could not reach the server is a network failure, not an expired
        // sign-in (v0.16.3); a refused refresh still asks to sign in again.
        if (authError)
          throw isAuthRetryableFetchError(authError)
            ? new RetryableSyncError(
                'Authentication could not be refreshed. Retrying; local data is preserved.',
                'network',
              )
            : new Error('Unable to read authentication. Sign in again.');
        if (confirmation) assertSyncAccount(session?.user.id, confirmation.owner);
        if (!session) {
          clearRetry();
          update({
            phase: 'disconnected',
            owner: '',
            email: '',
            message: '',
            stage: '',
            retryable: false,
            attention: false,
            storageFull: false,
            connected: false,
          });
          return;
        }
        // Retries and their diagnostic belong to one account.
        if (retry && retry.owner !== session.user.id) clearRetry();
        if (session.user.is_anonymous || !session.user.email)
          throw new Error('Email/password authentication is required. Sign in with your email.');
        owner = session.user.id;
        update({
          owner: session.user.id,
          email: session.user.email,
          phase: 'syncing',
          // A retry keeps the last diagnostic visible until it succeeds.
          message: status.retryable && status.owner === session.user.id ? status.message : '',
        });
        const engine = new SyncEngine(
          await selectTransport(session.user.id),
          session.user.id,
          (stage) => update({ stage }),
        );
        if (action === 'connect' || action === 'upload')
          await engine.connect(action === 'upload', confirmation?.library);
        else if (action === 'local' || action === 'remote' || action === 'combine')
          await engine.resolve(
            action,
            confirmation?.conflictRevision,
            confirmation?.library,
            confirmation?.choices,
          );
        else await timed('background-sync', () => engine.sync(action === 'retry'));
        const state = await readSyncState();
        clearRetry();
        if (state?.owner !== session.user.id) {
          update({
            phase: 'migration',
            message: 'Connect this device to begin synchronization.',
            stage: '',
            retryable: false,
            attention: false,
            storageFull: false,
            connected: false,
          });
          return;
        }
        completedFrom = from;
        freshness.confirmed(from);
        const pending = await hasPendingChanges(state);
        update({
          phase: state.conflict ? 'conflict' : pending ? 'pending' : 'synced',
          lastSuccess: state.lastSuccess ?? '',
          stage: '',
          message: '',
          retryable: false,
          attention: false,
          storageFull: false,
          connected: true,
          bytes: state.bytes ?? 0,
        });
        if (pending && !state.conflict) setTimeout(() => void syncNow(), 2500);
      });
    } catch (error) {
      const state = await readSyncState().catch(() => undefined);
      // A failed token refresh happens before the account is read: retry for the bound account.
      const retryOwner =
        owner ?? (error instanceof RetryableSyncError ? state?.owner || undefined : undefined);
      const transient =
        error instanceof RetryableSyncError &&
        (action === 'sync' || action === 'retry') &&
        retryOwner !== undefined;
      if (transient) scheduleRetry(retryOwner!, error.retryAfterMs);
      update({
        phase: state?.conflict ? 'conflict' : 'failed',
        stage: '',
        retryable: transient,
        storageFull: error instanceof RecoveryCapacityError,
        connected: !!state?.owner && state.owner === (owner ?? status.owner),
        attention:
          !transient ||
          status.attention ||
          (error.kind !== 'local-edit' && retry?.timer === undefined),
        message:
          error instanceof ZodError
            ? `Backup validation failed: ${error.issues
                .slice(0, 5)
                .map((i) => {
                  const table = portableTables.find((name) => name === i.path[0]) ?? 'backup';
                  const indices = i.path
                    .filter((p) => typeof p === 'number')
                    .map((p) => `[${p}]`)
                    .join('');
                  return `${table}${indices} (${i.code})`;
                })
                .join(
                  '; ',
                )}. Export a backup and report these record positions; local data is preserved.`
            : error instanceof Error
              ? error.message
              : 'Synchronization failed. Local data is preserved. Retry in Settings.',
      });
    }
  })().finally(() => {
    running = undefined;
  });
  return running;
}
let started = false;
export function startSync() {
  if (started || !cloud) return;
  started = true;
  let timer: ReturnType<typeof setTimeout>;
  Dexie.on('storagemutated', (parts) => {
    if (
      !Object.keys(parts).some((key) =>
        portableTables.some((name) => name !== 'studyTime' && key.includes(`/${name}/`)),
      )
    )
      return;
    if (!['failed', 'migration', 'conflict', 'syncing'].includes(status.phase))
      update({ phase: navigator.onLine ? 'pending' : 'offline' });
    clearTimeout(timer);
    timer = setTimeout(() => void syncNow(), 2500);
  });
  window.addEventListener('online', () => {
    freshness.returned();
    void syncNow();
  });
  window.addEventListener('offline', () => {
    if (status.phase !== 'failed') update({ phase: 'offline' });
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    freshness.returned();
    void syncNow();
  });
  // A window in view all along, and a page restored by Back, come back without that event.
  const returned = () => {
    if (!document.hidden) freshness.returned();
  };
  window.addEventListener('focus', returned);
  window.addEventListener('pageshow', returned);
  cloud.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_OUT') {
      clearRetry();
      update({
        phase: 'disconnected',
        owner: '',
        email: '',
        message: '',
        stage: '',
        retryable: false,
        attention: false,
        connected: false,
      });
    }
    setTimeout(() => void syncNow(), 0);
  });
  setInterval(() => {
    if (!document.hidden) void syncNow();
  }, 30000);
  freshness.returned();
  void syncNow();
}
