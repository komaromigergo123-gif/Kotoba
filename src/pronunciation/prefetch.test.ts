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

const {
  audioCache,
  neuralAudio,
  neuralRejected,
  neuralSession,
  neuralThrottledUntil,
  recordingKey,
  resetNeuralRequests,
} = await import('./neural');
const { AudioPrefetcher, introductionPlan, prefetchPlan, PREFETCH_QUESTIONS } =
  await import('./prefetch');
const {
  MONTHLY_CHARACTERS,
  monthlyUsage,
  noteAccountUsage,
  PREFETCH_CURRENT_PER_MINUTE,
  PREFETCH_PER_MINUTE,
  PREFETCH_TOTAL_PER_MINUTE,
  prefetchQuestions,
  recentRequests,
  resetCapacityForTests,
} = await import('./capacity');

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
  resetCapacityForTests();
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

  it('prepares manual word and sentence audio with autoplay off, never disabled, local or protected audio (59A)', () => {
    const all = prefetchPlan(session(), prefs);
    // Autoplay decides what plays, never what is prepared.
    for (const change of [
      { autoSentence: false },
      { autoWord: false },
      { autoWord: false, autoSentence: false },
    ])
      expect(prefetchPlan(session(), { ...prefs, ...change })).toEqual(all);
    expect(prefetchPlan(session(), defaultPronunciation)).toEqual(all);
    // Only what is on screen counts as current.
    expect(all.map((item) => item.current)).toEqual([true, ...Array(6).fill(false)]);
    expect(prefetchPlan(session(), { ...prefs, enabled: false })).toEqual([]);
    expect(prefetchPlan(session(), { ...prefs, provider: 'local' })).toEqual([]);
    for (const config of [
      { mode: 'exam', feedbackMode: 'deferred' },
      { mode: 'exam', feedbackMode: 'immediate' },
      { mode: 'assessment', feedbackMode: 'deferred' },
      { mode: 'practice', feedbackMode: 'immediate', guidedCheck: true },
    ])
      expect(prefetchPlan(session(8, { config } as Partial<Session>), prefs)).toEqual([]);
    expect(prefetchPlan(session(8, { status: 'completed' }), prefs)).toEqual([]);
  });

  it('prepares every word of the visible matching board, never a later board (60A)', () => {
    const board = session(2, {}, 'matching');
    board.questions[0].targets = [0, 1, 2, 3, 4].map(word) as never;
    board.questions[1].targets = [5, 6].map(word) as never;
    const plan = prefetchPlan(board, prefs);
    expect(plan.map((item) => item.text)).toEqual(['ご0', 'ご1', 'ご2', 'ご3', 'ご4']);
    expect(plan.every((item) => item.current)).toBe(true);
    // A question after the board is prepared as usual.
    board.questions[1] = session(2).questions[1];
    expect(prefetchPlan(board, prefs).map((item) => item.text)).toContain('例文1です。');
  });

  it('prepares an introduction and the next words of its group (60A)', () => {
    const entries = [0, 1, 2].map((i) => ({
      word: word(i) as never,
      example: i === 1 ? { japanese: '例文1です。' } : undefined,
    }));
    const plan = introductionPlan(entries, defaultPronunciation);
    expect(plan.map((item) => item.text)).toEqual(['ご0', 'ご1', '例文1です。', 'ご2']);
    expect(plan.map((item) => !!item.current)).toEqual([true, false, false, false]);
    expect(introductionPlan(entries, { ...prefs, enabled: false })).toEqual([]);
  });

  it('never requests a text the service refuses for its length', () => {
    const long = session(1);
    long.questions[0].example = { id: 'e', japanese: 'あ'.repeat(501) } as never;
    expect(prefetchPlan(long, prefs).map((item) => item.text)).toEqual(['ご0']);
  });

  it('looks less far ahead as the monthly share is used and stops before taps run out (62A)', () => {
    expect(prefetchQuestions()).toBe(PREFETCH_QUESTIONS);
    noteAccountUsage(MONTHLY_CHARACTERS * 0.4);
    expect(prefetchQuestions()).toBe(3);
    noteAccountUsage(MONTHLY_CHARACTERS * 0.8);
    expect(prefetchQuestions()).toBe(0);
    // A new month starts over.
    expect(monthlyUsage(Date.now() + 40 * 86_400_000)).toBe(0);
    expect(prefetchPlan(session(), prefs, 3).map((item) => item.text)).toEqual([
      'ご0',
      'ご1',
      '例文1です。',
      'ご2',
    ]);
  });

  it('respects data saving and slow connections where the browser reports them (61A)', () => {
    const connect = (connection?: object) =>
      Object.defineProperty(navigator, 'connection', { value: connection, configurable: true });
    try {
      connect({ saveData: false, effectiveType: '4g', type: 'cellular' });
      expect(prefetchQuestions()).toBe(PREFETCH_QUESTIONS);
      connect({ effectiveType: '2g' });
      expect(prefetchQuestions()).toBe(2);
      connect({ saveData: true });
      expect(prefetchQuestions()).toBe(0);
    } finally {
      connect(undefined);
    }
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

  for (const refusal of [401, 403])
    it(`makes no further optional request after HTTP ${refusal} until a new session`, async () => {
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
      expect(neuralRejected('synthetic-account')).toBe(true);
      expect(neuralThrottledUntil('synthetic-account')).toBe(0);
      // The same session is not asked again; a new one continues the waiting queue.
      status = 200;
      neuralSession({ access_token: 'synthetic-token', user: { id: 'synthetic-account' } });
      prefetcher.wake();
      await idle(50);
      expect(requests).toHaveLength(1);
      neuralSession({ access_token: 'renewed', user: { id: 'synthetic-account' } });
      prefetcher.wake();
      await until(() => requests.length >= 2);
      expect(requests[1]).toBe('ご2');
      // Another account is not affected by the refusal.
      status = refusal;
      prefetcher.schedule(prefetchPlan(session(8, { index: 7 }), prefs));
      await until(() => neuralRejected('synthetic-account'));
      status = 200;
      const before = requests.length;
      auth.session = { access_token: 'other', user: { id: 'other-account' } };
      prefetcher.schedule(prefetchPlan(session(1), prefs));
      await until(() => requests.length > before);
      expect(requests.length).toBeGreaterThan(before);
    });

  it('treats 429 as temporary: waits, then continues without navigation, and backs off when repeated', async () => {
    delay = 1;
    status = 429;
    const clock = vi.spyOn(Date, 'now');
    const start = Date.parse('2026-05-05T10:00:30Z');
    clock.mockReturnValue(start);
    const prefetcher = track(new AudioPrefetcher());
    prefetcher.schedule(prefetchPlan(session(2), prefs));
    await until(() => requests.length === 1);
    await idle(40);
    prefetcher.wake();
    await idle(40);
    expect(requests).toHaveLength(1);
    expect(neuralRejected('synthetic-account')).toBe(false);
    // The server counts calendar minutes, so the first pause ends just after the next one.
    expect(neuralThrottledUntil('synthetic-account')).toBe(Date.parse('2026-05-05T10:01:01Z'));
    // Still refused: a longer pause.
    clock.mockReturnValue(start + 40_000);
    prefetcher.wake();
    await until(() => requests.length === 2);
    await idle(20);
    expect(neuralThrottledUntil('synthetic-account')).toBe(start + 40_000 + 5 * 60_000);
    // A tap is never held back; its success ends the pause and the queue continues by itself.
    status = 200;
    const report = vi.fn();
    expect(
      await neuralAudio('手動', voice, new AbortController().signal, undefined, report),
    ).toBeDefined();
    expect(report).toHaveBeenCalledWith('Azure', '');
    prefetcher.wake();
    await until(() => requests.length === 6);
    expect(requests).toEqual(['ご0', 'ご0', '手動', 'ご0', 'ご1', '例文1です。']);
    clock.mockRestore();
  });

  it('names a temporary limit and a rejected sign-in differently', async () => {
    delay = 1;
    const reasons: string[] = [];
    for (status of [429, 429, 401])
      await neuralAudio('語', voice, new AbortController().signal, undefined, (_, reason) =>
        reasons.push(reason),
      );
    expect(reasons).toEqual([
      'Neural voice is busy. Try again in a minute.',
      'Neural voice limit reached. Kotoba tries again later; saved recordings still play.',
      'Neural authorization was rejected. Sign in again to create new recordings.',
    ]);
  });

  it('continues by itself when the connection returns', async () => {
    delay = 1;
    let online = false;
    const prefetcher = track(new AudioPrefetcher(undefined, undefined, undefined, () => online));
    prefetcher.schedule(prefetchPlan(session(2), prefs));
    await idle(30);
    expect(requests).toEqual([]);
    online = true;
    prefetcher.wake();
    await until(() => requests.length === 3);
    expect(requests).toEqual(['ご0', 'ご1', '例文1です。']);
  });

  it('retries a failing service once per recording after a pause and skips an invalid text', async () => {
    delay = 1;
    status = 503;
    const prefetcher = track(new AudioPrefetcher());
    prefetcher.schedule(prefetchPlan(session(2), prefs));
    await until(() => requests.length === 1);
    await idle(40);
    expect(requests).toEqual(['ご0']);
    prefetcher.wake();
    await until(() => requests.length === 2);
    await idle(10);
    prefetcher.wake();
    await until(() => requests.length === 3);
    expect(requests).toEqual(['ご0', 'ご0', 'ご1']);
    status = 400;
    prefetcher.wake();
    await until(() => requests.length === 5);
    expect(requests.slice(3)).toEqual(['ご1', '例文1です。']);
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

  it('paces preparation, lets the current question use what lookahead leaves, and resumes (62A)', async () => {
    delay = 1;
    let now = Date.now();
    const prefetcher = track(new AudioPrefetcher(undefined, undefined, () => now));
    // Ten recordings: the lookahead stops at its share of the minute.
    const plan = prefetchPlan(session(20, { index: 1 }), prefs);
    const more = prefetchPlan(session(20, { index: 6 }), prefs).filter((item) => !item.current);
    prefetcher.schedule([...plan, ...more]);
    await until(() => requests.length >= PREFETCH_PER_MINUTE);
    await idle(50);
    expect(requests).toHaveLength(PREFETCH_PER_MINUTE);
    // Moving on, what is on screen is still prepared, up to its own limit.
    for (let index = 7; index < 20; index++) {
      prefetcher.schedule(prefetchPlan(session(20, { index }), prefs));
      await idle(15);
    }
    expect(requests).toHaveLength(PREFETCH_CURRENT_PER_MINUTE);
    // Taps keep their reserve below the server's 20 requests per minute.
    expect(PREFETCH_CURRENT_PER_MINUTE).toBeLessThan(PREFETCH_TOTAL_PER_MINUTE);
    expect(PREFETCH_TOTAL_PER_MINUTE).toBeLessThan(20);
    // The waiting queue continues once the minute has passed, without another navigation.
    now += 61_000;
    prefetcher.wake();
    await until(() => requests.length > PREFETCH_CURRENT_PER_MINUTE);
    expect(requests.length).toBeGreaterThan(PREFETCH_CURRENT_PER_MINUTE);
  });

  it('counts taps against the same minute, so preparation yields to them (62A)', async () => {
    delay = 1;
    for (let i = 0; i < PREFETCH_TOTAL_PER_MINUTE; i++)
      await neuralAudio(`手動${i}`, voice, new AbortController().signal);
    expect(recentRequests()).toHaveLength(PREFETCH_TOTAL_PER_MINUTE);
    const prefetcher = track(new AudioPrefetcher());
    prefetcher.schedule(prefetchPlan(session(1), prefs));
    await idle(50);
    expect(requests).toHaveLength(PREFETCH_TOTAL_PER_MINUTE);
    // The next tap still goes out at once.
    expect(await neuralAudio('次', voice, new AbortController().signal)).toBeDefined();
    expect(requests.at(-1)).toBe('次');
  });

  it('keeps no usage after sign-out (account isolation)', async () => {
    delay = 1;
    await neuralAudio('数える', voice, new AbortController().signal);
    expect(monthlyUsage()).toBe(3);
    resetNeuralRequests();
    expect(monthlyUsage()).toBe(0);
  });
});
