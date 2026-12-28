import { isAuthRetryableFetchError } from '@supabase/supabase-js';
/**
 * Typed synchronization outcomes (A38). Transient network failures, selected HTTP responses,
 * revision contention and local edits during a sync are retried on one owner-scoped schedule;
 * every other error stays terminal and keeps its explicit action.
 */
export type RetryKind = 'network' | 'server' | 'contention' | 'local-edit';

export class RetryableSyncError extends Error {
  constructor(
    message: string,
    readonly kind: RetryKind,
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = 'RetryableSyncError';
  }
}

export const retryableStatuses = [408, 429, 500, 502, 503, 504, 520];
/** Nominal delays before the first, second and third automatic retry. */
export const retryDelays = [1000, 2000, 4000];
/** A server's Retry-After is honoured up to the foreground cadence. */
export const maxRetryAfterMs = 30_000;

/** Jittered delay (±50%) for retry `attempt`, or undefined once the schedule is exhausted. */
export function retryDelay(attempt: number, retryAfterMs = 0, random = Math.random) {
  const base = retryDelays[attempt];
  if (base === undefined) return undefined;
  return Math.max(base * (0.5 + random()), Math.min(retryAfterMs, maxRetryAfterMs));
}

/** Parses a Retry-After header (seconds or HTTP date) into milliseconds. */
export function parseRetryAfter(value: string | null, now = Date.now()) {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const at = Date.parse(value);
  return Number.isNaN(at) ? undefined : Math.max(0, at - now);
}

/** Every owner check can trigger token refresh, including the one after a committed upload. */
export function checkRefresh(error: unknown) {
  if (isAuthRetryableFetchError(error))
    throw new RetryableSyncError(
      'Authentication could not be refreshed. Retrying; local data is preserved.',
      'network',
    );
}
