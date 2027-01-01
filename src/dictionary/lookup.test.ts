import { afterEach, expect, it, vi } from 'vitest';
import { wordSchema } from '../domain/models';
import { wordAnswersDetail } from '../domain/meanings';
import { starterWords } from '../domain/starter';
import { dictionaryMatches, libraryMatches, queryKey } from './lookup';

const words = ['使える', '仕える'].map((japanese, i) =>
  wordSchema.parse({
    ...starterWords()[0],
    id: String(i),
    japanese,
    reading: 'つかえる',
    readings: i ? [] : ['ツカエル'],
    acceptedJapanese: i ? [] : ['遣える'],
    meanings: [i ? 'serve' : 'usable'],
    meaningDetails: i
      ? []
      : [
          {
            id: 'one',
            meaning: 'usable',
            acceptedAnswers: ['useful'],
            acceptedJapanese: ['つかへる'],
          },
          ...wordAnswersDetail(['can use']),
        ],
  }),
);
const matches = (answer: string, en = false) =>
  libraryMatches(words, queryKey(answer, en), en, new AbortController().signal);
it.each(['つかえる', 'ツカエル', 'ﾂｶｴﾙ', 'tsukaeru', 'TSUKAERU'])(
  'keeps homophones for %s',
  async (answer) => {
    expect((await matches(answer)).map((m) => m.spelling)).toEqual(['使える', '仕える']);
  },
);
it.each(['使える', '遣える', 'つかへる'])(
  'finds written and accepted forms for %s',
  async (answer) => {
    expect((await matches(answer)).map((m) => m.spelling)).toEqual(['使える']);
  },
);
it('searches exact English meanings and accepted variants only', async () => {
  for (const a of [' Usable ', 'USEFUL', 'can   use'])
    expect((await matches(a, true)).map((m) => m.spelling)).toEqual(['使える']);
  expect(await matches('use', true)).toEqual([]);
});
afterEach(() => vi.unstubAllGlobals());
it('cancels a library search and keeps text out of dictionary requests', async () => {
  const controller = new AbortController();
  const pending = libraryMatches(Array(2000).fill(words[0]), 'つかえる', false, controller.signal);
  controller.abort();
  expect(await pending).toEqual([]);
  const fetch = vi.fn().mockResolvedValue(new Response('{}'));
  vi.stubGlobal('fetch', fetch);
  const { signal } = new AbortController();
  expect(await dictionaryMatches('つかえる', signal)).toEqual([]);
  expect(fetch).toHaveBeenCalledWith(expect.stringMatching(/^\/jmdict\/[\d-]+\/\d+\.json$/), {
    signal,
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
  });
});
it('reports malformed dictionary data as an error', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"猫":[{}]}')));
  await expect(dictionaryMatches('猫', new AbortController().signal)).rejects.toThrow(
    'Invalid dictionary entry',
  );
});
