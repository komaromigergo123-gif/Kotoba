import Dexie, { mergeRanges, RangeSet, rangesOverlap } from 'dexie';
import { cloud } from './client';
import { activeQuestions, readBinding } from './engine';
import type { SyncAction, SyncConfirmation } from './job';
import { executeSync, SyncJobError, syncSummary } from './port';
import { portableTables } from './snapshot';
import { ZodError } from 'zod';
import { timed } from '../app/startup';
import { duringSync } from '../diagnostics/speed';
import { checkRefresh, RetryableSyncError, retryDelay } from './errors';
import { RecoveryCapacityError } from './recovery';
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

/** Longer than one stalled synchronization of another window is allowed to take. */
const LOCK_WAIT_MS = 6 * 60_000;
let running: Promise<void> | undefined;
/** When the last synchronization that completed had started. */
let completedFrom = -Infinity;
const checks = createFreshness(async () => {
  if (!navigator.onLine) return 'released';
  // A device without a bound library has no other device's progress to wait for.
  if (!(await readBinding())) return 'released';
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
  : { ...checks, returned: () => {}, active: () => {} };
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
/** Reading the sign-in can wait for another window; it never holds synchronization forever. */
const SESSION_MS = 100_000;
function bounded<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([
    work,
    new Promise<never>((_resolve, reject) => {
      timer = setTimeout(
        () =>
          reject(
            new RetryableSyncError(
              'The sign-in could not be read in time. Retrying; local data is preserved.',
              'network',
            ),
          ),
        SESSION_MS,
      );
    }),
  ]).finally(() => clearTimeout(timer));
}
export async function syncNow(action: SyncAction = 'sync', confirmation?: SyncConfirmation) {
  if (!cloud) return;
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
  startedAt = from;
  clearTimeout(upload);
  upload = undefined;
  waitingSince = undefined;
  practiced = new RangeSet();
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
      // Another tab may hold the lock: the wait ends, and the next attempt asks again (v0.17.7).
      const waiting = new AbortController();
      const wait = setTimeout(() => waiting.abort(), LOCK_WAIT_MS);
      await navigator.locks
        .request('kotoba-sync', { signal: waiting.signal }, async () => {
          clearTimeout(wait);
          update({ stage: 'Checking authentication' });
          const {
            data: { session },
            error: authError,
          } = await timed('authentication', () => bounded(cloud!.auth.getSession()));
          // A token refresh that could not reach the server is a network failure, not an expired
          // sign-in (v0.16.3); a refused refresh still asks to sign in again.
          checkRefresh(authError);
          if (authError) throw new Error('Unable to read authentication. Sign in again.');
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
          const state = await timed('background-sync', () =>
            duringSync(() =>
              executeSync(
                { owner: session.user.id, action, confirmation },
                {
                  stage: (stage) => update({ stage }),
                  current: () => freshness.confirmed(from),
                },
              ),
            ),
          );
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
          const pending = state.pending;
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
          if (pending && !state.conflict) scheduleUpload();
        })
        .catch((error: unknown) => {
          if (!waiting.signal.aborted) throw error;
          throw new RetryableSyncError(
            'Another Kotoba window is still synchronizing. Retrying; local data is preserved.',
            'contention',
          );
        })
        .finally(() => clearTimeout(wait));
    } catch (caught) {
      const failure = caught instanceof SyncJobError ? caught : undefined;
      const error = failure ? failure.reason : caught;
      const state = failure?.summary ?? (await syncSummary().catch(() => undefined));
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
/**
 * Automatic uploads: shortly after the last change, and for study progress at most once per
 * `SPACING_MS` (v0.17.6), so a series of answers is sent together. A series without a pause is
 * sent all the same: the wait for a pause ends `SPACING_MS` after its first change (v0.18.0).
 * Leaving the page sends what is waiting at once, so another device finds it without this one
 * staying open.
 */
const SETTLE_MS = 2500;
const SPACING_MS = 12_000;
const CHECK_MS = 30_000;
/**
 * An upload during practice carries the whole active session and its Undo record, because the
 * account stores them as whole rows. So a very long session is sent less often while it goes on
 * (v0.18.0): in proportion above 100 questions, and at least once a minute. This holds for the
 * timer after an answer and for the regular check alike. Finishing or leaving the session, leaving
 * or returning to the page, a new connection, Sync now and every other change keep their pace.
 */
export const studySpacing = (questions: number) =>
  SPACING_MS * Math.min(5, Math.max(1, questions / 100));
let startedAt = -Infinity;
let upload: ReturnType<typeof setTimeout> | undefined;
/** The first change that is not sent yet, and whether anything but study progress is waiting. */
let waitingSince: number | undefined;
let urgent = false;
/** The sessions written since the last synchronization began. */
let practiced = new RangeSet();
function scheduleUpload(study = true) {
  clearTimeout(upload);
  const time = Date.now();
  if (waitingSince === undefined) urgent = false;
  waitingSince ??= time;
  urgent ||= !study;
  const settled = Math.min(time + SETTLE_MS, waitingSince + SPACING_MS);
  const due = study ? Math.max(settled, startedAt + SPACING_MS) : settled;
  upload = setTimeout(() => void sendWhenDue(), Math.max(0, due - time));
}
/** How long progress of a long session that is waiting to be sent still has to wait. */
async function studyRest() {
  if (upload === undefined || urgent) return 0;
  const questions = await activeQuestions((id) => rangesOverlap(practiced, new RangeSet(id))).catch(
    () => 0,
  );
  return questions > 100 ? startedAt + studySpacing(questions) - Date.now() : 0;
}
async function sendWhenDue() {
  const waiting = upload;
  const rest = await studyRest();
  // Something else was scheduled or sent meanwhile.
  if (waiting !== upload) return;
  if (rest > 0) {
    upload = setTimeout(() => void sendWhenDue(), rest);
    return;
  }
  // One that is running may have read the library before this change. If it noticed the change
  // itself, it has already scheduled the next one.
  if (running) await running;
  if (waiting === upload) void syncNow();
}
/** The regular look at the account. It would also send, so it follows the same pace; when it is
 *  skipped, the scheduled upload does both within the minute. A failed one is always repeated. */
async function check() {
  if (document.hidden) return;
  if (status.phase !== 'failed' && (await studyRest()) > 0) return;
  void syncNow();
}
/** Sends what is waiting before the page is gone, also what was saved during a synchronization
 *  that is still running. */
async function flush() {
  if (running) await running;
  if (upload !== undefined) await syncNow();
}
let started = false;
export function startSync() {
  if (started || !cloud) return;
  started = true;
  Dexie.on('storagemutated', (parts) => {
    if (
      !Object.keys(parts).some((key) =>
        portableTables.some((name) => name !== 'studyTime' && key.includes(`/${name}/`)),
      )
    )
      return;
    const sessions = parts['idb://kotoba/sessions/'];
    if (sessions) mergeRanges(practiced, sessions);
    if (!['failed', 'migration', 'conflict', 'syncing'].includes(status.phase))
      update({ phase: navigator.onLine ? 'pending' : 'offline' });
    scheduleUpload(Object.keys(parts).some((key) => /\/(sessions|attempts)\//.test(key)));
  });
  window.addEventListener('online', () => {
    freshness.active();
    void syncNow();
  });
  window.addEventListener('offline', () => {
    if (status.phase !== 'failed') update({ phase: 'offline' });
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      void flush();
      return;
    }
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
  setInterval(() => void check(), CHECK_MS);
  freshness.returned();
  void syncNow();
}
