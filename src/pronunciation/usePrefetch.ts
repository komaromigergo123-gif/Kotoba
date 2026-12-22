import { useEffect, useRef } from 'react';
import { audioPrefetch, type PrefetchItem } from './prefetch';

/** Schedules a plan when its recordings change; `undefined` leaves the running plan alone. */
export function usePrefetch(plan: PrefetchItem[] | undefined) {
  const latest = useRef(plan);
  latest.current = plan;
  const key = plan && JSON.stringify(plan);
  useEffect(() => {
    if (latest.current) audioPrefetch.schedule(latest.current);
  }, [key]);
}
