import type { Attempt } from '../domain/models';
import type { SavedSession } from '../domain/savedSession';
import type { PackLearning } from '../guided/models';
import { localDay, type StudyTime } from './ledger';

/** One completed learning session: the local day it ended and the packs it belongs to. */
export type CompletedSession = { day: string; packIds: readonly string[] };

/**
 * Completed learning sessions (v0.14.9, D23), derived from the persisted records only: nothing
 * is counted or stored separately, so restores, synchronization and conflict resolution are
 * reflected as soon as the records are.
 *
 * - A session row counts once, on the local day of its `endedAt`: a completed exam (submitted or
 *   expired, saved answers or not), or completed practice with saved results. A guided group
 *   practice finished early is `abandoned` with the group's `resumeSessionId` and `finishedEarly`;
 *   it counts while it stays so. Resuming it reactivates the same row and clears `endedAt`, so it
 *   counts again only once it ends (the earlier early finish leaves no record; D23 option).
 *   Active, paused and other abandoned rows never count.
 * - Introductions have no session row and no completion time. A group's introduction counts once
 *   its discovery is over (or finished early), on the last local day with introduction time
 *   recorded for that group: the time is recorded only while discovery is in progress, so its
 *   last day is the day the introduction ended, also when it spanned midnight or was resumed.
 *   `introductionTime` holds the ledger's introduction rows of those groups (any day).
 */
export function completedSessions(
  sessions: readonly SavedSession[],
  attemptsBySession: ReadonlyMap<string, readonly Attempt[]>,
  journeys: readonly PackLearning[],
  introductionTime: readonly StudyTime[],
): CompletedSession[] {
  const finishedEarly = new Set(
    journeys.flatMap((journey) =>
      journey.groups.flatMap((group) =>
        group.finishedEarly && group.resumeSessionId ? [group.resumeSessionId] : [],
      ),
    ),
  );
  const completed: CompletedSession[] = [];
  for (const session of sessions) {
    if (!session.endedAt) continue;
    const saved = attemptsBySession.has(session.id);
    if (
      session.status === 'completed'
        ? !!(session.exam || session.officialExam) || saved
        : session.status === 'abandoned' && finishedEarly.has(session.id) && saved
    )
      completed.push({ day: localDay(Date.parse(session.endedAt)), packIds: packsOf(session) });
  }
  const lastDay = new Map<string, string>();
  for (const row of introductionTime) {
    if (row.exercise !== 'introduction' || !row.packId || !row.groupId) continue;
    const key = `${row.packId}\u0000${row.groupId}`;
    if (row.day > (lastDay.get(key) ?? '')) lastDay.set(key, row.day);
  }
  for (const journey of journeys)
    for (const group of journey.groups) {
      const day = lastDay.get(`${journey.packId}\u0000${group.id}`);
      if (day && (group.phase !== 'discover' || group.finishedEarly))
        completed.push({ day, packIds: [journey.packId] });
    }
  return completed;
}

/** The packs a session belongs to, for pack-scoped Statistics. */
function packsOf(session: SavedSession): readonly string[] {
  const owner = session.guided?.packId ?? session.officialExam?.packId;
  return owner ? [owner] : session.config.packIds;
}

/** The number of sessions completed on a local day. */
export function sessionsCompletedOn(
  day: string,
  ...records: Parameters<typeof completedSessions>
): number {
  return completedSessions(...records).filter((session) => session.day === day).length;
}
