import type { Example, PronunciationPreferences, Session, Word } from '../domain/models';
import { protectedAnswers } from '../practice/readings';
import {
  connection,
  MAX_CHARACTERS,
  PREFETCH_CURRENT_PER_MINUTE,
  PREFETCH_PER_MINUTE,
  PREFETCH_TOTAL_PER_MINUTE,
  prefetchQuestions,
  recentRequests,
} from './capacity';
import {
  foregroundGenerating,
  neuralAccount,
  neuralRejected,
  neuralSession,
  neuralThrottledUntil,
  prefetchNeuralAudio,
  recordingKey,
  resetNeuralRequests,
  type AudioSource,
} from './neural';
import { usageCheck } from './accountUsage';
import { cloud } from '../sync/client';
import { vocabularySpeech } from './policy';

/** Questions whose audio is prepared at most: the current one first, then the next four. */
export const PREFETCH_QUESTIONS = 5;
const FOREGROUND_WAIT_MS = 250;
/** Rechecks a pause that normally ends with an event (online, sign-in, connection change). */
const IDLE_RECHECK_MS = 60_000;
const FAILURE_WAIT_MS = 15_000;

export type PrefetchItem = {
  text: string;
  voice: string;
  source?: AudioSource;
  /** On screen now: may use capacity that upcoming questions leave free. */
  current?: boolean;
};
type Spoken = { word: Word; example?: Pick<Example, 'japanese'> };

/** Word before sentence for each entry, each recording once, exactly as playback keys it. */
function plan(entries: (Spoken & { current: boolean })[], preferences: PronunciationPreferences) {
  // Manual playback counts too (59A): only disabled or local-only audio prepares nothing.
  if (!preferences.enabled || preferences.provider === 'local') return [];
  const voice = preferences.neuralVoice ?? 'ja-JP-NanamiNeural';
  const seen = new Set<string>();
  return entries
    .flatMap(({ word, example, current }): PrefetchItem[] => [
      {
        text: vocabularySpeech(word),
        voice,
        source: { text: word.japanese, reading: word.reading },
        current,
      },
      ...(example ? [{ text: example.japanese, voice, current }] : []),
    ])
    .filter((item) => {
      const id = key(item);
      if (!item.text.trim() || item.text.length > MAX_CHARACTERS || seen.has(id)) return false;
      seen.add(id);
      return true;
    });
}

/**
 * The recordings the learner can hear in the current question and is likely to hear in the next
 * ones, whether automatic or by tapping a speaker (v0.17.0): each question's word and example
 * sentence, and every word of a matching board that is on screen. Nothing is prepared for exams,
 * protected checks or assessments. Preparing never plays.
 */
export function prefetchPlan(
  session: Session,
  preferences: PronunciationPreferences,
  questions = PREFETCH_QUESTIONS,
) {
  const config = session.config;
  if (
    session.status !== 'active' ||
    (config.mode && config.mode !== 'practice') ||
    protectedAnswers(config)
  )
    return [];
  return plan(
    session.questions
      .slice(session.index, session.index + questions)
      .flatMap((q, i): (Spoken & { current: boolean })[] => {
        const current = i === 0;
        if (q.exercise === 'matching')
          return current ? q.targets.map((word) => ({ word, current })) : [];
        const [word] = q.targets;
        return word ? [{ word, example: q.example, current }] : [];
      }),
    preferences,
  );
}

/** An introduction's word and example, then the next words of its group. */
export const introductionPlan = (
  entries: Spoken[],
  preferences: PronunciationPreferences,
  questions = PREFETCH_QUESTIONS,
) =>
  plan(
    entries.slice(0, questions).map((entry, i) => ({ ...entry, current: i === 0 })),
    preferences,
  );

/**
 * Prepares neural recordings one at a time, in order, while playback has priority. A new plan
 * replaces the queue and stops a request that is no longer wanted; `stop` ends all work. When it
 * cannot continue (offline, signed out, throttled, out of the minute's capacity, a failing
 * service) it keeps the queue and goes on by itself once that ends (v0.17.0); only a rejected
 * sign-in waits for a new session.
 */
export class AudioPrefetcher {
  private queue: PrefetchItem[] = [];
  private current?: { key: string; controller: AbortController };
  private running = false;
  private generated: number[] = [];
  private resume?: () => void;
  private failures = new Map<string, number>();
  constructor(
    private prefetch = prefetchNeuralAudio,
    private account = neuralAccount,
    private now = () => Date.now(),
    private online = () => typeof navigator === 'undefined' || navigator.onLine,
    private busy = foregroundGenerating,
    private allowed = () => prefetchQuestions() > 0,
  ) {}
  schedule(items: PrefetchItem[]) {
    this.queue = [...items];
    this.failures.clear();
    const wanted = new Set(items.map(key));
    if (this.current && !wanted.has(this.current.key)) this.current.controller.abort();
    if (this.current) this.queue = this.queue.filter((item) => key(item) !== this.current?.key);
    this.wake();
    void this.run();
  }
  stop() {
    this.queue = [];
    this.current?.controller.abort();
    this.wake();
  }
  /** Re-evaluates a pause now: back online, signed in, or another connection. */
  wake() {
    this.resume?.();
  }
  /** Requests made within the last minute (for tests and diagnostics). */
  recent() {
    const since = this.now() - 60_000;
    this.generated = this.generated.filter((time) => time > since);
    return this.generated.length;
  }
  private pause(ms: number) {
    return new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.resume = undefined;
        resolve();
      };
      const timer = setTimeout(done, Math.min(ms, IDLE_RECHECK_MS));
      this.resume = done;
    });
  }
  /** Milliseconds until the minute's capacity allows this item, or 0. */
  private capacityWait(item: PrefetchItem) {
    const limit = item.current ? PREFETCH_CURRENT_PER_MINUTE : PREFETCH_PER_MINUTE;
    const now = this.now();
    const all = recentRequests(now);
    const waits = [
      this.recent() >= limit ? this.generated[this.recent() - limit] : undefined,
      all.length >= PREFETCH_TOTAL_PER_MINUTE
        ? all[all.length - PREFETCH_TOTAL_PER_MINUTE]
        : undefined,
    ].flatMap((time) => (time === undefined ? [] : [time + 60_000 - now + 1]));
    return Math.max(0, ...waits);
  }
  /** Why nothing may be requested now, as the time until it is worth looking again. */
  private async blocked(item: PrefetchItem) {
    if (!this.online() || !this.allowed()) return IDLE_RECHECK_MS;
    if (this.busy()) return FOREGROUND_WAIT_MS;
    const capacity = this.capacityWait(item);
    if (capacity) return capacity;
    const account = await this.account();
    if (!account || neuralRejected(account)) return IDLE_RECHECK_MS;
    // The account's other devices may have used the month's share (v0.17.1).
    await usageCheck();
    if (!this.allowed()) return IDLE_RECHECK_MS;
    return Math.max(0, neuralThrottledUntil(account) - Date.now());
  }
  private async run() {
    if (this.running) return;
    this.running = true;
    try {
      while (this.queue.length) {
        const next = this.queue[0];
        const wait = await this.blocked(next);
        if (this.queue[0] !== next) continue; // Replaced while the account was read.
        if (wait) {
          await this.pause(wait);
          continue;
        }
        const item = this.queue.shift()!;
        const id = key(item);
        const controller = new AbortController();
        this.current = { key: id, controller };
        // Every request started counts toward the budget, also one stopped later.
        const outcome = await this.prefetch(
          item.text,
          item.voice,
          controller.signal,
          item.source,
          () => this.generated.push(this.now()),
        );
        this.current = undefined;
        // A newer plan or a stop aborts what it no longer wants; anything else stays first.
        if (controller.signal.aborted) continue;
        if (outcome === 'throttled' || outcome === 'rejected') this.queue.unshift(item);
        if (outcome === 'unavailable') {
          // One more try after a pause, then the next recording; never a tight loop.
          const failures = (this.failures.get(id) ?? 0) + 1;
          this.failures.set(id, failures);
          if (failures < 2) this.queue.unshift(item);
          if (this.queue.length) await this.pause(FAILURE_WAIT_MS);
        }
      }
    } finally {
      this.current = undefined;
      this.running = false;
    }
  }
}
const key = (item: PrefetchItem) => recordingKey(item.text, item.voice, item.source);

export const audioPrefetch = new AudioPrefetcher();
if (typeof window !== 'undefined') window.addEventListener('online', () => audioPrefetch.wake());
connection()?.addEventListener?.('change', () => audioPrefetch.wake());
cloud?.auth.onAuthStateChange?.((event, session) => {
  // Logout isolation: nothing prepared or in flight survives the account that requested it.
  if (event === 'SIGNED_OUT') {
    audioPrefetch.stop();
    resetNeuralRequests();
    return;
  }
  neuralSession(session);
  audioPrefetch.wake();
});
