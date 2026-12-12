import type { Attempt, Session } from '../domain/models';
import type { PackLearning } from '../guided/models';
import { localDay, type StudyTime } from './ledger';

/**
 * Sessions completed on a local day (v0.14.9), derived from the persisted records only: nothing
 * is counted or stored separately, so restores, synchronization and conflict resolution are
 * reflected as soon as the records are.
 *
 * - A session row counts once, on the local day of its `endedAt`: a completed exam (submitted or
 *   expired, saved answers or not), or completed practice with saved results. A guided group
 *   practice finished early is `abandoned` with the group's `resumeSessionId` and `finishedEarly`;
 *   it counts while it stays so. Resuming it reactivates the same row and clears `endedAt`, so it
 *   counts again only once it ends. Active, paused and other abandoned rows never count.
 * - Introductions have no session row and no completion time. A group's introduction counts once
 *   its discovery is over (or finished early), on a day with introduction time recorded for that
 *   group: that time is recorded only while discovery is in progress, so its last day is the day
 *   the introduction ended. `todayTime` holds the ledger rows of `day`.
 */
export function sessionsCompletedOn(
  day: string,
  sessions: readonly Session[],
  attemptsBySession: ReadonlyMap<string, readonly Attempt[]>,
  journeys: readonly PackLearning[],
  todayTime: readonly StudyTime[],
) {
  const finishedEarly = new Set(
    journeys.flatMap((journey) =>
      journey.groups.flatMap((group) =>
        group.finishedEarly && group.resumeSessionId ? [group.resumeSessionId] : [],
      ),
    ),
  );
  let count = 0;
  for (const session of sessions) {
    if (!session.endedAt || localDay(Date.parse(session.endedAt)) !== day) continue;
    const saved = !!attemptsBySession.get(session.id)?.length;
    if (
      session.status === 'completed'
        ? !!(session.exam || session.officialExam) || saved
        : session.status === 'abandoned' && finishedEarly.has(session.id) && saved
    )
      count++;
  }
  const introduced = new Set(
    todayTime
      .filter(
        (row) => row.day === day && row.exercise === 'introduction' && row.packId && row.groupId,
      )
      .map((row) => `${row.packId}\u0000${row.groupId}`),
  );
  for (const journey of journeys)
    for (const group of journey.groups)
      if (
        (group.phase !== 'discover' || group.finishedEarly) &&
        introduced.has(`${journey.packId}\u0000${group.id}`)
      )
        count++;
  return count;
}
