import Dexie, { type Table } from 'dexie';
import { cloud, cloudConfig } from '../sync/client';
import { requestDeadline } from '../app/deadline';
import { clearUsage, noteRequest } from './capacity';

export const MAX_BYTES = 500 * 1024 * 1024;
export const MAX_RECORDS = 10000;
type CacheState = { key: string; bytes: number; count: number; limit: number };
type RecordingMetadata = { key: string; used: number; bytes: number };
export class AudioCache extends Dexie {
  recordings!: Table<{ key: string; blob: Blob; used: number; bytes: number }, string>;
  entries!: Table<RecordingMetadata, string>;
  accounting!: Table<CacheState, string>;
  constructor(name = 'kotoba-audio') {
    super(name);
    this.version(1).stores({ recordings: 'key,used' });
    this.version(2)
      .stores({ entries: 'key,used', accounting: 'key' })
      .upgrade(async (tx) => {
        let bytes = 0,
          count = 0;
        const metadata: RecordingMetadata[] = [];
        // One-time migration visits one old blob at a time; recordings are never cleared.
        await tx
          .table('recordings')
          .toCollection()
          .each((entry) => {
            metadata.push({ key: entry.key, used: entry.used, bytes: entry.bytes });
            bytes += entry.bytes;
            count++;
          });
        await tx.table('entries').bulkPut(metadata);
        await tx.table('accounting').put({ key: 'state', bytes, count, limit: MAX_BYTES });
      });
  }
  async stats(): Promise<CacheState> {
    return (
      (await this.accounting.get('state')) ?? { key: 'state', bytes: 0, count: 0, limit: MAX_BYTES }
    );
  }
  async getAudio(key: string) {
    return this.transaction('rw', [this.recordings, this.entries], async () => {
      const entry = await this.recordings.get(key);
      if (entry) {
        await this.entries.update(key, { used: Date.now() });
        return entry.blob;
      }
    });
  }
  /**
   * Whether a recording is kept, marking it as used, without reading its audio (v0.17.0). The
   * recording itself decides: earlier sign-outs removed recordings but kept their entries.
   */
  async hasAudio(key: string) {
    return this.transaction('rw', [this.recordings, this.entries], async () => {
      if (!(await this.recordings.where('key').equals(key).count())) return false;
      await this.entries.update(key, { used: Date.now() });
      return true;
    });
  }
  private async evict(state: CacheState, minimum = 0) {
    let removed = 0;
    while (state.bytes > state.limit || state.count > MAX_RECORDS || removed < minimum) {
      const oldest = await this.entries.orderBy('used').limit(32).toArray();
      if (!oldest.length) break;
      for (const entry of oldest) {
        if (state.bytes <= state.limit && state.count <= MAX_RECORDS && removed >= minimum) break;
        await this.recordings.delete(entry.key);
        await this.entries.delete(entry.key);
        state.bytes -= entry.bytes;
        state.count--;
        removed++;
      }
    }
    await this.accounting.put(state);
  }
  async setLimit(bytes: number) {
    if (!Number.isSafeInteger(bytes) || bytes < 1024 * 1024 || bytes > MAX_BYTES)
      throw new Error('Choose 1–500 MiB.');
    await this.transaction('rw', [this.recordings, this.entries, this.accounting], async () => {
      await this.evict({ ...(await this.stats()), limit: bytes });
    });
  }
  async clearAudio() {
    await this.transaction('rw', [this.recordings, this.entries, this.accounting], async () => {
      const state = await this.stats();
      await this.recordings.clear();
      await this.entries.clear();
      await this.accounting.put({ ...state, bytes: 0, count: 0 });
    });
  }
  async saveAudio(key: string, blob: Blob) {
    if (blob.size > 1024 * 1024) return;
    const write = () =>
      this.transaction('rw', [this.recordings, this.entries, this.accounting], async () => {
        const state = await this.stats();
        const previous = await this.entries.get(key);
        await this.recordings.put({ key, blob, bytes: blob.size, used: Date.now() });
        await this.entries.put({ key, bytes: blob.size, used: Date.now() });
        state.bytes += blob.size - (previous?.bytes ?? 0);
        state.count += previous ? 0 : 1;
        await this.evict(state);
      });
    try {
      await write();
    } catch (error) {
      if (!(error instanceof Error) || error.name !== 'QuotaExceededError') throw error;
      await this.transaction('rw', [this.recordings, this.entries, this.accounting], async () => {
        await this.evict(await this.stats(), 32);
      });
      await write();
    }
  }
}
export const audioCache = new AudioCache();
// v1 uses authored kana for isolated vocabulary and intact authored text for sentences.
export type AudioSource = { text: string; reading?: string };
export const recordingKey = (text: string, voice: string, source?: AudioSource) =>
  JSON.stringify(['azure-v1-mp3', source?.text ?? text, source?.reading ?? '', text, voice]);
type Origin = 'Neural cache' | 'Azure' | '';
type Failure = 'throttled' | 'rejected' | 'invalid';
type Generation = { blob?: Blob; origin: Origin; reason: string; failure?: Failure };
/**
 * One network generation per recording key at a time (v0.16.4). Playback and prefetch join the
 * same request, so a prefetch in flight is reused by playback; the request is aborted only when
 * every caller that joined it has stopped waiting.
 */
const generations = new Map<
  string,
  { result: Promise<Generation>; controller: AbortController; users: number; foreground: number }
>();
/**
 * Why preparation pauses for an account (v0.17.0). An authorization failure (401, 403) lasts until
 * the account has a new session. A 429 is temporary: the first is usually the per-minute limit,
 * which clears with the next minute; repeated ones mean a longer limit and are asked less often.
 */
const rejected = new Map<string, string>();
const throttled = new Map<string, { until: number; count: number }>();
function noteThrottle(account: string) {
  const count = (throttled.get(account)?.count ?? 0) + 1;
  const now = Date.now();
  const nextMinute = (Math.floor(now / 60_000) + 1) * 60_000 + 1000;
  throttled.set(account, {
    count,
    until: count === 1 ? nextMinute : now + (count === 2 ? 5 : 60) * 60_000,
  });
  return count;
}
/** True while playback waits for a network generation, so optional prefetch yields to it. */
export const foregroundGenerating = () => [...generations.values()].some((g) => g.foreground > 0);
/** The account's sign-in was rejected; nothing is prepared until it has a new session. */
export const neuralRejected = (account: string) => rejected.has(account);
/** When a throttled account may be asked again in the background (0: now). */
export const neuralThrottledUntil = (account: string) => throttled.get(account)?.until ?? 0;
/** A new session ends an earlier authorization failure. */
export function neuralSession(session: { access_token: string; user?: { id: string } } | null) {
  const account = session?.user?.id;
  if (account && rejected.has(account) && rejected.get(account) !== session.access_token)
    rejected.delete(account);
}
/** Forget refusals and in-flight requests, for sign-out and account changes. */
export function resetNeuralRequests() {
  rejected.clear();
  throttled.clear();
  clearUsage();
  for (const generation of generations.values()) generation.controller.abort();
  generations.clear();
}

async function generate(key: string, text: string, voice: string, signal: AbortSignal) {
  if (!cloud || !navigator.onLine)
    return {
      origin: '',
      reason: !navigator.onLine
        ? 'Offline; recording not cached.'
        : 'Neural service is not configured.',
    } satisfies Generation;
  const {
    data: { session },
  } = await cloud.auth.getSession();
  if (signal.aborted) return { origin: '', reason: '' } satisfies Generation;
  if (!session)
    return {
      origin: '',
      reason: 'Sign in to generate uncached neural audio.',
    } satisfies Generation;
  // Read binary directly: functions-js treats audio/mpeg as text in some releases.
  const deadline = requestDeadline(20_000, signal);
  let data: Blob;
  noteRequest(text.length);
  try {
    const response = await fetch(`${cloudConfig.url}/functions/v1/japanese-audio`, {
      method: 'POST',
      signal: deadline.signal,
      headers: {
        Authorization: `Bearer ${session.access_token}`,
        apikey: cloudConfig.key!,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ text, voice }),
    });
    if (!response.ok || !response.headers.get('Content-Type')?.startsWith('audio/')) {
      const account = session.user?.id ?? '';
      const { status } = response;
      if (status === 429) {
        const repeated = noteThrottle(account) > 1;
        return {
          origin: '',
          failure: 'throttled',
          reason: repeated
            ? 'Neural voice limit reached. Kotoba tries again later; saved recordings still play.'
            : 'Neural voice is busy. Try again in a minute.',
        } satisfies Generation;
      }
      if (status === 401 || status === 403) {
        rejected.set(account, session.access_token);
        return {
          origin: '',
          failure: 'rejected',
          reason: 'Neural authorization was rejected. Sign in again to create new recordings.',
        } satisfies Generation;
      }
      return {
        origin: '',
        // The service will not accept this text; asking again cannot help.
        failure: status === 400 || status === 413 ? 'invalid' : undefined,
        reason: 'Neural service returned no playable audio (HTTP ' + status + ').',
      } satisfies Generation;
    }
    throttled.delete(session.user?.id ?? '');
    data = await response.blob();
  } finally {
    deadline.dispose();
  }
  if (!data.size || data.size > 1024 * 1024)
    return { origin: '', reason: 'Neural recording has an invalid size.' } satisfies Generation;
  try {
    await audioCache.saveAudio(key, data);
  } catch {
    /* Playback still works without cache. */
  }
  return { blob: data, origin: 'Azure', reason: '' } satisfies Generation;
}

/** Join the generation for `key`, starting it when none is in flight. */
function joinGeneration(
  key: string,
  text: string,
  voice: string,
  signal: AbortSignal,
  foreground: boolean,
  onRequest?: () => void,
): Promise<Generation | undefined> {
  let entry = generations.get(key);
  if (!entry) {
    onRequest?.();
    const controller = new AbortController();
    const created = {
      controller,
      users: 0,
      foreground: 0,
      result: generate(key, text, voice, controller.signal).finally(() => {
        if (generations.get(key) === created) generations.delete(key);
      }),
    };
    generations.set(key, created);
    entry = created;
  }
  const joined = entry;
  joined.users++;
  if (foreground) joined.foreground++;
  return new Promise((resolve, reject) => {
    let left = false;
    const leave = () => {
      if (left) return false;
      left = true;
      signal.removeEventListener('abort', stop);
      joined.users--;
      if (foreground) joined.foreground--;
      return true;
    };
    function stop() {
      if (!leave()) return;
      if (!joined.users) joined.controller.abort();
      resolve(undefined);
    }
    if (signal.aborted) return stop();
    signal.addEventListener('abort', stop, { once: true });
    joined.result.then(
      (result) => leave() && resolve(result),
      (error) => leave() && reject(error),
    );
  });
}

async function cachedAudio(key: string) {
  try {
    return await audioCache.getAudio(key);
  } catch {
    /* Cache/storage denial must not block local voice fallback. */
  }
}

export async function neuralAudio(
  text: string,
  voice: string,
  signal: AbortSignal,
  source?: AudioSource,
  report: (source: Origin, reason: string) => void = () => {},
): Promise<Blob | undefined> {
  const key = recordingKey(text, voice, source);
  const cached = await cachedAudio(key);
  if (cached) {
    report('Neural cache', '');
    return cached;
  }
  if (signal.aborted) return;
  const result = await joinGeneration(key, text, voice, signal, true);
  if (!result || signal.aborted) return;
  report(result.origin, result.reason);
  return result.blob;
}

export type PrefetchOutcome =
  | 'cached'
  | 'generated'
  | 'stopped'
  /** Offline, signed out, or a failed service: worth another try later. */
  | 'unavailable'
  | Failure;
/**
 * Store a recording for later playback without playing it (v0.16.4 prefetch). Never reports a
 * playback status. `cached` means the device already had it and nothing was requested.
 */
export async function prefetchNeuralAudio(
  text: string,
  voice: string,
  signal: AbortSignal,
  source?: AudioSource,
  /** Called when a new network request starts (not for a cache hit or a joined request). */
  onRequest?: () => void,
): Promise<PrefetchOutcome> {
  const key = recordingKey(text, voice, source);
  if (await audioCache.hasAudio(key).catch(() => false)) return 'cached';
  if (signal.aborted) return 'stopped';
  const result = await joinGeneration(key, text, voice, signal, false, onRequest).catch(
    () => undefined,
  );
  if (signal.aborted) return 'stopped';
  if (result?.blob) return 'generated';
  return result?.failure ?? 'unavailable';
}

/** The account neural requests would use now, or '' when signed out or unconfigured. */
export async function neuralAccount() {
  if (!cloud) return '';
  try {
    const {
      data: { session },
    } = await cloud.auth.getSession();
    return session?.user?.id ?? '';
  } catch {
    return '';
  }
}
