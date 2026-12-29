import type { Attempt } from '../domain/models';
import { SessionAttempts } from './attemptHistory';

/** The latest attempt of a session, or '' without one; the saved history knows it unread. */
export function sessionLastAttempt(attempts: ReadonlyMap<string, Attempt[]>, id: string) {
  if (attempts instanceof SessionAttempts) return attempts.entry(id)?.last ?? '';
  return (attempts.get(id) ?? []).reduce(
    (last, a) => (a.timestamp > last ? a.timestamp : last),
    '',
  );
}

/** Whether a session has an answer that names a practiced word: no filler, no introduction. */
export function hasPractice(attempts: ReadonlyMap<string, Attempt[]>, id: string) {
  if (attempts instanceof SessionAttempts) return (attempts.entry(id)?.practiced ?? 0) > 0;
  return (attempts.get(id) ?? []).some(
    (a) => !a.preparationSupport && a.exercise !== 'introduction',
  );
}
