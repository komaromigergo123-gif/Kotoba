/**
 * Problems of the open application (v0.17.0, issue #22 decisions 47 and 82). Only an allowlisted
 * stage, the error's standard class name and the time are kept, in memory: a message, stack or
 * URL could contain vocabulary, an address or a token.
 */
const stages = [
  'runtime',
  'runtime-promise',
  'page-module-load',
  'page-render',
  'react-render',
  'script-load',
] as const;
const names = [
  'AbortError',
  'AggregateError',
  'ConstraintError',
  'DatabaseClosedError',
  'DataError',
  'Error',
  'InvalidStateError',
  'NetworkError',
  'NotAllowedError',
  'NotFoundError',
  'OutdatedTabError',
  'QuotaExceededError',
  'RangeError',
  'ReferenceError',
  'SecurityError',
  'SyntaxError',
  'TimeoutError',
  'TransactionInactiveError',
  'TypeError',
  'UnknownError',
  'VersionError',
  'ZodError',
] as const;
export type Problem = { stage: string; error: string; at: string };
const MAX = 20;
const recent: Problem[] = [];
const allowed = (list: readonly string[], value: unknown) =>
  typeof value === 'string' && list.includes(value) ? value : 'other';
export function recordProblem(stage: string, error?: unknown) {
  recent.push({
    stage: allowed(stages, stage),
    error: allowed(names, (error as { name?: unknown } | undefined)?.name),
    at: new Date().toISOString(),
  });
  if (recent.length > MAX) recent.shift();
}
export const recentProblems = (): readonly Problem[] => recent;

/** Browser notices and cancelled work that need no attention. */
export function harmless(error: unknown) {
  const name = (error as { name?: unknown } | undefined)?.name;
  const message =
    typeof error === 'string' ? error : (error as { message?: unknown } | undefined)?.message;
  return (
    name === 'AbortError' ||
    name === 'OutdatedTabError' || // The tab's own notice explains it.
    (typeof message === 'string' && message.startsWith('ResizeObserver loop'))
  );
}
