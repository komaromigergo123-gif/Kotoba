import Dexie, { type Table } from 'dexie';
import { cloud, cloudConfig } from '../sync/client';
import { requestDeadline } from '../app/deadline';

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
type Generation = { blob?: Blob; origin: Origin; reason: string; refused?: boolean };
/**
 * One network generation per recording key at a time (v0.16.4). Playback and prefetch join the
 * same request, so a prefetch in flight is reused by playback; the request is aborted only when
 * every caller that joined it has stopped waiting.
 */
const generations = new Map<
  string,
  { result: Promise<Generation>; controller: AbortController; users: number; foreground: number }
>();
/** Accounts whose neural requests were refused (quota or authorization); prefetch stops for them. */
const refusedAccounts = new Set<string>();
/** True while playback waits for a network generation, so optional prefetch yields to it. */
export const foregroundGenerating = () => [...generations.values()].some((g) => g.foreground > 0);
export const neuralRefused = (account: string) => refusedAccounts.has(account);
/** Forget refusals and in-flight requests, for sign-out and account changes. */
export function resetNeuralRequests() {
  refusedAccounts.clear();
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
      const refused = [401, 403, 429].includes(response.status);
      if (refused) refusedAccounts.add(session.user?.id ?? '');
      return {
        origin: '',
        refused,
        reason:
          response.status === 429
            ? 'Neural generation quota reached.'
            : response.status === 401 || response.status === 403
              ? 'Neural authorization was rejected.'
              : 'Neural service returned no playable audio (HTTP ' + response.status + ').',
      } satisfies Generation;
    }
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

/**
 * Store a recording for later playback without playing it (v0.16.4 prefetch). Never reports a
 * playback status. Resolves to `refused` after a quota or authorization refusal, `unavailable`
 * when nothing could be generated (offline, signed out, not configured, failure), `generated`
 * after a network request and `cached` when the device already had it.
 */
export async function prefetchNeuralAudio(
  text: string,
  voice: string,
  signal: AbortSignal,
  source?: AudioSource,
  /** Called when a new network request starts (not for a cache hit or a joined request). */
  onRequest?: () => void,
): Promise<'cached' | 'generated' | 'unavailable' | 'refused' | 'stopped'> {
  const key = recordingKey(text, voice, source);
  if (await cachedAudio(key)) return 'cached';
  if (signal.aborted) return 'stopped';
  const result = await joinGeneration(key, text, voice, signal, false, onRequest).catch(
    () => undefined,
  );
  if (signal.aborted) return 'stopped';
  if (result?.blob) return 'generated';
  return result?.refused ? 'refused' : 'unavailable';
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
