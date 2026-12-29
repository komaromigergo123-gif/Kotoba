import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo } from 'react';
import { useAttemptHistory } from '../app/context';
import { db } from '../db/database';
import { readGeneration } from './generation';
import { localDay } from './ledger';
import { useCompletedSessions } from './useCompletedSessions';
import { useLocalDay } from './useLocalDay';
import { useLiveTotal } from './useStudyTime';

/**
 * Today's recorded study time from the ledger, the same rows Statistics sums for today. The live
 * query follows the tracker's checkpoints, other tabs and synchronized changes. `recorded` is
 * undefined while loading and false when today has no ledger rows.
 */
export function useTodayStudyTime() {
  const day = useLocalDay();
  const snapshot = useLiveQuery(
    () =>
      db.transaction('r', [db.studyTime, db.metadata], async () => ({
        day,
        generation: await readGeneration(),
        rows: await db.studyTime.where('day').equals(day).toArray(),
      })),
    [day],
  );
  const current = snapshot?.day === day ? snapshot : undefined;
  return { ms: useLiveTotal(current), recorded: current && current.rows.length > 0 };
}

/**
 * The Today summary shared by Home and Statistics (v0.14.10): the indicator's study time, the
 * words practiced today (no introductions or preparation support) and the sessions completed
 * today (D23, D24 option A), all on the shared local day. Independent of any Statistics filter.
 */
export function useToday() {
  const day = useLocalDay();
  const time = useTodayStudyTime();
  const { sessions, marks } = useAttemptHistory();
  const completed = useCompletedSessions();
  const words = useMemo(
    () =>
      new Set(
        // Only sessions answered since the day began can hold one of its attempts.
        [...sessions]
          .filter(([, { last }]) => localDay(Date.parse(last)) >= day)
          .flatMap(([, entry]) => entry.words)
          .filter((id) =>
            marks.get(id)?.some((mark) => mark.practiced && localDay(mark.at) === day),
          ),
      ).size,
    [sessions, marks, day],
  );
  return {
    ...time,
    words,
    sessions: completed?.filter((session) => session.day === day).length ?? 0,
  };
}
