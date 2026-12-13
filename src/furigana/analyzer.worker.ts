/// <reference lib="webworker" />
/**
 * The furigana analyzer (v0.14.9, D22): Lindera with IPADIC in WebAssembly, in its own worker so
 * that loading and analysis never block the page. The analyzer and its dictionary are fetched
 * from the app's own origin on first use and kept in Cache Storage, so later loads, other tabs,
 * new releases with the same dictionary and offline use read the device copy. The worker only
 * returns words and readings; it stores nothing else and sends nothing anywhere.
 */
import init, { loadDictionaryFromBytes, Tokenizer } from 'lindera-wasm';
// The package exports only its glue, so the WebAssembly file is addressed by path.
import wasmUrl from '../../node_modules/lindera-wasm/lindera_wasm_bg.wasm?url';
import type { AnalyzedToken } from './context';
import { dictionary, furiganaCache } from './dictionary';

export type AnalyzerRequest = { id: number; texts: string[] };
export type AnalyzerResponse =
  | { id: number; tokens: AnalyzedToken[][] }
  | { id: number; error: string }
  | { ready: { loadMs: number; downloaded: number; memoryBytes: number } };

declare const self: DedicatedWorkerGlobalScope;

const base = new URL(import.meta.env.BASE_URL, self.location.origin);
const urls = [
  new URL(wasmUrl, self.location.href).href,
  ...dictionary.files.map((name) => new URL(`furigana/${dictionary.id}/${name}.gz`, base).href),
];

/** The bytes of each file from the device cache, downloading only the missing ones. */
async function files(): Promise<{ bytes: ArrayBuffer[]; downloaded: number }> {
  const read = async () => {
    const cache = await caches.open(furiganaCache);
    let downloaded = 0;
    const bytes = await Promise.all(
      urls.map(async (url) => {
        let response = await cache.match(url);
        if (!response) {
          response = await fetch(url);
          if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
          await cache.put(url, response.clone());
          downloaded++;
        }
        return response.arrayBuffer();
      }),
    );
    // Earlier dictionaries and analyzers are no longer needed.
    for (const request of await cache.keys())
      if (!urls.includes(request.url)) await cache.delete(request);
    return { bytes, downloaded };
  };
  // One download per device: another tab waits and then reads what this one stored.
  return navigator.locks ? navigator.locks.request('kotoba-furigana-download', read) : read();
}

async function gunzip(bytes: ArrayBuffer) {
  const head = new Uint8Array(bytes, 0, 2);
  if (head[0] !== 0x1f || head[1] !== 0x8b) return new Uint8Array(bytes); // served decompressed
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

let tokenizer: Promise<Tokenizer> | undefined;
function load() {
  tokenizer ??= (async () => {
    const started = performance.now();
    const { bytes, downloaded } = await files();
    const [wasm, ...parts] = bytes;
    const output = await init({ module_or_path: wasm });
    const raw = [];
    for (const part of parts) raw.push(await gunzip(part));
    const [metadata, trie, valsIdx, vals, wordsIdx, words, matrix, charDef, unknown] = raw;
    const dict = loadDictionaryFromBytes(
      metadata,
      trie,
      valsIdx,
      vals,
      wordsIdx,
      words,
      matrix,
      charDef,
      unknown,
    );
    const result = new Tokenizer(dict);
    self.postMessage({
      ready: {
        loadMs: Math.round(performance.now() - started),
        downloaded,
        memoryBytes: output.memory.buffer.byteLength,
      },
    } satisfies AnalyzerResponse);
    return result;
  })();
  return tokenizer;
}

type LinderaToken = { surface: string; isUnknown?: boolean; details?: string[] };

self.onmessage = async ({ data }: MessageEvent<AnalyzerRequest>) => {
  try {
    const analyzer = await load();
    const tokens = data.texts.map((text) =>
      (analyzer.tokenize(text) as LinderaToken[]).map((token) => {
        // IPADIC: part of speech (4), conjugation (2), base form, reading, pronunciation.
        const reading = token.details?.[7];
        const base = token.details?.[6];
        return {
          surface: token.surface,
          reading: !token.isUnknown && reading && reading !== '*' ? reading : undefined,
          base: !token.isUnknown && base && base !== '*' ? base : undefined,
        };
      }),
    );
    self.postMessage({ id: data.id, tokens } satisfies AnalyzerResponse);
  } catch (error) {
    // A damaged device copy is removed so that the next attempt downloads it again.
    if (!(error instanceof TypeError && /fetch/i.test(error.message)))
      await caches.delete(furiganaCache).catch(() => undefined);
    tokenizer = undefined;
    self.postMessage({ id: data.id, error: String(error) } satisfies AnalyzerResponse);
  }
};
