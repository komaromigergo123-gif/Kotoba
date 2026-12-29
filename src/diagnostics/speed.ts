import { exerciseIds, type ExerciseId } from '../domain/models';

/**
 * Speed measurement on the learner's own device (v0.17.6). Off until the learner turns it on in
 * Performance diagnostics, and off again after a day. It keeps durations, counts and fixed words in
 * bounded buffers on this device; the report the learner saves is the only way out.
 *
 * Every call site is safe to leave in place: while measurement is off it returns at once.
 */
const actions = [
  'choose',
  'check',
  'reveal',
  'rate',
  'pair',
  'continue',
  'show-answer',
  'select',
  'launch',
] as const;
export type SpeedAction = (typeof actions)[number];
const modes = ['practice', 'preparation', 'introduction', 'difficult', 'exam'] as const;
export type SpeedMode = (typeof modes)[number];

/** One step of the learner: its input, when it was saved and when the screen showed the result. */
type Step = {
  action: SpeedAction;
  exercise: ExerciseId | 'other';
  mode: SpeedMode;
  /** Milliseconds from the input event until its handler ran. */
  delay: number;
  saved?: number;
  shown: number;
  sync: boolean;
  audio: boolean;
  readings: boolean;
};
type Tally = { count: number; total: number; worst: number };
type Stored = {
  until: number;
  startedAt: number;
  steps: Step[];
  /** Delays the browser itself reported for taps and keys, newest last. */
  taps: number[];
  keys: number[];
  blocked: Tally & { duringSync: number };
  sync: Tally;
};
export const MAX_STEPS = 400;
const MAX_EVENTS = 600;
export const MEASURE_FOR_MS = 24 * 60 * 60 * 1000;
const KEY = 'kotoba-speed';
const empty = (): Stored => ({
  until: Date.now() + MEASURE_FOR_MS,
  startedAt: Date.now(),
  steps: [],
  taps: [],
  keys: [],
  blocked: { count: 0, total: 0, worst: 0, duringSync: 0 },
  sync: { count: 0, total: 0, worst: 0 },
});

let kept: Stored | undefined;
let observer: PerformanceObserver | undefined;
let pending: (Omit<Step, 'shown'> & { start: number }) | undefined;
let syncing = 0;
const listeners = new Set<() => void>();
const round = (value: number) => Math.round(value * 10) / 10;
const push = <T>(list: T[], value: T, max: number) => {
  list.push(value);
  if (list.length > max) list.shift();
};
const add = (tally: Tally, ms: number) => {
  tally.count++;
  tally.total += ms;
  tally.worst = Math.max(tally.worst, ms);
};

export const measuring = () => !!kept && kept.until > Date.now();
export const measurementStatus = () => (measuring() ? 'active' : kept ? 'saved' : 'empty');
let expiry: ReturnType<typeof setTimeout> | undefined;
export const subscribeSpeed = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

function save() {
  try {
    if (kept) localStorage.setItem(KEY, JSON.stringify(kept));
  } catch {
    // Measurement never matters more than the session; it continues in memory.
  }
}
const hidden = () => {
  if (document.visibilityState === 'hidden') save();
};
function observe() {
  clearTimeout(expiry);
  if (kept)
    expiry = setTimeout(stopSpeed, Math.min(MEASURE_FOR_MS, Math.max(0, kept.until - Date.now())));
  if (typeof PerformanceObserver === 'undefined' || observer) return;
  observer = new PerformanceObserver((list) => {
    if (!kept || !measuring()) return;
    for (const entry of list.getEntries())
      if (entry.entryType === 'longtask') {
        add(kept.blocked, entry.duration);
        if (syncing) kept.blocked.duringSync++;
      } else if (/^(pointerup|click)$/.test(entry.name))
        push(kept.taps, entry.duration, MAX_EVENTS);
      else if (/^(keydown|input)$/.test(entry.name)) push(kept.keys, entry.duration, MAX_EVENTS);
  });
  for (const options of [
    { type: 'longtask' },
    { type: 'event', durationThreshold: 16 } as PerformanceObserverInit,
  ])
    try {
      observer.observe(options);
    } catch {
      // Safari and Firefox lack one or both; the steps themselves are still measured.
    }
  document.addEventListener('visibilitychange', hidden);
}
function release() {
  clearTimeout(expiry);
  observer?.disconnect();
  observer = undefined;
  pending = undefined;
  if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', hidden);
}

/** Continues a measurement that was on when Kotoba closed. */
export function resumeSpeed() {
  try {
    const text = localStorage.getItem(KEY);
    if (!text) return;
    const value = JSON.parse(text) as Stored;
    if (!Array.isArray(value.steps) || !Array.isArray(value.taps) || !Array.isArray(value.keys))
      throw new TypeError('Unreadable measurement');
    kept = value;
    if (measuring()) observe();
  } catch {
    clearSpeed();
  }
}
export function startSpeed() {
  kept = empty();
  save();
  observe();
  listeners.forEach((listener) => listener());
}
/** Stops measuring and keeps what was measured for the next report. */
export function stopSpeed() {
  if (kept) kept.until = Math.min(kept.until, Date.now());
  release();
  save();
  listeners.forEach((listener) => listener());
}
export function clearSpeed() {
  release();
  kept = undefined;
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Nothing was stored.
  }
  listeners.forEach((listener) => listener());
}

/** Notes when synchronization runs, so slow steps beside it can be told apart. */
export function duringSync<T>(work: () => Promise<T>): Promise<T> {
  syncing++;
  const start = performance.now();
  return work().finally(() => {
    syncing--;
    if (kept && measuring()) add(kept.sync, performance.now() - start);
  });
}

/** The learner's input. The step ends with `stepShown`, or `stepFailed` when nothing came of it. */
export function stepStarted(
  action: SpeedAction,
  exercise: ExerciseId,
  mode: SpeedMode,
  beside: { audio?: boolean; readings?: boolean } = {},
) {
  if (!measuring()) return;
  const now = performance.now();
  const event = typeof window === 'undefined' ? undefined : window.event;
  // An event's own time also covers the wait for a busy page.
  const stamp = event?.timeStamp;
  const start = stamp && stamp <= now && now - stamp < 60_000 ? stamp : now;
  pending = {
    action,
    exercise,
    mode,
    start,
    delay: now - start,
    sync: syncing > 0,
    audio: !!beside.audio,
    readings: !!beside.readings,
  };
}
export function stepSaved() {
  if (pending) pending.saved = performance.now() - pending.start;
}
export function stepFailed() {
  pending = undefined;
}
/** Called when the result is rendered; the step ends once the browser has painted it. */
export function stepShown() {
  const step = pending;
  if (!step) return;
  pending = undefined;
  requestAnimationFrame(() =>
    setTimeout(() => {
      if (!kept || !measuring()) return;
      const { start, ...rest } = step;
      push(
        kept.steps,
        {
          ...rest,
          sync: rest.sync || syncing > 0,
          shown: performance.now() - start,
        },
        MAX_STEPS,
      );
    }),
  );
}

const summary = (values: number[]) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const at = (share: number) =>
    round(sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * share) - 1)]);
  return {
    count: sorted.length,
    median: at(0.5),
    p95: at(0.95),
    p99: at(0.99),
    worst: round(sorted.at(-1)!),
    over100: sorted.filter((value) => value > 100).length,
    over500: sorted.filter((value) => value > 500).length,
  };
};
const fixed = <T extends string>(value: unknown, list: readonly T[]) =>
  list.includes(value as T) ? (value as T) : ('other' as const);
const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;
const measured = (name: string) => {
  const entry =
    typeof performance.getEntriesByName === 'function'
      ? performance.getEntriesByName(name)[0]
      : undefined;
  return entry ? round(entry.duration || entry.startTime) : null;
};

/** The part of the report about speed: durations in milliseconds, counts and fixed words. */
export function speedReport() {
  const startup = {
    readyMs: measured('kotoba:local-ready'),
    firstPaintMs: measured('first-contentful-paint'),
    databaseOpenMs: measured('kotoba:database-initialize'),
    // The first visit after an update downloads and compiles; later ones come from the cache.
    fromCache: !!globalThis.navigator?.serviceWorker?.controller,
    processors: globalThis.navigator?.hardwareConcurrency ?? null,
    memoryGB: (globalThis.navigator as { deviceMemory?: number })?.deviceMemory ?? null,
  };
  if (!kept) return { measured: false as const, startup };
  // Stored text is checked again: only numbers, yes/no and known words leave this function.
  const steps = kept.steps.filter((step) => isTime(step.shown));
  const groups = new Map<string, Step[]>();
  for (const step of steps) {
    const key = JSON.stringify([
      fixed(step.action, actions),
      fixed(step.exercise, exerciseIds),
      fixed(step.mode, modes),
    ]);
    groups.set(key, [...(groups.get(key) ?? []), step]);
  }
  const shown = (list: Step[]) => summary(list.map((step) => step.shown));
  return {
    measured: true as const,
    startup,
    minutes: Math.round((Math.min(Date.now(), kept.until) - kept.startedAt) / 60_000),
    all: shown(steps),
    duringSync: shown(steps.filter((step) => step.sync === true)),
    withoutSync: shown(steps.filter((step) => step.sync !== true)),
    duringAudio: shown(steps.filter((step) => step.audio === true)),
    duringReadings: shown(steps.filter((step) => step.readings === true)),
    steps: [...groups].map(([key, list]) => {
      const [action, exercise, mode] = JSON.parse(key) as string[];
      return {
        action,
        exercise,
        mode,
        shown: shown(list),
        saved: summary(list.flatMap((step) => (isTime(step.saved) ? [step.saved] : []))),
        inputDelay: summary(list.map((step) => step.delay).filter(isTime)),
      };
    }),
    taps: summary(kept.taps.filter(isTime)),
    keys: summary(kept.keys.filter(isTime)),
    blocked: {
      count: Number(kept.blocked?.count) || 0,
      totalMs: round(Number(kept.blocked?.total) || 0),
      worstMs: round(Number(kept.blocked?.worst) || 0),
      duringSync: Number(kept.blocked?.duringSync) || 0,
    },
    synchronization: {
      count: Number(kept.sync?.count) || 0,
      totalMs: round(Number(kept.sync?.total) || 0),
      worstMs: round(Number(kept.sync?.worst) || 0),
    },
  };
}
