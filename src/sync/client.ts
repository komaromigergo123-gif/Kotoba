import { createClient } from '@supabase/supabase-js';
import { requestDeadline } from '../app/deadline';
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
            const caller =
              init?.signal === undefined && input instanceof Request ? input.signal : init?.signal;
            const deadline = requestDeadline(90_000, caller ?? undefined);
            try {
              const response = await fetch(input, { ...init, signal: deadline.signal });
              retryAfter = parseRetryAfter(response.headers.get('Retry-After'));
              // Supabase consumes response bodies after this wrapper returns. Retain the deadline
              // through that read. The fallback removes its listener on abort or timeout.
              if (!response.body) deadline.dispose();
              return response;
            } catch (error) {
              deadline.dispose();
              throw error;
            }
          },
        },
        // One bounded, owner-scoped retry schedule lives in the sync service (A38); the client's
        // own GET retry would honour an unbounded Retry-After.
        db: { retry: false },
        // Only the page keeps and refreshes the sign-in; the sync worker asks it (session.ts).
        auth: {
          persistSession: typeof document !== 'undefined',
          autoRefreshToken: typeof document !== 'undefined',
          detectSessionInUrl: false,
        },
      })
    : null;
