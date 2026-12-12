import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { checkpointMs, StudyTracker } from './tracker';
import { StaleGenerationError } from './generation';
import {
  formatStudyTime,
  mergeStudyTime,
  sumStudyTime,
  summarizeStudyTime,
  type StudyTime,
} from './ledger';

let wall: number;
let mono: number;
let foreground: boolean;
let rows: StudyTime[];
let pending: Promise<void>;
let generation: string | null;
let save: ReturnType<typeof vi.fn<(batch: StudyTime[], expected: string | null) => Promise<void>>>;

function controller() {
  const tracker = new StudyTracker({
    clock: () => ({ mono, wall }),
    foreground: () => foreground,
    lock: (signal, hold) => {
      const queued = pending.then(() => {
        if (!signal.aborted) return hold();
      });
      pending = queued;
      return queued;
    },
    generation: async () => generation,
    save,
  });
  return tracker;
}

async function advance(ms: number, clockMs = ms) {
  wall += ms;
  mono += clockMs;
  await vi.advanceTimersByTimeAsync(0);
}

beforeEach(() => {
  vi.useFakeTimers();
  wall = new Date(2026, 11, 3, 10).getTime();
  mono = 0;
  foreground = true;
  rows = [];
  pending = Promise.resolve();
  generation = null;
  save = vi.fn(async (batch, expected) => {
    if (expected !== generation) throw new StaleGenerationError(generation);
    rows = mergeStudyTime(rows, batch);
  });
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

it('counts answers, reveals and feedback until exit; ordinary time has no inferred pack', async () => {
  const tracker = controller();
  tracker.setActivity({ sessionId: 'practice', exercise: 'mental' });
  await advance(0);
  await advance(4000);
  tracker.setActivity({ sessionId: 'practice', exercise: 'mental' });
  await advance(3000); // Feedback remains the same rendered exercise.
  tracker.setActivity();
  await advance(12000);
  expect(rows).toEqual([
    expect.objectContaining({ sessionId: 'practice', exercise: 'mental', durationMs: 7000 }),
  ]);
  expect(rows[0].packId).toBeUndefined();
  expect(save).toHaveBeenCalledTimes(1);
});

it.each(['blur', 'hidden', 'freeze', 'pagehide'])(
  'pauses idempotently across %s and resumes only in foreground',
  async (event) => {
    const tracker = controller();
    tracker.setActivity({ groupId: 'group', packId: 'pack', exercise: 'introduction' });
    await advance(0);
    await advance(6000);
    foreground = false;
    const lifecycle = event === 'freeze' || event === 'pagehide';
    if (lifecycle) tracker.suspend();
    else tracker.pause();
    tracker.pause();
    await advance(50000);
    tracker.resume();
    await advance(5000);
    foreground = true;
    if (lifecycle) tracker.wake();
    else tracker.resume();
    await advance(0);
    await advance(4000);
    tracker.setActivity();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      durationMs: 10000,
      exercise: 'introduction',
      groupId: 'group',
      packId: 'pack',
    });
  },
);

it('checkpoints during uninterrupted thinking and drops an ambiguous suspended gap', async () => {
  const tracker = controller();
  tracker.setActivity({ sessionId: 'exam', packId: 'pack', exercise: 'word-building' });
  await advance(0);
  wall += checkpointMs;
  mono += checkpointMs;
  await vi.advanceTimersByTimeAsync(checkpointMs);
  expect(sumStudyTime(rows)).toBe(checkpointMs);
  await advance(8 * 60 * 60 * 1000, 1000);
  tracker.pause();
  expect(sumStudyTime(rows)).toBe(checkpointMs);
  tracker.resume();
  await advance(0);
  await advance(40_000); // A system that also advances its monotonic clock during sleep.
  tracker.suspend();
  expect(sumStudyTime(rows)).toBe(checkpointMs);
});

it('holds one clock across tabs and counts a matching round once through retries', async () => {
  const first = controller();
  const second = controller();
  const round = { sessionId: 'matching', exercise: 'matching' } as const;
  first.setActivity(round);
  second.setActivity(round);
  await advance(0);
  await advance(7000);
  expect(first.preview('2026-12-03', generation, rows)).toBe(7000);
  expect(second.preview('2026-12-03', generation, rows)).toBe(0);
  first.pause();
  await advance(0);
  await advance(5000);
  second.setActivity(round);
  await advance(3000);
  second.setActivity({ sessionId: round.sessionId, exercise: 'reading' });
  await advance(4000);
  second.setActivity();
  expect(sumStudyTime(rows.filter((row) => row.exercise === 'matching'))).toBe(15000);
  expect(sumStudyTime(rows)).toBe(19000);
});

it('splits at local midnight and combines a reopened session without replaying prior checkpoints', async () => {
  wall = new Date(2026, 10, 30, 23, 59, 57).getTime();
  const first = controller();
  const activity = { sessionId: 'continued', packId: 'pack', exercise: 'matching' } as const;
  first.setActivity(activity);
  await advance(0);
  await advance(9000);
  first.suspend();
  expect(first.preview('2026-12-01', generation, [])).toBe(6000);
  const backup = structuredClone(rows);
  await advance(100000);
  const reopened = controller();
  reopened.setActivity(activity);
  await advance(0);
  await advance(4000);
  reopened.setActivity();
  const summary = summarizeStudyTime(mergeStudyTime(backup, rows), wall);
  expect(summary.byDay).toEqual(
    new Map([
      ['2026-11-30', 3000],
      ['2026-12-01', 10000],
    ]),
  );
  expect(summary).toMatchObject({ today: 10000, week: 13000, month: 10000, total: 13000 });
  expect(summary.byPack.get('pack')).toBe(13000);
  expect(summary.byExercise.get('matching')).toBe(13000);
  expect(summary.byWeek).toEqual(new Map([['2026-11-30', 13000]]));
  expect(summary.byMonth).toEqual(
    new Map([
      ['2026-11', 3000],
      ['2026-12', 10000],
    ]),
  );
});

it.each([
  [24000, '24s'],
  [222000, '3m 42s'],
  [5040000, '1h 24m'],
  [45360000, '12h 36m'],
  [750, '<1s'],
] as const)('formats %i milliseconds as %s', (ms, label) =>
  expect(formatStudyTime(ms)).toBe(label),
);

it('discards time held under a replaced ledger generation and restarts counting (A37)', async () => {
  const tracker = controller();
  tracker.setActivity({ sessionId: 'old', exercise: 'mental' });
  await advance(0);
  await advance(4000);
  // Another tab resets progress: the ledger moves to a new generation before this tab saves.
  generation = 'reset';
  rows = [];
  tracker.setActivity();
  await advance(0);
  expect(rows).toEqual([]);
  tracker.setActivity({ sessionId: 'new', exercise: 'mental' });
  await advance(0);
  await advance(3000);
  tracker.setActivity();
  await advance(0);
  expect(rows).toEqual([expect.objectContaining({ sessionId: 'new', durationMs: 3000 })]);
  expect(save).toHaveBeenLastCalledWith(expect.anything(), 'reset');
});

it('fences a checkpoint in flight when the ledger is replaced mid-interval (A37)', async () => {
  const tracker = controller();
  tracker.setActivity({ sessionId: 'held', exercise: 'mental' });
  await advance(0);
  generation = 'restored';
  wall += checkpointMs;
  mono += checkpointMs;
  await vi.advanceTimersByTimeAsync(checkpointMs); // The periodic checkpoint is rejected as stale.
  expect(save).toHaveBeenCalledWith(expect.anything(), null);
  expect(rows).toEqual([]);
  await advance(2000);
  tracker.setActivity();
  await advance(0);
  // Only time after the rejection is kept, now under the restored generation.
  expect(rows).toEqual([expect.objectContaining({ sessionId: 'held', durationMs: 2000 })]);
});

it('projects only eligible seconds across checkpoint lag, suspension, sync and reset', async () => {
  const tracker = controller();
  const day = '2026-12-03';
  const live = () => tracker.preview(day, generation, rows);
  tracker.setActivity({ exercise: 'reading' });
  await advance(0);
  for (let n = 1; n <= 30; n++) {
    await advance(1000);
    expect(live()).toBe(n * 1000);
  }
  expect(save).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(checkpointMs);
  expect(save).toHaveBeenCalledTimes(1);
  expect(tracker.preview(day, generation, [])).toBe(30000);
  expect(live()).toBe(30000);
  rows.push({ ...rows[0], id: 'remote', durationMs: 5000 });
  await advance(1000);
  expect(live()).toBe(36000);
  tracker.suspend();
  await advance(8000);
  expect(live()).toBe(36000);
  tracker.wake();
  await advance(0);
  await advance(1000);
  expect(live()).toBe(37000);
  generation = 'replacement';
  rows = [];
  expect(live()).toBe(0);
});
