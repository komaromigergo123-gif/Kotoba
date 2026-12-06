import type { Session } from '../domain/models';
import type { PackLearning } from './models';

export function isActiveRecallCheck(session: Session, packId: string) {
  return (
    session.status === 'active' &&
    session.guided?.packId === packId &&
    session.guided.phase === 'check'
  );
}

/** End only sessions contradicted by explicit completed group state; preserve all snapshots. */
export function reconcileHistoricalReviews(sessions: Session[], journeys: PackLearning[]) {
  const obsolete = new Set(
    journeys.flatMap((p) =>
      p.groups
        .slice(0, -1)
        .filter((g) => g.phase === 'complete')
        .flatMap((g) => g.sessionIds),
    ),
  );
  return sessions.map((s) =>
    s.status === 'active' &&
    !!s.guided &&
    journeys.some(
      (p) =>
        p.packId === s.guided?.packId &&
        p.groups.some(
          (g) =>
            g.id === s.guided?.groupId &&
            g.phase === 'complete' &&
            g.sessionIds.includes(s.id) &&
            (s.guided?.phase !== 'difficult' || obsolete.has(s.id)),
        ),
    )
      ? { ...s, status: 'abandoned' as const, revision: (s.revision ?? 0) + 1 }
      : s,
  );
}
