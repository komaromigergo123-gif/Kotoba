import type { Session } from '../domain/models';
import type { PackLearning } from './models';

/** Older releases left optional review active after moving to a later group. */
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
    s.guided?.phase === 'difficult' &&
    obsolete.has(s.id) &&
    journeys.some(
      (p) =>
        p.packId === s.guided?.packId &&
        p.groups
          .slice(0, -1)
          .some(
            (g) =>
              g.id === s.guided?.groupId && g.phase === 'complete' && g.sessionIds.includes(s.id),
          ),
    )
      ? { ...s, status: 'abandoned' as const, revision: (s.revision ?? 0) + 1 }
      : s,
  );
}
