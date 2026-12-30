import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { db, initialize } from '../db/database';
import { createBackup, validateBackup } from '../backup/snapshot';
import { restoreBackup } from '../backup/restore';
import { defaultDailyGoal, defaultSettings, settingsSchema } from '../domain/models';
import {
  dailyGoalOf,
  dailyProgress,
  formatMinutes,
  indicatorParts,
  minuteMs,
  nextDayCheck,
  parseGoalMinutes,
  wholeMinutes,
} from './dailyGoal';
import { localDay, summarizeStudyTime, sumStudyTime, type StudyTime } from './ledger';

function indicatorText(...args: Parameters<typeof indicatorParts>) {
  const { main, seconds, target } = indicatorParts(...args);
  return main + ' ' + seconds + target;
}
const goal = { enabled: true, minutes: 20 };
const row = (day: string, durationMs: number, extra: Partial<StudyTime> = {}): StudyTime => ({
  id: crypto.randomUUID(),
  day,
  exercise: 'matching',
  durationMs,
  ...extra,
});

describe('daily goal preference', () => {
  it('defaults to an enabled 20-minute goal for libraries without the preference', () => {
    expect(defaultDailyGoal).toEqual({ enabled: true, minutes: 20 });
    expect(dailyGoalOf(defaultSettings)).toEqual(defaultDailyGoal);
    expect(dailyGoalOf({ dailyGoal: { enabled: false, minutes: 45 } })).toEqual({
      enabled: false,
      minutes: 45,
    });
  });

  it('accepts only whole minutes from 1 to 1440', () => {
    expect(parseGoalMinutes('25')).toBe(25);
    expect(parseGoalMinutes(' 1 ')).toBe(1);
    expect(parseGoalMinutes('1440')).toBe(1440);
    for (const value of ['', '0', '-5', '2.5', '1441', 'abc', '1e2'])
      expect(parseGoalMinutes(value)).toBeUndefined();
    const parse = (dailyGoal: unknown) =>
      settingsSchema.safeParse({ ...defaultSettings, dailyGoal }).success;
    expect(parse({ enabled: true, minutes: 30 })).toBe(true);
    expect(parse(undefined)).toBe(true);
    expect(parse({ enabled: true, minutes: 0 })).toBe(false);
    expect(parse({ enabled: true, minutes: 2.5 })).toBe(false);
    expect(parse({ enabled: 'yes', minutes: 20 })).toBe(false);
  });
});

describe('progress and formatting', () => {
  it('distinguishes no time, partial progress, reached, exceeded and no goal', () => {
    expect(dailyProgress(0, goal)).toEqual({ state: 'empty', fraction: 0 });
    expect(dailyProgress(14 * minuteMs, goal)).toEqual({ state: 'progress', fraction: 0.7 });
    expect(dailyProgress(20 * minuteMs - 1, goal).state).toBe('progress');
    expect(dailyProgress(20 * minuteMs, goal)).toEqual({ state: 'reached', fraction: 1 });
    // The ring stays full after the goal; the actual time keeps counting.
    expect(dailyProgress(34 * minuteMs, goal)).toEqual({ state: 'reached', fraction: 1 });
    expect(indicatorText(34 * minuteMs, goal)).toBe('34m 00s / 20 min');
    const off = { enabled: false, minutes: 20 };
    expect(dailyProgress(34 * minuteMs, off)).toEqual({ state: 'open', fraction: 0 });
    expect(dailyProgress(0, off).state).toBe('empty');
    expect(indicatorText(34 * minuteMs, off)).toBe('34m 00s');
  });

  it('shows seconds rounded down, never ahead of the ledger', () => {
    expect(wholeMinutes(59_999)).toBe(0);
    expect(wholeMinutes(14 * minuteMs + 59_999)).toBe(14);
    expect(indicatorText(14 * minuteMs + 59_999, goal)).toBe('14m 59s / 20 min');
    expect(indicatorText(19 * minuteMs + 59_999, goal)).toBe('19m 59s / 20 min');
    expect(dailyProgress(19 * minuteMs + 59_999, goal).state).toBe('progress');
  });

  it('formats longer periods in hours and minutes', () => {
    expect(formatMinutes(0)).toBe('0 min');
    expect(formatMinutes(59)).toBe('59 min');
    expect(formatMinutes(60)).toBe('1h');
    expect(formatMinutes(65)).toBe('1h 5m');
    expect(formatMinutes(185)).toBe('3h 5m');
    expect(indicatorText(90 * minuteMs, goal)).toBe('1h 30m 00s / 20 min');
    expect(indicatorText(30 * minuteMs, { enabled: true, minutes: 90 })).toBe('30m 00s / 1h 30m');
  });
});

describe("today's total", () => {
  it('sums every row of the local day, across packs, sessions and exercises', () => {
    const day = '2026-12-10';
    const rows = [
      row(day, 5 * minuteMs, { packId: 'a', sessionId: 's1' }),
      row(day, 3 * minuteMs, { exercise: 'introduction', packId: 'b', groupId: 'g' }),
      row(day, 90_000),
      row('2026-12-09', 40 * minuteMs),
      row('2026-12-11', 7 * minuteMs),
    ];
    const today = rows.filter((r) => r.day === day);
    expect(sumStudyTime(today)).toBe(9.5 * minuteMs);
    // Statistics reports the same value for today.
    expect(summarizeStudyTime(rows, +new Date(day + 'T12:00:00')).today).toBe(sumStudyTime(today));
  });

  it('agrees with Statistics through the database index the indicator queries', async () => {
    await db.delete();
    await db.open();
    await initialize();
    const now = Date.now();
    const day = localDay(now);
    await db.studyTime.bulkPut([
      row(day, 4 * minuteMs, { packId: 'p' }),
      row(day, 6 * minuteMs),
      row(localDay(now - 86_400_000 * 2), 30 * minuteMs),
    ]);
    const indicator = sumStudyTime(await db.studyTime.where('day').equals(day).toArray());
    const statistics = summarizeStudyTime(
      await db.studyTime.toArray(),
      +new Date(day + 'T12:00:00'),
    ).today;
    expect(indicator).toBe(10 * minuteMs);
    expect(indicator).toBe(statistics);
  });
});

describe('local midnight', () => {
  const zone = process.env.TZ;
  afterEach(() => {
    process.env.TZ = zone;
  });

  it('checks again just after the next local midnight, and at least every minute', () => {
    const late = new Date(2026, 11, 10, 23, 59, 50).getTime();
    expect(nextDayCheck(late)).toBe(10_250);
    expect(localDay(late + nextDayCheck(late))).toBe('2026-12-11');
    const noon = new Date(2026, 11, 10, 12, 0, 0).getTime();
    expect(nextDayCheck(noon)).toBe(minuteMs);
    const midnight = new Date(2026, 11, 11, 0, 0, 0).getTime();
    expect(nextDayCheck(midnight)).toBe(minuteMs);
  });

  it('follows local days across daylight-saving transitions', () => {
    process.env.TZ = 'America/New_York';
    // 2026-03-08 has 23 hours and 2026-11-01 has 25.
    for (const [date, next] of [
      ['2026-03-08', '2026-03-09'],
      ['2026-11-01', '2026-11-02'],
    ]) {
      const [y, m, d] = date.split('-').map(Number);
      const late = new Date(y, m - 1, d, 23, 59, 30).getTime();
      expect(localDay(late)).toBe(date);
      expect(localDay(late + nextDayCheck(late))).toBe(next);
    }
    // A time-zone change moves the local day; the next check (at most a minute) picks it up.
    const instant = Date.UTC(2026, 11, 10, 23, 30);
    expect(localDay(instant)).toBe('2026-12-10');
    process.env.TZ = 'Asia/Tokyo';
    expect(localDay(instant)).toBe('2026-12-11');
  });
});

describe('portable data', () => {
  beforeEach(async () => {
    await db.delete();
    await db.open();
    await initialize();
  });

  it('keeps older backups without the preference valid and reads the default', async () => {
    const backup = await createBackup();
    expect(backup.settings[0].dailyGoal).toBeUndefined();
    for (const version of [12, 13, 14, 15]) {
      const restored = validateBackup({ ...backup, version });
      expect(dailyGoalOf(restored.settings[0])).toEqual(defaultDailyGoal);
    }
  });

  it('round-trips the preference through a full backup without touching study time', async () => {
    const time = row(localDay(Date.now()), 12 * minuteMs);
    await db.studyTime.put(time);
    await db.settings.update('user', { dailyGoal: { enabled: false, minutes: 35 } });
    const backup = await createBackup();
    expect(backup.version).toBe(16);
    expect(backup.settings[0].dailyGoal).toEqual({ enabled: false, minutes: 35 });
    await db.settings.update('user', { dailyGoal: { enabled: true, minutes: 10 } });
    await restoreBackup(validateBackup(JSON.parse(JSON.stringify(backup))));
    expect((await db.settings.get('user'))?.dailyGoal).toEqual({ enabled: false, minutes: 35 });
    expect(await db.studyTime.toArray()).toEqual([time]);
  });

  it('refuses a malformed preference in a backup', async () => {
    const backup = await createBackup();
    const broken = {
      ...backup,
      settings: [{ ...backup.settings[0], dailyGoal: { enabled: true, minutes: -1 } }],
    };
    expect(() => validateBackup(broken)).toThrow();
  });

  it('changing the goal never changes recorded study time', async () => {
    const rows = [row(localDay(Date.now()), 8 * minuteMs), row('2026-01-01', minuteMs)];
    await db.studyTime.bulkPut(rows);
    await db.settings.update('user', { dailyGoal: { enabled: true, minutes: 5 } });
    await db.settings.update('user', { dailyGoal: { enabled: false, minutes: 5 } });
    expect(await db.studyTime.toArray()).toEqual(expect.arrayContaining(rows));
    expect(await db.studyTime.count()).toBe(2);
  });
});
