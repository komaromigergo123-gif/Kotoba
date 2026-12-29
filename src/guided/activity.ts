import { db } from '../db/database';
import type { AttemptHistory } from '../analytics/attemptHistory';
import { sessionLastAttempt } from '../analytics/sessionEvidence';
import type { SavedSession } from '../domain/savedSession';
import {
  now,
  plannedCount,
  scoredTargets,
  type Pack,
  type Session,
  type Attempt,
} from '../domain/models';

export async function touchPackActivity(packIds: string[]) {
  const timestamp = now();
  await db.packs
    .where('id')
    .anyOf(packIds)
    .modify((p) => {
      p.lastLearningAt = timestamp;
    });
}

export function packSessionId(session: SavedSession) {
  return (
    session.guided?.packId ??
    session.officialExam?.packId ??
    (session.config.packActivity || session.config.preparation
      ? session.config.packIds[0]
      : undefined)
  );
}

export function sessionHref(session: SavedSession) {
  if (session.guided) return `/packs/${session.guided.packId}/learn`;
  const packId = packSessionId(session);
  return `${packId ? `/packs/${packId}/session` : '/practice'}?session=${encodeURIComponent(session.id)}`;
}

export function sessionActivityName(session: SavedSession) {
  if (session.officialExam) return 'Final exam';
  if (session.config.mode === 'assessment') return 'assessment';
  if (session.config.mode === 'exam') return 'practice exam';
  return packSessionId(session) ? 'pack practice' : 'practice';
}

/**
 * How far a saved session is, as its exercise screen counts it: planned questions completed
 * (matching support never counts, A18) of the planned total, or a Final exam's saved responses
 * of its questions. An unlimited session has no total.
 */
export function sessionProgress(session: Session) {
  if (session.exam)
    return {
      answered: Object.keys(session.exam.responses).length,
      planned: session.questions.length,
    };
  const current = session.questions[session.index];
  const answered =
    plannedCount(session.questions.slice(0, session.index)) +
    (current ? scoredTargets(current).filter(({ id }) => session.resolved.includes(id)).length : 0);
  return {
    answered,
    planned: session.config.unlimited ? undefined : plannedCount(session.questions),
  };
}

export function sessionResumeAction(session: SavedSession) {
  return session.config.mode && session.config.mode !== 'practice'
    ? 'Resume exam'
    : 'Resume practice';
}

export function recentPacks(
  packs: Pack[],
  sessions: SavedSession[],
  attemptsBySession: AttemptHistory['attemptsBySession'] | Map<string, Attempt[]>,
  practicedOnly = false,
  historical = new Set<string>(),
) {
  const times = new Map(packs.map((p) => [p.id, p.lastLearningAt ?? '']));
  const add = (ids: string[], time: string) => {
    for (const id of ids) if (time > (times.get(id) ?? '')) times.set(id, time);
  };
  const activityIds = (session: SavedSession) => {
    const id = packSessionId(session);
    return id ? [id] : [];
  };
  for (const s of sessions) {
    const ids = activityIds(s);
    if (!ids.length) continue;
    add(ids, s.endedAt ?? s.startedAt);
    add(ids, sessionLastAttempt(attemptsBySession, s.id));
  }
  return packs
    .filter((pack) => !practicedOnly || !!times.get(pack.id) || historical.has(pack.id))
    .sort(
      (a, b) =>
        (times.get(b.id) ?? '').localeCompare(times.get(a.id) ?? '') ||
        a.name.localeCompare(b.name, 'en') ||
        a.id.localeCompare(b.id, 'en'),
    );
}
