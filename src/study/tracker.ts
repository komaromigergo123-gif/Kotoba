import {
  localDay,
  mergeStudyTime,
  sumStudyTime,
  type StudyActivity,
  type StudyTime,
} from './ledger';
import { StaleGenerationError, type Generation } from './generation';

export const checkpointMs = 30_000;
// Allow ordinary scheduling jitter. A late timer or a discontinuity between clocks
// is ambiguous after sleep, process suspension or a system clock adjustment.
const clockToleranceMs = 2000;

type Capture = {
  mono: number;
  wall: number;
};

type Runtime = {
  changed?: () => void;
  clock: () => Capture;
  foreground: () => boolean;
  lock: (signal: AbortSignal, hold: () => Promise<void>) => Promise<void>;
  /** Reads the current ledger generation when the clock starts. */
  generation: () => Promise<Generation>;
  /** Saves rows only if the ledger is still `generation`; otherwise throws StaleGenerationError. */
  save: (rows: StudyTime[], generation: Generation) => Promise<void>;
};

export class StudyTracker {
  private activity?: StudyActivity;
  private since?: Capture;
  private request?: AbortController;
  private release?: () => void;
  private timer?: ReturnType<typeof setTimeout>;
  private suspended = false;
  private rows = new Map<string, StudyTime>();
  private pending = new Map<string, StudyTime>();
  /** Ledger generation the accumulated rows belong to (A37); undefined before the first start. */
  private generation?: Generation;

  constructor(private runtime: Runtime) {}

  setActivity(activity?: StudyActivity) {
    if (!this.runtime.foreground()) {
      this.since = undefined;
      this.pause();
    } else if (!activity) this.pause();
    else if (this.activity) {
      this.capture();
      if (
        activity.sessionId !== this.activity.sessionId ||
        activity.groupId !== this.activity.groupId ||
        activity.packId !== this.activity.packId
      )
        this.flush();
    }
    this.activity = activity;
    if (activity) this.resume();
  }

  resume() {
    if (!this.activity || this.suspended || !this.runtime.foreground() || this.request) return;
    const request = new AbortController();
    this.request = request;
    void this.runtime
      .lock(request.signal, async () => {
        if (this.request !== request || !this.activity || !this.runtime.foreground()) return;
        const generation = await this.runtime.generation();
        if (this.request !== request || !this.activity || !this.runtime.foreground()) return;
        if (this.generation !== undefined && generation !== this.generation) this.discard();
        this.generation = generation;
        await new Promise<void>((release) => {
          this.release = release;
          this.since = this.runtime.clock();
          this.runtime.changed?.();
          this.schedule();
        });
      })
      .catch(() => {
        // An aborted wait or unavailable Web Locks API must never start a second clock.
      })
      .finally(() => {
        if (this.request === request) this.request = undefined;
      });
  }

  pause() {
    this.capture();
    this.since = undefined;
    clearTimeout(this.timer);
    this.request?.abort();
    this.request = undefined;
    this.release?.();
    this.release = undefined;
    this.flush();
    this.runtime.changed?.();
  }

  suspend() {
    this.suspended = true;
    this.pause();
  }

  wake() {
    this.suspended = false;
    this.resume();
  }

  private schedule() {
    this.timer = setTimeout(() => {
      if (!this.runtime.foreground()) {
        // If a lifecycle event was missed, we cannot tell when focus was lost.
        this.since = undefined;
        this.pause();
        return;
      }
      this.capture();
      this.flush();
      this.schedule();
    }, checkpointMs);
  }

  private capture() {
    const start = this.since;
    const activity = this.activity;
    if (!start || !activity) return;
    const end = this.runtime.clock();
    this.since = end;
    this.split(start, end, (day, ms) => this.add(activity, day, ms));
  }

  /** Project the same interval as capture without advancing the clock or creating rows.
   * Keep cumulative checkpoints in the union until the live query catches up. */
  preview(day: string, generation: Generation, committed: StudyTime[]) {
    if (generation !== this.generation) return sumStudyTime(committed);
    const local = [...this.rows.values()].filter((row) => row.day === day);
    let total = sumStudyTime(mergeStudyTime(committed, local));
    if (this.since && this.runtime.foreground()) {
      this.split(this.since, this.runtime.clock(), (date, ms) => {
        if (date === day) total += ms;
      });
    }
    return total;
  }

  get running() {
    return !!this.since;
  }

  private split(start: Capture, end: Capture, visit: (day: string, ms: number) => void) {
    // Truncate the samples rather than each duration so fractional milliseconds
    // aren't lost on every question transition.
    const duration = Math.floor(end.mono) - Math.floor(start.mono);
    const wallElapsed = end.wall - start.wall;
    if (
      duration <= 0 ||
      duration > checkpointMs + clockToleranceMs ||
      Math.abs(duration - wallElapsed) > clockToleranceMs
    )
      return;

    // Use wall time only to place monotonic elapsed time on the local calendar.
    const midnight = new Date(start.wall);
    midnight.setHours(24, 0, 0, 0);
    const first = Math.max(0, Math.min(duration, +midnight - start.wall));
    visit(localDay(start.wall), first);
    visit(localDay(+midnight), duration - first);
  }

  private add(activity: StudyActivity, day: string, durationMs: number) {
    if (!durationMs) return;
    const key = JSON.stringify([
      day,
      activity.packId,
      activity.sessionId,
      activity.groupId,
      activity.exercise,
    ]);
    const old = this.rows.get(key);
    const row = {
      ...activity,
      day,
      id: old?.id ?? crypto.randomUUID(),
      durationMs: (old?.durationMs ?? 0) + durationMs,
    };
    this.rows.set(key, row);
    this.pending.set(key, row);
  }

  /** Drops time recorded under a replaced ledger; later time starts new rows. */
  private discard() {
    this.rows.clear();
    this.pending.clear();
  }

  private flush() {
    if (!this.pending.size || this.generation === undefined) return;
    const batch = this.pending;
    const generation = this.generation;
    this.pending = new Map();
    void this.runtime.save([...batch.values()], generation).catch((error: unknown) => {
      if (error instanceof StaleGenerationError) {
        // The ledger was reset or replaced (this or another tab, or synchronization). Time
        // accumulated under the old generation is discarded, and counting restarts from now.
        if (this.generation === generation) {
          this.discard();
          this.generation = error.current;
          if (this.since) this.since = this.runtime.clock();
          this.runtime.changed?.();
        }
        return;
      }
      for (const [key, row] of batch)
        if (row.durationMs > (this.pending.get(key)?.durationMs ?? 0)) this.pending.set(key, row);
    });
  }
}
