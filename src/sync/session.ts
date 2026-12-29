import { cloud } from './client';

/** What synchronization needs to know about the sign-in, and nothing else. */
export type SessionAnswer = {
  data: { session: { access_token: string; user: { id: string; is_anonymous?: boolean } } | null };
  error: unknown;
};
/** The page asks the account client; the sync worker, which holds no sign-in, asks the page. */
let source: () => Promise<SessionAnswer> = () => cloud!.auth.getSession();
export const readSession = () => source();
export const useSessionSource = (next: () => Promise<SessionAnswer>) => {
  source = next;
};
