import { db } from '../db/database';
import { now, type Pack, type Session, type Attempt } from '../domain/models';

export async function touchPackActivity(packIds: string[]) {
  const timestamp = now();
  await db.packs
    .where('id')
    .anyOf(packIds)
    .modify((p) => {
      p.lastLearningAt = timestamp;
    });
}

export function packSessionId(session: Session) {
  return (
    session.guided?.packId ??
    session.officialExam?.packId ??
    (session.config.packActivity || session.config.preparation
      ? session.config.packIds[0]
      : undefined)
  );
}

export function sessionHref(session: Session) {
  if (session.guided) return `/packs/${session.guided.packId}/learn`;
  const packId = packSessionId(session);
  return `${packId ? `/packs/${packId}/session` : '/practice'}?session=${encodeURIComponent(session.id)}`;
}

export function sessionActivityName(session: Session) {
  if (session.officialExam) return 'Final exam';
  if (session.config.mode === 'assessment') return 'assessment';
  if (session.config.mode === 'exam') return 'practice exam';
  return packSessionId(session) ? 'pack practice' : 'practice';
}

export function sessionResumeAction(session: Session) {
  return session.config.mode && session.config.mode !== 'practice'
    ? 'Resume exam'
    : 'Resume practice';
}

export function recentPacks(
  packs: Pack[],
  sessions: Session[],
  attempts: Attempt[],
  practicedOnly = false,
  historical = new Set<string>(),
) {
  const times = new Map(packs.map((p) => [p.id, p.lastLearningAt ?? '']));
  const bySession = new Map(sessions.map((s) => [s.id, s]));
  const add = (ids: string[], time: string) => {
    for (const id of ids) if (time > (times.get(id) ?? '')) times.set(id, time);
  };
  const activityIds = (session: Session) => {
    const id = packSessionId(session);
    return id ? [id] : [];
  };
  for (const s of sessions) add(activityIds(s), s.endedAt ?? s.startedAt);
  for (const a of attempts) {
    const s = bySession.get(a.sessionId);
    if (s) add(activityIds(s), a.timestamp);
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
