import { useEffect } from 'react';
import { useApp } from '../app/context';
import { connection, savesData } from '../pronunciation/capacity';
import { furiganaCache } from './dictionary';
import { analyzerFiles, downloadLock } from './files';

/** Quiet time after the library opens before the download may start. */
const QUIET_MS = 3000;
const kanji = /[㐀-䶿一-鿿豈-﫿々〆ヶ]/u;

export type Preparation = 'ready' | 'downloaded' | 'busy' | 'failed' | 'unavailable';
/**
 * Downloads the analyzer's missing files to the device copy without starting it (v0.17.0, issue
 * #22 decision 66), so the first sentence needs no download and works offline. The files stream
 * to Cache Storage; nothing is decoded and no worker runs. A sentence shown meanwhile waits for
 * the same download through the shared lock instead of repeating it.
 */
export async function prepareReadings(): Promise<Preparation> {
  if (typeof caches === 'undefined' || typeof navigator === 'undefined' || !navigator.locks)
    return 'unavailable';
  try {
    return await navigator.locks.request(downloadLock, { ifAvailable: true }, async (lock) => {
      if (!lock) return 'busy';
      const cache = await caches.open(furiganaCache);
      const kept = new Set((await cache.keys()).map(({ url }) => url));
      const missing = analyzerFiles().filter((url) => !kept.has(url));
      if (!missing.length) return 'ready';
      if (!navigator.onLine) return 'failed';
      // Settled together: the lock is never released while a download is still running.
      const results = await Promise.allSettled(missing.map((url) => cache.add(url)));
      return results.every(({ status }) => status === 'fulfilled') ? 'downloaded' : 'failed';
    });
  } catch {
    return 'failed';
  }
}

/**
 * Prepares the reading dictionary in the background once the library holds a Japanese sentence
 * with kanji: every Sentence readings setting shows readings. Data saving leaves the download to
 * the first sentence shown; a failed one is tried again when the connection returns or changes.
 */
export function useReadingPreparation() {
  const { ready, examples } = useApp();
  const needed = ready && examples.some(({ japanese }) => kanji.test(japanese));
  useEffect(() => {
    if (!needed) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let done = false;
    const start = () => {
      if (done || savesData() || !navigator.onLine) return;
      clearTimeout(timer);
      timer = setTimeout(async () => {
        const outcome = await prepareReadings();
        if (outcome === 'ready' || outcome === 'downloaded' || outcome === 'unavailable')
          done = true;
      }, QUIET_MS);
    };
    start();
    window.addEventListener('online', start);
    connection()?.addEventListener?.('change', start);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('online', start);
      connection()?.removeEventListener?.('change', start);
    };
  }, [needed]);
}
