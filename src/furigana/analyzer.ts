/**
 * The page side of the furigana analyzer (v0.14.9, D22). The worker starts when a sentence with
 * kanji is first shown, never at app start, and is stopped after a quiet minute to release its
 * memory; the next sentence starts it again from the device copy. Results are kept per sentence
 * text for the page's lifetime, so a sentence is analyzed once. Until a result arrives, or when
 * the analyzer cannot load, sentences show the library's readings (SentenceText).
 */
import type { AnalyzedToken } from './context';
import type { AnalyzerRequest, AnalyzerResponse } from './analyzer.worker';

export type AnalyzerState = 'idle' | 'loading' | 'ready' | 'failed';
export type AnalyzerLoad = { loadMs: number; downloaded: number; memoryBytes: number };

const idleMs = 60_000;
const retryMs = 30_000;
const maxResults = 5000;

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
    texts.forEach((text, i) => {
      waiting.delete(text);
      if (results.size >= maxResults) results.delete(results.keys().next().value!);
      results.set(text, data.tokens[i]);
    });
    notify();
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

function flush() {
  const texts = queued;
  queued = [];
  if (!texts.length) return;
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
  if (queued.length === 1) queueMicrotask(flush);
}
