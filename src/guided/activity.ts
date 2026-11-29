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

export function recentPacks(packs: Pack[], sessions: Session[], attempts: Attempt[]) {
  const times = new Map(packs.map((p) => [p.id, p.lastLearningAt ?? '']));
  const bySession = new Map(sessions.map((s) => [s.id, s]));
  const add = (ids: string[], time: string) => {
    for (const id of ids) if (time > (times.get(id) ?? '')) times.set(id, time);
  };
  for (const s of sessions)
    add(s.guided ? [s.guided.packId] : s.config.packIds, s.endedAt ?? s.startedAt);
  for (const a of attempts) {
    const s = bySession.get(a.sessionId);
    if (s) add(s.guided ? [s.guided.packId] : s.config.packIds, a.timestamp);
  }
  return [...packs].sort(
    (a, b) =>
      (times.get(b.id) ?? '').localeCompare(times.get(a.id) ?? '') ||
      a.name.localeCompare(b.name, 'en') ||
      a.id.localeCompare(b.id, 'en'),
  );
}
