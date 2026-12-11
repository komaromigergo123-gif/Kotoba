import { useSyncExternalStore } from 'react';
import { nextDayCheck } from './dailyGoal';
import { localDay } from './ledger';

/**
 * The current local calendar day, shared by every subscriber (the daily study indicator, Home and
 * Statistics): one timer renews it just after local midnight and at least every minute, so a page
 * left open across midnight, a sleeping device or a time-zone change moves to the new day.
 */
let day = localDay(Date.now());
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

function check() {
  clearTimeout(timer);
  const now = Date.now();
  const next = localDay(now);
  timer = setTimeout(check, nextDayCheck(now));
  if (next === day) return;
  day = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    // Timers are delayed while a device sleeps; check again as soon as Kotoba is shown.
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    check();
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size) return;
    clearTimeout(timer);
    timer = undefined;
    document.removeEventListener('visibilitychange', check);
    window.removeEventListener('focus', check);
  };
}

export function useLocalDay() {
  return useSyncExternalStore(subscribe, () => day);
}
