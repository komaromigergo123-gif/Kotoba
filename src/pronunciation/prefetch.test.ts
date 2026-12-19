import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultPronunciation, type Session } from '../domain/models';

// Synthetic public configuration; requests go to the stubbed fetch below, never a service.
const auth = vi.hoisted(() => ({
  session: { access_token: 'synthetic-token', user: { id: 'synthetic-account' } } as unknown,
}));
vi.mock('../sync/client', () => ({
  cloud: { auth: { getSession: async () => ({ data: { session: auth.session } }) } },
  cloudConfig: { url: 'https://kotoba-test.supabase.co', key: 'synthetic-local-test-key' },
}));

const { audioCache, neuralAudio, recordingKey, resetNeuralRequests } = await import('./neural');
const { AudioPrefetcher, prefetchPlan, PREFETCH_PER_MINUTE, PREFETCH_QUESTIONS } =
  await import('./prefetch');

/** A delayed neural transport: each request resolves after `delay` ms with `status`. */
let delay = 120;
let status = 200;
let requests: string[] = [];
let aborted = 0;
let concurrent = 0;
let peak = 0;
const fetchStub = vi.fn(async (_url: string, init: RequestInit) => {
  const { text } = JSON.parse(String(init.body)) as { text: string };
  requests.push(text);
  peak = Math.max(peak, ++concurrent);
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, delay);
    init.signal?.addEventListener('abort', () => {
      clearTimeout(timer);
      aborted++;
      reject(new DOMException('aborted', 'AbortError'));
    });
  }).finally(() => concurrent--);
  return status === 200
    ? new Response(new Blob([`audio:${text}`]), { headers: { 'Content-Type': 'audio/mpeg' } })
    : new Response('refused', { status });
});
const prefs = {
  ...defaultPronunciation,
  provider: 'neural' as const,
  autoWord: true,
  autoSentence: true,
};
const voice = 'ja-JP-NanamiNeural';
const word = (i: number) => ({
  id: `w${i}`,
  japanese: `語${i}`,
  reading: `ご${i}`,
  meanings: [`entry ${i}`],
});
function session(count = 8, change: Partial<Session> = {}, exercise = 'en-ja-choice') {
  return {
    id: 'synthetic-session',
    status: 'active',
    index: 0,
    config: { mode: 'practice', feedbackMode: 'immediate' },
    questions: Array.from({ length: count }, (_, i) => ({
      id: `q${i}`,
      exercise,
      targets: [word(i)],
      example: i % 2 ? { id: `e${i}`, japanese: `例文${i}です。` } : undefined,
    })),
    ...change,
  } as unknown as Session;
}
const idle = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check: () => boolean) {
  for (let i = 0; i < 200 && !check(); i++) await idle(5);
}

const prefetchers: InstanceType<typeof AudioPrefetcher>[] = [];
const track = (prefetcher: InstanceType<typeof AudioPrefetcher>) => {
  prefetchers.push(prefetcher);
  return prefetcher;
};
const cached = (text: string, japanese: string) =>
  audioCache.getAudio(recordingKey(text, voice, { text: japanese, reading: text }));

beforeEach(async () => {
  for (const prefetcher of prefetchers.splice(0)) prefetcher.stop();
  resetNeuralRequests();
  await idle(5);
  delay = 120;
  status = 200;
  requests = [];
  aborted = 0;
  concurrent = 0;
  peak = 0;
  fetchStub.mockClear();
  vi.stubGlobal('fetch', fetchStub);
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  auth.session = { access_token: 'synthetic-token', user: { id: 'synthetic-account' } };
  await audioCache.clearAudio();
});
afterEach(() => vi.unstubAllGlobals());

describe('prefetch plan', () => {
  it('prepares the current question first, then the next four, word before sentence', () => {
    const plan = prefetchPlan(session(), prefs);
    expect(PREFETCH_QUESTIONS).toBe(5);
    expect(plan.map((item) => item.text)).toEqual([
      'ご0',
      'ご1',
      '例文1です。',
      'ご2',
      'ご3',
      '例文3です。',
      'ご4',
    ]);
    // Word recordings use the same key as playback (authored form and reading).
    expect(recordingKey(plan[0].text, plan[0].voice, plan[0].source)).toBe(
      recordingKey('ご0', voice, { text: '語0', reading: 'ご0' }),
    );
    expect(prefetchPlan(session(8, { index: 6 }), prefs).map((item) => item.text)).toEqual([
      'ご6',
      'ご7',
      '例文7です。',
    ]);
  });

  it('follows the automatic audio settings and never prepares protected or local audio', () => {
    expect(prefetchPlan(session(), { ...prefs, autoSentence: false }).length).toBe(5);
    expect(prefetchPlan(session(), { ...prefs, autoWord: false }).length).toBe(2);
    expect(prefetchPlan(session(), { ...prefs, autoWord: false, autoSentence: false })).toEqual([]);
    expect(prefetchPlan(session(), { ...prefs, enabled: false })).toEqual([]);
    expect(prefetchPlan(session(), { ...prefs, provider: 'local' })).toEqual([]);
    expect(prefetchPlan(session(), defaultPronunciation)).toEqual([]);
    for (const config of [
      { mode: 'exam', feedbackMode: 'deferred' },
      { mode: 'exam', feedbackMode: 'immediate' },
      { mode: 'assessment', feedbackMode: 'deferred' },
      { mode: 'practice', feedbackMode: 'immediate', guidedCheck: true },
    ])
      expect(prefetchPlan(session(8, { config } as Partial<Session>), prefs)).toEqual([]);
    expect(prefetchPlan(session(8, { status: 'completed' }), prefs)).toEqual([]);
    expect(prefetchPlan(session(8, {}, 'matching'), prefs)).toEqual([]);
  });
});

describe('audio prefetcher', () => {
  it('generates each recording once, one at a time, and playback then needs no request', async () => {
    delay = 20;
    const prefetcher = track(new AudioPrefetcher());
    const plan = prefetchPlan(session(), prefs);
    prefetcher.schedule(plan);
    await until(() => prefetcher.recent() === plan.length);
    expect(requests).toEqual(plan.map((item) => item.text));
    expect(peak).toBe(1);
    // Warm playback: from the device cache, no further request.
    const report = vi.fn();
    expect(
      await neuralAudio(
        'ご0',
        voice,
        new AbortController().signal,
        { text: '語0', reading: 'ご0' },
        report,
      ),
    ).toBeDefined();
    expect(report).toHaveBeenCalledWith('Neural cache', '');
    expect(requests).toHaveLength(plan.length);
    // Rescheduling the same plan (a re-render) requests nothing again.
    prefetcher.schedule(plan);
    await idle(30);
    expect(requests).toHaveLength(plan.length);
  });

  it('lets playback join a prefetch in flight instead of requesting twice', async () => {
    delay = 150;
    const prefetcher = track(new AudioPrefetcher());
    prefetcher.schedule(prefetchPlan(session(1), prefs));
    await until(() => requests.length === 1);
    const report = vi.fn();
    const blob = await neuralAudio(
      'ご0',
      voice,
      new AbortController().signal,
      { text: '語0', reading: 'ご0' },
      report,
    );
    expect(await blob?.text()).toBe('audio:ご0');
    expect(report).toHaveBeenCalledWith('Azure', '');
    expect(requests).toEqual(['ご0']);
    // Playback that stops waiting does not abort the prefetch it joined.
    prefetcher.stop();
  });

  it('measures the improvement with a delayed transport (cold versus prepared)', async () => {
    delay = 300;
    const signal = new AbortController().signal;
    const cold = performance.now();
    await neuralAudio('ご9', voice, signal, { text: '語9', reading: 'ご9' });
    const coldMs = performance.now() - cold;
    const prefetcher = track(new AudioPrefetcher());
    prefetcher.schedule(prefetchPlan(session(1), prefs));
    for (let i = 0; i < 100 && !(await cached('ご0', '語0')); i++) await idle(10);
    const warm = performance.now();
    await neuralAudio('ご0', voice, signal, { text: '語0', reading: 'ご0' });
    const warmMs = performance.now() - warm;
    expect(coldMs).toBeGreaterThanOrEqual(290);
    expect(warmMs).toBeLessThan(100);
    console.info(
      `prefetch measurement: cold ${coldMs.toFixed(0)} ms, prepared ${warmMs.toFixed(0)} ms`,
    );
  });

  it('gives foreground playback priority over optional work', async () => {
    delay = 100;
    const prefetcher = track(new AudioPrefetcher());
    const playback = neuralAudio('前景', voice, new AbortController().signal);
    await until(() => requests.length === 1);
    prefetcher.schedule(prefetchPlan(session(2), prefs));
    await idle(50);
    expect(requests).toEqual(['前景']);
    await playback;
    await until(() => requests.length === 4);
    expect(requests).toEqual(['前景', 'ご0', 'ご1', '例文1です。']);
  });

  it('stops stale work after navigation and on exit', async () => {
    delay = 200;
    const prefetcher = track(new AudioPrefetcher());
    prefetcher.schedule(prefetchPlan(session(8), prefs));
    await until(() => requests.length === 1);
    // The learner moved on: the in-flight word of question 0 is no longer wanted.
    prefetcher.schedule(prefetchPlan(session(8, { index: 5 }), prefs));
    await until(() => aborted === 1);
    expect(aborted).toBe(1);
    await until(() => requests.length === 2);
    expect(requests[1]).toBe('ご5');
    prefetcher.stop();
    await until(() => aborted === 2);
    await idle(250);
    expect(requests).toHaveLength(2);
    expect(
      await audioCache.getAudio(recordingKey('ご0', voice, { text: '語0', reading: 'ご0' })),
    ).toBeUndefined();
  });

  it('stops scheduling after a voice change and keeps the new voice', async () => {
    delay = 200;
    const prefetcher = track(new AudioPrefetcher());
    prefetcher.schedule(prefetchPlan(session(2), prefs));
    await until(() => requests.length === 1);
    prefetcher.schedule(prefetchPlan(session(2), { ...prefs, neuralVoice: 'ja-JP-KeitaNeural' }));
    await until(() => aborted === 1);
    await until(() => requests.length === 4);
    const voices = fetchStub.mock.calls.map(([, init]) => JSON.parse(String(init.body)).voice);
    expect(voices).toEqual([voice, 'ja-JP-KeitaNeural', 'ja-JP-KeitaNeural', 'ja-JP-KeitaNeural']);
  });

  for (const refusal of [429, 401, 403])
    it(`makes no further optional request after HTTP ${refusal}`, async () => {
      delay = 1;
      status = refusal;
      const prefetcher = track(new AudioPrefetcher());
      prefetcher.schedule(prefetchPlan(session(), prefs));
      await until(() => requests.length === 1);
      await idle(50);
      prefetcher.schedule(prefetchPlan(session(8, { index: 1 }), prefs));
      prefetcher.schedule(prefetchPlan(session(8, { index: 2 }), prefs));
      await idle(50);
      expect(requests).toHaveLength(1);
      // Another account is not affected by the refusal.
      status = 200;
      auth.session = { access_token: 'other', user: { id: 'other-account' } };
      prefetcher.schedule(prefetchPlan(session(1), prefs));
      await until(() => requests.length === 2);
      expect(requests).toHaveLength(2);
    });

  it('requests nothing offline or signed out', async () => {
    const prefetcher = track(new AudioPrefetcher());
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    prefetcher.schedule(prefetchPlan(session(), prefs));
    await idle(50);
    auth.session = null;
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
    prefetcher.schedule(prefetchPlan(session(), prefs));
    await idle(50);
    expect(requests).toEqual([]);
  });

  it('paces optional requests below the per-minute server limit', async () => {
    delay = 1;
    let now = 0;
    const prefetcher = track(new AudioPrefetcher(undefined, undefined, () => now));
    prefetcher.schedule(prefetchPlan(session(20), prefs));
    await until(() => requests.length === 7);
    for (let index = 5; index < 20; index++)
      prefetcher.schedule(prefetchPlan(session(20, { index }), prefs));
    await until(() => requests.length >= PREFETCH_PER_MINUTE);
    await idle(50);
    expect(requests).toHaveLength(PREFETCH_PER_MINUTE);
    expect(PREFETCH_PER_MINUTE).toBeLessThan(20);
    now = 61_000;
    prefetcher.schedule(prefetchPlan(session(20, { index: 12 }), prefs));
    await until(() => requests.length > PREFETCH_PER_MINUTE);
    expect(requests.length).toBeGreaterThan(PREFETCH_PER_MINUTE);
  });
});
