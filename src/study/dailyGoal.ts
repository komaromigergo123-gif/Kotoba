import { defaultDailyGoal, type DailyGoal, type Settings } from '../domain/models';

export const minuteMs = 60_000;
/** Convenient targets; any whole number of minutes from 1 to 1440 is allowed. */
export const goalPresets = [10, 15, 20, 30, 45, 60] as const;

export function dailyGoalOf(settings: Pick<Settings, 'dailyGoal'>): DailyGoal {
  return settings.dailyGoal ?? defaultDailyGoal;
}

/** A typed target, or undefined when it is not a whole number of minutes from 1 to 1440. */
export function parseGoalMinutes(value: string) {
  if (!/^\s*\d+\s*$/.test(value)) return undefined;
  const minutes = Number(value);
  return minutes >= 1 && minutes <= 1440 ? minutes : undefined;
}

/** Whole recorded minutes, rounded down so the display never runs ahead of the ledger. */
export const wholeMinutes = (ms: number) => Math.floor(Math.max(0, ms) / minuteMs);

/** `14 min`, `1h`, `1h 5m`. */
export function formatMinutes(minutes: number) {
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours}h ${rest}m` : `${hours}h`;
}

/** The compact indicator text: `14 / 20 min`, `1h 5m / 20 min`, or `14 min` without a goal. */
export function indicatorText(ms: number, goal: DailyGoal) {
  const studied = wholeMinutes(ms);
  if (!goal.enabled) return formatMinutes(studied);
  if (studied < 60 && goal.minutes < 60) return `${studied} / ${goal.minutes} min`;
  return `${formatMinutes(studied)} / ${formatMinutes(goal.minutes)}`;
}

export type DailyState = 'empty' | 'progress' | 'reached' | 'open';

/**
 * Progress toward the optional goal. The ring stays full once the goal is reached; the time keeps
 * its actual value. Without a goal there is no target (`open`), only the recorded time.
 */
export function dailyProgress(ms: number, goal: DailyGoal) {
  const target = goal.minutes * minuteMs;
  const state: DailyState =
    ms <= 0 ? 'empty' : !goal.enabled ? 'open' : ms >= target ? 'reached' : 'progress';
  const fraction = goal.enabled ? Math.min(1, Math.max(0, ms) / target) : 0;
  return { state, fraction };
}

/** Milliseconds until the next check of the local day: the next local midnight, at most a minute. */
export function nextDayCheck(now: number) {
  const midnight = new Date(now);
  midnight.setHours(24, 0, 0, 0);
  return Math.max(250, Math.min(+midnight - now + 250, minuteMs));
}
