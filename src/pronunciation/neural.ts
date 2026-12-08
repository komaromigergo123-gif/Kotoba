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
export async function neuralAudio(
  text: string,
  voice: string,
  signal: AbortSignal,
  source?: AudioSource,
  report: (source: 'Neural cache' | 'Azure' | '', reason: string) => void = () => {},
): Promise<Blob | undefined> {
  const key = recordingKey(text, voice, source);
  try {
    const cached = await audioCache.getAudio(key);
    if (cached) {
      report('Neural cache', '');
      return cached;
    }
  } catch {
    /* Cache/storage denial must not block local voice fallback. */
  }
  if (signal.aborted) return;
  if (!cloud || !navigator.onLine) {
    report(
      '',
      !navigator.onLine ? 'Offline; recording not cached.' : 'Neural service is not configured.',
    );
    return;
  }
  const {
    data: { session },
  } = await cloud.auth.getSession();
  if (signal.aborted) return;
  if (!session) {
    report('', 'Sign in to generate uncached neural audio.');
    return;
  }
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
      report(
        '',
        response.status === 429
          ? 'Neural generation quota reached.'
          : response.status === 401 || response.status === 403
            ? 'Neural authorization was rejected.'
            : 'Neural service returned no playable audio (HTTP ' + response.status + ').',
      );
      return;
    }
    data = await response.blob();
  } finally {
    deadline.dispose();
  }
  if (!data.size || data.size > 1024 * 1024) {
    report('', 'Neural recording has an invalid size.');
    return;
  }
  try {
    await audioCache.saveAudio(key, data);
  } catch {
    /* Playback still works without cache. */
  }
  report('Azure', '');
  return data;
}
