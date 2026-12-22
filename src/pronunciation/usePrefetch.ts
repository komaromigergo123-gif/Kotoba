import { useEffect, useRef, useSyncExternalStore } from 'react';
import { prefetchQuestions, subscribeCapacity } from './capacity';
import { refreshAccountUsage } from './accountUsage';
import { audioPrefetch, type PrefetchItem } from './prefetch';

/**
 * Schedules a plan when its recordings change; `undefined` leaves the running plan alone. With
 * something to prepare it also looks, rarely, at what the account's other devices have used.
 */
export function usePrefetch(
  plan: PrefetchItem[] | undefined,
  /** The question on screen while its audio could be prepared, also when capacity plans none. */
  speaking: string | false | undefined,
) {
  const latest = useRef(plan);
  latest.current = plan;
  const key = plan && JSON.stringify(plan);
  useEffect(() => {
    if (speaking) void refreshAccountUsage();
  }, [speaking]);
  useEffect(() => {
    if (latest.current) audioPrefetch.schedule(latest.current);
  }, [key]);
}

/**
 * How many questions to prepare now (v0.17.1). A change of connection, data saving, the month's
 * use or the month itself plans again while the same question stays on screen.
 */
export const usePrefetchQuestions = () =>
  useSyncExternalStore(
    subscribeCapacity,
    () => prefetchQuestions(),
    () => prefetchQuestions(),
  );
