import { z } from 'zod';
import { exerciseIds } from '../domain/models';

export const studyTimeSchema = z.object({
  id: z.uuid(),
  day: z.iso.date(),
  exercise: z.enum(exerciseIds),
  packId: z.string().min(1).optional(),
  sessionId: z.string().min(1).optional(),
  groupId: z.string().min(1).optional(),
  durationMs: z.number().int().positive(),
});
export type StudyTime = z.infer<typeof studyTimeSchema>;
export type StudyActivity = Pick<StudyTime, 'exercise' | 'packId' | 'sessionId' | 'groupId'>;

export function mergeStudyTime(left: StudyTime[], right: StudyTime[]) {
  const rows = new Map(left.map((row) => [row.id, row]));
  for (const row of right) {
    if (row.durationMs > (rows.get(row.id)?.durationMs ?? 0)) rows.set(row.id, row);
  }
  return [...rows.values()];
}

export function sumStudyTime(rows: StudyTime[]) {
  return rows.reduce((total, row) => total + row.durationMs, 0);
}

export function studyTimeParts(ms: number) {
  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  return { hours: Math.floor(minutes / 60), minutes: minutes % 60, seconds: seconds % 60 };
}

export function formatStudyTime(ms: number) {
  const { hours, minutes, seconds } = studyTimeParts(ms);
  if (hours) return `${hours}h ${minutes}m`;
  if (minutes) return `${minutes}m ${seconds}s`;
  return seconds ? `${seconds}s` : '<1s';
}

/** A summary total: no recorded time reads 0m everywhere (PA-23). */
export function formatTotalTime(ms: number | undefined) {
  return ms && ms >= 1000 ? formatStudyTime(ms) : '0m';
}

export function localDay(timestamp: number) {
  const date = new Date(timestamp);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

export function addStudyTime<K>(totals: Map<K, number>, key: K, durationMs: number) {
  totals.set(key, (totals.get(key) ?? 0) + durationMs);
}

export function studyPeriods(timestamp: number) {
  const date = new Date(timestamp);
  const monday = new Date(timestamp);
  monday.setDate(date.getDate() - ((date.getDay() + 6) % 7));
  return {
    day: localDay(timestamp),
    monday: localDay(+monday),
    month: localDay(timestamp).slice(0, 7),
  };
}

export function summarizeStudyTime(rows: StudyTime[], now: number) {
  const periods = studyPeriods(now);
  const byDay = new Map<string, number>();
  const byWeek = new Map<string, number>();
  const byMonth = new Map<string, number>();
  const byPack = new Map<string | undefined, number>();
  const byExercise = new Map<StudyTime['exercise'], number>();
  let total = 0;
  for (const { day, packId, exercise, durationMs } of rows) {
    total += durationMs;
    addStudyTime(byDay, day, durationMs);
    addStudyTime(byPack, packId, durationMs);
    addStudyTime(byExercise, exercise, durationMs);
  }
  for (const [day, duration] of byDay) {
    const { monday, month } = studyPeriods(new Date(day + 'T12:00:00').getTime());
    addStudyTime(byWeek, monday, duration);
    addStudyTime(byMonth, month, duration);
  }
  return {
    total,
    today: byDay.get(periods.day) ?? 0,
    week: byWeek.get(periods.monday) ?? 0,
    month: byMonth.get(periods.month) ?? 0,
    byDay,
    byWeek,
    byMonth,
    byPack,
    byExercise,
  };
}
