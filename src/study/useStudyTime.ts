import { useLayoutEffect, useRef, useReducer } from 'react';
import { db } from '../db/database';
import { sumStudyTime, type StudyTime, type StudyActivity } from './ledger';
import { StudyTracker } from './tracker';
import { readGeneration, StaleGenerationError, type Generation } from './generation';

const observers = new Set<() => void>();
let tracker: StudyTracker | undefined;
let activeOwner: object | undefined;

function getTracker() {
  if (tracker) return tracker;
  const foreground = () => document.visibilityState === 'visible' && document.hasFocus();
  const clock = new StudyTracker({
    clock: () => ({ mono: performance.now(), wall: Date.now() }),
    foreground,
    changed: () => observers.forEach((refresh) => refresh()),
    lock: async (signal, hold) => {
      if (navigator.locks) await navigator.locks.request('kotoba-study-time', { signal }, hold);
    },
    generation: () => db.transaction('r', db.metadata, readGeneration),
    save: (rows, generation) =>
      db.transaction('rw', [db.studyTime, db.metadata], async () => {
        // Fence against a reset, restore or synchronized replacement since the clock started.
        const current = await readGeneration();
        if (current !== generation) throw new StaleGenerationError(current);
        const previous = await db.studyTime.bulkGet(rows.map((row) => row.id));
        await db.studyTime.bulkPut(
          rows.filter((row, i) => row.durationMs > (previous[i]?.durationMs ?? 0)),
        );
      }),
  });
  document.addEventListener('visibilitychange', () => {
    if (foreground()) clock.resume();
    else clock.pause();
  });
  window.addEventListener('focus', () => clock.resume());
  window.addEventListener('blur', () => clock.pause());
  window.addEventListener('pagehide', () => clock.suspend());
  window.addEventListener('pageshow', () => clock.wake());
  document.addEventListener('freeze', () => clock.suspend());
  document.addEventListener('resume', () => clock.wake());
  tracker = clock;
  return clock;
}

/** Register the currently rendered learning surface; prompt changes only reattribute time. */
export function useStudyTime(activity?: StudyActivity) {
  const owner = useRef({});
  const { exercise, packId, sessionId, groupId } = activity ?? {};
  useLayoutEffect(() => {
    if (exercise) {
      activeOwner = owner.current;
      getTracker().setActivity({ exercise, packId, sessionId, groupId });
    } else if (activeOwner === owner.current) {
      activeOwner = undefined;
      tracker?.setActivity();
    }
  }, [exercise, packId, sessionId, groupId]);
  useLayoutEffect(() => {
    const token = owner.current;
    return () => {
      if (activeOwner !== token) return;
      activeOwner = undefined;
      tracker?.setActivity();
    };
  }, []);
}

/** Only the lock holder needs a repaint between ledger updates. */
export function useLiveTotal(snapshot?: {
  day: string;
  generation: Generation;
  rows: StudyTime[];
}) {
  const [, refresh] = useReducer((n) => n + 1, 0);
  const ms = snapshot
    ? (tracker?.preview(snapshot.day, snapshot.generation, snapshot.rows) ??
      sumStudyTime(snapshot.rows))
    : 0;
  useLayoutEffect(() => {
    observers.add(refresh);
    const timer = tracker?.running ? setTimeout(refresh, 1000 - (ms % 1000)) : undefined;
    return () => {
      observers.delete(refresh);
      clearTimeout(timer);
    };
  });
  return ms;
}
