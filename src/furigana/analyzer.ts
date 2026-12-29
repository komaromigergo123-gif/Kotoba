/**
 * The page side of the furigana analyzer (v0.14.9, D22). The worker starts when a sentence with
 * kanji is first shown or an exercise session warms it (v0.14.11), never at app start, and is
 * stopped after a quiet minute to release its memory; the next sentence starts it again from the
 * device copy. Results are kept per sentence text for the page's lifetime and, from v0.14.11, on
 * the device (Cache Storage `kotoba-furigana-results`, keyed by dictionary, result format and the
 * exact text, at most `maxStored` sentences), so a sentence seen before reads at once in a new
 * page without loading the analyzer. An edited sentence is new text; another dictionary or result
 * format discards the stored results. Results hold the analyzer's words only: which readings are
 * shown is decided on each render from current progress (SentenceText). Until a result arrives,
 * or when the analyzer cannot load, sentences show the library's readings.
 */
import type { AnalyzedToken } from './context';
import type { AnalyzerRequest, AnalyzerResponse } from './analyzer.worker';
import { dictionary } from './dictionary';

export type AnalyzerState = 'idle' | 'loading' | 'ready' | 'failed';
export type AnalyzerLoad = { loadMs: number; downloaded: number; memoryBytes: number };

const idleMs = 60_000;
const retryMs = 30_000;
const maxResults = 5000;
/** Sentences kept on the device; the oldest are removed beyond it. */
export const maxStored = 2000;
export const resultsCache = 'kotoba-furigana-results';
/** The stored result format; change it when the worker's tokens change. */
const resultFormat = 'r2';
const storedPrefix = `https://kotoba.invalid/furigana/${dictionary.id}/${resultFormat}/`;
const storedKey = (text: string) => storedPrefix + encodeURIComponent(text);

const results = new Map<string, AnalyzedToken[]>();
const waiting = new Set<string>();
const listeners = new Set<() => void>();
let worker: Worker | undefined;
let state: AnalyzerState = 'idle';
let failedAt = 0;
let nextId = 1;
let queued: string[] = [];
let idleTimer: ReturnType<typeof setTimeout> | undefined;
let lastLoad: AnalyzerLoad | undefined;
const sent = new Map<number, string[]>();

const notify = () => listeners.forEach((listener) => listener());

export function subscribeAnalyzer(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
export const analyzerState = () => state;
/** Whether readings are being worked out right now (speed measurement). */
export const analyzerBusy = () => sent.size > 0;
/** The last load's measurements (time, files downloaded, WebAssembly memory), for diagnostics. */
export const analyzerLoad = () => lastLoad;
export const analyzedTokens = (text: string) => results.get(text);

function stop() {
  worker?.terminate();
  worker = undefined;
  sent.clear();
  if (state !== 'failed') state = 'idle';
}

function fail() {
  stop();
  state = 'failed';
  failedAt = Date.now();
  waiting.clear();
  notify();
}

function start() {
  if (typeof Worker === 'undefined' || typeof DecompressionStream === 'undefined') {
    fail();
    return undefined;
  }
  const created = new Worker(new URL('./analyzer.worker.ts', import.meta.url), { type: 'module' });
  created.onmessage = ({ data }: MessageEvent<AnalyzerResponse>) => {
    if ('ready' in data) {
      lastLoad = data.ready;
      state = 'ready';
      return;
    }
    const texts = sent.get(data.id) ?? [];
    sent.delete(data.id);
    if ('error' in data) {
      fail();
      return;
    }
    texts.forEach((text, i) => keep(text, data.tokens[i]));
    if (texts.length) {
      notify();
      void store(texts.map((text, i) => [text, data.tokens[i]]));
    }
    rest();
  };
  created.onerror = (event) => {
    event.preventDefault();
    fail();
  };
  state = 'loading';
  return created;
}

/** Stops the worker after a quiet period, once nothing is waiting. */
function rest() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (sent.size) rest();
    else stop();
  }, idleMs);
}

function keep(text: string, tokens: AnalyzedToken[]) {
  waiting.delete(text);
  if (results.size >= maxResults) results.delete(results.keys().next().value!);
  results.set(text, tokens);
}

// The device copy of earlier results. Any storage failure only means the analyzer is asked.
let stored: Promise<Cache | undefined> | undefined;
function storage() {
  stored ??= (async () => {
    if (typeof caches === 'undefined') return undefined;
    const cache = await caches.open(resultsCache);
    // Results of another dictionary or format are no longer read.
    void cache
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => !k.url.startsWith(storedPrefix)).map((k) => cache.delete(k)),
        ),
      )
      .catch(() => undefined);
    return cache;
  })().catch(() => undefined);
  return stored;
}
let writes = 0;
async function store(entries: [string, AnalyzedToken[]][]) {
  try {
    const cache = await storage();
    if (!cache) return;
    for (const [text, tokens] of entries)
      await cache.put(
        storedKey(text),
        new Response(JSON.stringify(tokens), { headers: { 'content-type': 'application/json' } }),
      );
    writes += entries.length;
    if (writes < 50) return;
    writes = 0;
    const keys = await cache.keys();
    // Keys list in insertion order: the oldest go first.
    await Promise.all(
      keys.slice(0, Math.max(0, keys.length - maxStored)).map((k) => cache.delete(k)),
    );
  } catch {
    // Storage is an optimization only.
  }
}
async function lookup(texts: string[]) {
  try {
    const cache = await storage();
    if (!cache) return [];
    const found = await Promise.all(
      texts.map(async (text) => {
        const response = await cache.match(storedKey(text));
        const tokens = response && ((await response.json()) as AnalyzedToken[]);
        return Array.isArray(tokens) ? ([text, tokens] as const) : undefined;
      }),
    );
    return found.filter((entry) => !!entry);
  } catch {
    return [];
  }
}

async function flush() {
  const texts = queued;
  queued = [];
  if (!texts.length) return;
  const found = await lookup(texts);
  for (const [text, tokens] of found) keep(text, tokens);
  if (found.length) notify();
  const missing = texts.filter((text) => !results.has(text));
  if (!missing.length) return;
  send(missing);
}

function send(texts: string[]) {
  worker ??= start();
  if (!worker) return;
  const id = nextId++;
  sent.set(id, texts);
  worker.postMessage({ id, texts } satisfies AnalyzerRequest);
  rest();
}

/**
 * Asks for a sentence's words and readings. Requests in the same task go to the worker together.
 * After a failure the analyzer is tried again only after a pause, so an offline first use or an
 * unsupported browser does not retry on every sentence.
 */
export function requestAnalysis(text: string) {
  if (results.has(text) || waiting.has(text)) return;
  if (state === 'failed') {
    if (Date.now() - failedAt < retryMs) return;
    state = 'idle';
  }
  waiting.add(text);
  queued.push(text);
  if (queued.length === 1) queueMicrotask(() => void flush());
}

/**
 * Loads the analyzer ahead of the first sentence (an exercise session with sentences opens), so
 * its readings are ready when the sentence appears. It does nothing while the analyzer is loaded,
 * loading or recently failed.
 */
export function warmAnalyzer() {
  if (worker || (state === 'failed' && Date.now() - failedAt < retryMs)) return;
  if (state === 'failed') state = 'idle';
  send([]);
}

/** Analyzes sentences that will be shown soon (the next questions and their feedback). */
export function prefetchAnalysis(texts: readonly string[]) {
  for (const text of texts) if (kanjiText.test(text)) requestAnalysis(text);
}
const kanjiText = /[㐀-䶿一-鿿豈-﫿々〆ヶ]/u;

/** The sentences a question shows: its contextual prompt and the example in its feedback. */
export function questionSentences(question: {
  prompt: string;
  exercise: string;
  example?: { japanese: string };
}) {
  const contextual = ['context-meaning', 'sentence-completion', 'sentence-choice'].includes(
    question.exercise,
  );
  return [
    ...(contextual ? [question.prompt] : []),
    ...(question.example ? [question.example.japanese] : []),
  ];
}

/**
 * Warms the analyzer and analyzes the sentences of the current and next questions ahead of
 * time, so their readings are ready when a prompt or its feedback appears (v0.14.11).
 */
export function prepareSentences(questions: readonly Parameters<typeof questionSentences>[0][]) {
  const texts = questions.flatMap(questionSentences).filter((text) => kanjiText.test(text));
  if (!texts.length) return;
  warmAnalyzer();
  prefetchAnalysis(texts);
}
