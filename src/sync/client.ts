import { createClient } from '@supabase/supabase-js';
import { parseRetryAfter } from './errors';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;
export const cloudConfig = { url, key };
let retryAfter: number | undefined;
/**
 * The last Retry-After a cloud response carried, cleared on read. Synchronization requests are
 * serialized under the sync lock; any stale value only lengthens one bounded retry delay.
 */
export const takeRetryAfter = () => {
  const value = retryAfter;
  retryAfter = undefined;
  return value;
};
export const cloud =
  url && key
    ? createClient(url, key, {
        global: {
          fetch: async (input, init) => {
            const response = await fetch(input, {
              ...init,
              signal: init?.signal
                ? AbortSignal.any([init.signal, AbortSignal.timeout(90000)])
                : AbortSignal.timeout(90000),
            });
            retryAfter = parseRetryAfter(response.headers.get('Retry-After'));
            return response;
          },
        },
        // One bounded, owner-scoped retry schedule lives in the sync service (A38); the client's
        // own GET retry would honour an unbounded Retry-After.
        db: { retry: false },
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
      })
    : null;
