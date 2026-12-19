import type { PronunciationPreferences, Session } from '../domain/models';
import { protectedAnswers } from '../practice/readings';
import {
  foregroundGenerating,
  neuralAccount,
  neuralRefused,
  prefetchNeuralAudio,
  recordingKey,
  resetNeuralRequests,
  type AudioSource,
} from './neural';
import { cloud } from '../sync/client';
import { vocabularySpeech } from './policy';

/** Questions whose audio is prepared: the current one first, then the next four (v0.16.4). */
export const PREFETCH_QUESTIONS = 5;
/**
 * Optional generations per rolling minute. The server allows 20 requests per account per minute
 * for all playback; prefetch keeps well below that so foreground playback is never starved.
 */
export const PREFETCH_PER_MINUTE = 8;
const FOREGROUND_WAIT_MS = 250;

export type PrefetchItem = { text: string; voice: string; source?: AudioSource };

/**
 * The recordings a practice session's automatic audio will play for its current and next
 * questions: each question's word (with its authored source, as playback keys it) and, when
 * sentence audio follows, its example sentence. Nothing is prepared for official exams, protected
 * checks or assessments, for manual-only or local audio, or for matching boards, which have no
 * automatic audio.
 */
export function prefetchPlan(session: Session, preferences: PronunciationPreferences) {
  const config = session.config;
  if (
    session.status !== 'active' ||
    !preferences.enabled ||
    preferences.provider === 'local' ||
    (!preferences.autoWord && !preferences.autoSentence) ||
    (config.mode && config.mode !== 'practice') ||
    protectedAnswers(config)
  )
    return [];
  const voice = preferences.neuralVoice ?? 'ja-JP-NanamiNeural';
  const items: PrefetchItem[] = [];
  for (const q of session.questions.slice(session.index, session.index + PREFETCH_QUESTIONS)) {
    if (q.exercise === 'matching') continue;
    const target = q.targets[0];
    if (!target) continue;
    if (preferences.autoWord)
      items.push({
        text: vocabularySpeech(target),
        voice,
        source: { text: target.japanese, reading: target.reading },
      });
    if (preferences.autoSentence && q.example?.japanese.trim())
      items.push({ text: q.example.japanese, voice });
  }
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = recordingKey(item.text, item.voice, item.source);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Prepares neural recordings one at a time, in order, while playback has priority. A new plan
 * replaces the queue and stops a request that is no longer wanted; `stop` ends all work. A quota
 * or authorization refusal stops prefetch for that account until the page reloads, and nothing
 * is requested offline, signed out or once the pacing budget is spent.
 */
export class AudioPrefetcher {
  private queue: PrefetchItem[] = [];
  private current?: { key: string; controller: AbortController };
  private running = false;
  private generated: number[] = [];
  private wake?: () => void;
  constructor(
    private prefetch = prefetchNeuralAudio,
    private account = neuralAccount,
    private now = () => Date.now(),
    private online = () => typeof navigator === 'undefined' || navigator.onLine,
    private busy = foregroundGenerating,
  ) {}
  schedule(items: PrefetchItem[]) {
    this.queue = [...items];
    const wanted = new Set(items.map((item) => recordingKey(item.text, item.voice, item.source)));
    if (this.current && !wanted.has(this.current.key)) this.current.controller.abort();
    if (this.current) this.queue = this.queue.filter((item) => key(item) !== this.current?.key);
    void this.run();
  }
  stop() {
    this.queue = [];
    this.current?.controller.abort();
    this.wake?.();
  }
  /** Requests made within the last minute (for tests and diagnostics). */
  recent() {
    const since = this.now() - 60_000;
    this.generated = this.generated.filter((time) => time > since);
    return this.generated.length;
  }
  private pause(ms: number) {
    return new Promise<void>((resolve) => {
      const timer = setTimeout(done, ms);
      function done() {
        clearTimeout(timer);
        resolve();
      }
      this.wake = done;
    });
  }
  private async run() {
    if (this.running) return;
    this.running = true;
    try {
      while (this.queue.length) {
        if (!this.online()) break;
        if (this.busy()) {
          await this.pause(FOREGROUND_WAIT_MS);
          continue;
        }
        if (this.recent() >= PREFETCH_PER_MINUTE) break;
        const account = await this.account();
        if (!account || neuralRefused(account)) break;
        const item = this.queue.shift();
        if (!item) break;
        const controller = new AbortController();
        this.current = { key: key(item), controller };
        // Every request started counts toward the budget, also one stopped later.
        const outcome = await this.prefetch(
          item.text,
          item.voice,
          controller.signal,
          item.source,
          () => this.generated.push(this.now()),
        );
        this.current = undefined;
        if (outcome === 'refused') break;
        // Offline, signed out or a failed service: no further optional requests now.
        if (outcome === 'unavailable') break;
      }
    } finally {
      this.current = undefined;
      this.running = false;
    }
  }
}
const key = (item: PrefetchItem) => recordingKey(item.text, item.voice, item.source);

export const audioPrefetch = new AudioPrefetcher();
// Logout isolation: nothing prepared or in flight survives the account that requested it.
cloud?.auth.onAuthStateChange?.((event) => {
  if (event !== 'SIGNED_OUT') return;
  audioPrefetch.stop();
  resetNeuralRequests();
});
