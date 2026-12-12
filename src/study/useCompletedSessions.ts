import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo } from 'react';
import { useApp, useAttemptHistory } from '../app/context';
import { db } from '../db/database';
import { completedSessions } from './completedSessions';

/**
 * Completed learning sessions for Home's Today summary and Statistics (v0.14.9, D23), from the
 * live session, attempt, learning-journey and introduction-time records. Undefined while loading.
 */
export function useCompletedSessions() {
  const { sessions } = useApp();
  const { attemptsBySession } = useAttemptHistory();
  const journeys = useLiveQuery(() => db.packLearning.toArray(), []);
  // Only groups whose discovery is over can have a completed introduction.
  const groups = [
    ...new Set(
      journeys?.flatMap((journey) =>
        journey.groups
          .filter((group) => group.phase !== 'discover' || group.finishedEarly)
          .map((group) => group.id),
      ),
    ),
  ];
  const key = groups.join('\u0000');
  const introductions = useLiveQuery(
    () =>
      db.studyTime
        .where('groupId')
        .anyOf(groups)
        .filter((row) => row.exercise === 'introduction')
        .toArray(),
    // The joined group list keeps the query stable across renders.
    [key],
  );
  return useMemo(
    () =>
      journeys &&
      introductions &&
      completedSessions(sessions, attemptsBySession, journeys, introductions),
    [sessions, attemptsBySession, journeys, introductions],
  );
}
