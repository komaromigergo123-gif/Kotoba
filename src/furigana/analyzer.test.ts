import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// A Cache Storage stand-in that keeps insertion order like the browser's.
class FakeCache {
  entries = new Map<string, string>();
  async match(url: string) {
    const body = this.entries.get(url);
    return body === undefined ? undefined : new Response(body);
  }
  async put(url: string, response: Response) {
    this.entries.delete(url);
    this.entries.set(url, await response.text());
  }
  async keys() {
    return [...this.entries.keys()].map((url) => ({ url }));
  }
  async delete(request: { url: string }) {
    return this.entries.delete(request.url);
  }
}
let cache: FakeCache;
let workers: FakeWorker[];
class FakeWorker {
  onmessage?: (event: { data: unknown }) => void;
  onerror?: (event: unknown) => void;
  messages: { id: number; texts: string[] }[] = [];
  constructor() {
    workers.push(this);
  }
  postMessage(message: { id: number; texts: string[] }) {
    this.messages.push(message);
    queueMicrotask(() =>
      this.onmessage?.({
        data: {
          id: message.id,
          tokens: message.texts.map((text) => [{ surface: text, reading: 'よみ' }]),
        },
      }),
    );
  }
  terminate() {}
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const page = async () => {
  vi.resetModules();
  return import('./analyzer');
};

beforeEach(() => {
  cache = new FakeCache();
  workers = [];
  vi.stubGlobal('caches', { open: async () => cache });
  vi.stubGlobal('Worker', FakeWorker);
});
afterEach(() => vi.unstubAllGlobals());

describe('analyzer results on the device (v0.14.11)', () => {
  it('analyzes a sentence once and reads it in a new page without the analyzer', async () => {
    const first = await page();
    first.requestAnalysis('山に登る。');
    await settle();
    await settle();
    expect(first.analyzedTokens('山に登る。')).toEqual([
      { surface: '山に登る。', reading: 'よみ' },
    ]);
    expect(workers).toHaveLength(1);
    expect(cache.entries.size).toBe(1);

    const second = await page();
    const seen = vi.fn();
    second.subscribeAnalyzer(seen);
    second.requestAnalysis('山に登る。');
    await settle();
    expect(second.analyzedTokens('山に登る。')).toEqual([
      { surface: '山に登る。', reading: 'よみ' },
    ]);
    expect(seen).toHaveBeenCalled();
    expect(workers).toHaveLength(1);
    // An edited sentence is new text and is analyzed.
    second.requestAnalysis('山に登った。');
    await settle();
    await settle();
    expect(workers).toHaveLength(2);
    expect(cache.entries.size).toBe(2);
  });

  it('discards results of another dictionary or result format', async () => {
    cache.entries.set('https://kotoba.invalid/furigana/ipadic-0/r1/x', '[]');
    const analyzer = await page();
    analyzer.requestAnalysis('山。');
    await settle();
    await settle();
    expect([...cache.entries.keys()].some((url) => url.includes('ipadic-0'))).toBe(false);
  });

  it('keeps at most the bounded number of sentences, removing the oldest', async () => {
    const analyzer = await page();
    for (let i = 0; i < analyzer.maxStored + 100; i++) analyzer.requestAnalysis(`山${i}`);
    for (let i = 0; i < 6; i++) await settle();
    expect(cache.entries.size).toBeLessThanOrEqual(analyzer.maxStored + 50);
    expect([...cache.entries.keys()].some((url) => url.endsWith(encodeURIComponent('山0')))).toBe(
      false,
    );
  });

  it('warms the analyzer before a sentence and prepares upcoming questions', async () => {
    const analyzer = await page();
    analyzer.prepareSentences([
      {
        prompt: '＿＿に登る。',
        exercise: 'sentence-completion',
        example: { japanese: '山に登る。' },
      },
      { prompt: '登る', exercise: 'reading' },
    ]);
    await settle();
    await settle();
    expect(workers).toHaveLength(1);
    expect(workers[0].messages.flatMap((m) => m.texts)).toEqual(['＿＿に登る。', '山に登る。']);
    // A question without sentences does not start the analyzer.
    const other = await page();
    other.prepareSentences([{ prompt: '登る', exercise: 'reading' }]);
    await settle();
    expect(workers).toHaveLength(1);
  });

  it('falls back quietly when storage or the analyzer is unavailable', async () => {
    vi.stubGlobal('caches', { open: async () => Promise.reject(new Error('denied')) });
    vi.stubGlobal('Worker', undefined);
    const analyzer = await page();
    analyzer.warmAnalyzer();
    analyzer.requestAnalysis('山。');
    await settle();
    expect(analyzer.analyzerState()).toBe('failed');
    expect(analyzer.analyzedTokens('山。')).toBeUndefined();
  });
});
