import Dexie, { type Table } from 'dexie';
import { cloud, cloudConfig } from '../sync/client';

const MAX_BYTES = 32 * 1024 * 1024;
const MAX_RECORDS = 300;
export class AudioCache extends Dexie {
  recordings!: Table<{ key: string; blob: Blob; used: number; bytes: number }, string>;
  constructor(name = 'kotoba-audio') {
    super(name);
    this.version(1).stores({ recordings: 'key,used' });
  }
  async getAudio(key: string) {
    const entry = await this.recordings.get(key);
    if (entry) {
      await this.recordings.update(key, { used: Date.now() });
      return entry.blob;
    }
  }
  async saveAudio(key: string, blob: Blob) {
    if (blob.size > 1024 * 1024) return;
    await this.transaction('rw', this.recordings, async () => {
      await this.recordings.put({ key, blob, bytes: blob.size, used: Date.now() });
      const entries = await this.recordings.orderBy('used').toArray();
      let bytes = entries.reduce((n, e) => n + e.bytes, 0),
        count = entries.length;
      for (const entry of entries) {
        if (bytes <= MAX_BYTES && count <= MAX_RECORDS) break;
        await this.recordings.delete(entry.key);
        bytes -= entry.bytes;
        count--;
      }
    });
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
): Promise<Blob | undefined> {
  const key = recordingKey(text, voice, source);
  try {
    const cached = await audioCache.getAudio(key);
    if (cached) return cached;
  } catch {
    /* Cache/storage denial must not block local voice fallback. */
  }
  if (!cloud || !navigator.onLine || signal.aborted) return;
  const {
    data: { session },
  } = await cloud.auth.getSession();
  if (!session || signal.aborted) return;
  // Read binary directly: functions-js treats audio/mpeg as text in some releases.
  const response = await fetch(`${cloudConfig.url}/functions/v1/japanese-audio`, {
    method: 'POST',
    signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
    headers: {
      Authorization: `Bearer ${session.access_token}`,
      apikey: cloudConfig.key!,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ text, voice }),
  });
  if (!response.ok || !response.headers.get('Content-Type')?.startsWith('audio/')) return;
  const data = await response.blob();
  if (data.size > 1024 * 1024) return;
  try {
    await audioCache.saveAudio(key, data);
  } catch {
    /* Playback still works without cache. */
  }
  return data;
}
