import { english, type Word } from '../domain/models';
import { meaningAnswers } from '../domain/meanings';
import { convertKana } from '../components/JapaneseInput';
import { dictionaryKey, shard, type Entry } from './shard';

export function queryKey(answer: string, isEnglish: boolean) {
  if (isEnglish) return english(answer);
  const text = answer.normalize('NFKC').trim();
  return dictionaryKey(/[a-z]/i.test(text) ? convertKana(text, true) : text);
}

// Only run for an open dialog. Yield between batches in a large library so Close stays responsive.
export async function libraryMatches(
  words: Word[],
  key: string,
  isEnglish: boolean,
  signal: AbortSignal,
) {
  const found: Entry[] = [];
  if (!key) return found;
  for (let i = 0; i < words.length; i++) {
    if (i && i % 500 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
    if (signal.aborted) return [];
    const w = words[i];
    const matches = isEnglish
      ? meaningAnswers(w).some((a) => english(a) === key)
      : [
          w.japanese,
          w.reading,
          ...w.readings,
          ...w.acceptedJapanese,
          ...(w.meaningDetails ?? []).flatMap((d) => d.acceptedJapanese ?? []),
        ].some((a) => dictionaryKey(a) === key);
    if (matches)
      found.push({
        spelling: w.japanese,
        reading: [...new Set([w.reading, ...w.readings])].filter(Boolean).join('・'),
        meanings: w.meanings,
      });
  }
  return found;
}

export async function dictionaryMatches(key: string, signal: AbortSignal): Promise<Entry[]> {
  if (!/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(key)) return [];
  const response = await fetch(import.meta.env.BASE_URL + shard(key), {
    signal,
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
  });
  if (!response.ok) throw Error('Dictionary file unavailable');
  const index = await response.json();
  if (!index || typeof index !== 'object' || Array.isArray(index))
    throw Error('Invalid dictionary file');
  const matches = index[key] ?? [];
  if (
    !Array.isArray(matches) ||
    !matches.every(
      (e) =>
        typeof e?.spelling === 'string' &&
        typeof e.reading === 'string' &&
        Array.isArray(e.meanings) &&
        e.meanings.every((m: unknown) => typeof m === 'string'),
    )
  )
    throw Error('Invalid dictionary entry');
  return matches;
}
