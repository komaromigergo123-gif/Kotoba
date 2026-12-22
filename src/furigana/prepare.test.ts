import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { dictionary } from './dictionary';

let added: string[];
let entries: Set<string>;
let fail: (url: string) => boolean;
let held: boolean;
beforeEach(() => {
  added = [];
  entries = new Set();
  fail = () => false;
  held = false;
  vi.stubGlobal('self', { location: { origin: 'http://localhost', href: 'http://localhost/' } });
  vi.stubGlobal('caches', {
    open: async () => ({
      keys: async () => [...entries].map((url) => ({ url })),
      add: async (url: string) => {
        added.push(url);
        if (fail(url)) throw new TypeError('Failed to fetch');
        entries.add(url);
      },
    }),
  });
  vi.stubGlobal('navigator', {
    onLine: true,
    locks: {
      request: (_name: string, _options: unknown, work: (lock: unknown) => unknown) =>
        Promise.resolve(work(held ? null : {})),
    },
  });
});
afterEach(() => vi.unstubAllGlobals());
const load = () => import('./prepare');

it('downloads the analyzer once and only what is missing (v0.17.0, 66B)', async () => {
  const { prepareReadings } = await load();
  expect(await prepareReadings()).toBe('downloaded');
  expect(added).toHaveLength(dictionary.files.length + 1);
  expect(await prepareReadings()).toBe('ready');
  expect(added).toHaveLength(dictionary.files.length + 1);
  const lost = added[4];
  entries.delete(lost);
  expect(await prepareReadings()).toBe('downloaded');
  expect(added.at(-1)).toBe(lost);
  expect(added).toHaveLength(dictionary.files.length + 2);
});

it('keeps what arrived when a file fails and never runs beside another download', async () => {
  const { prepareReadings } = await load();
  fail = (url) => url.includes('dict.words.gz');
  expect(await prepareReadings()).toBe('failed');
  fail = () => false;
  added = [];
  expect(await prepareReadings()).toBe('downloaded');
  expect(added).toHaveLength(1);
  held = true;
  expect(await prepareReadings()).toBe('busy');
  held = false;
  entries.clear();
  added = [];
  (navigator as unknown as { onLine: boolean }).onLine = false;
  expect(await prepareReadings()).toBe('failed');
  expect(added).toEqual([]);
});
