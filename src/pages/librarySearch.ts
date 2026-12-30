import { isRomaji, toHiragana } from 'wanakana';
import { meaningAnswers } from '../domain/meanings';
import type { Word } from '../domain/models';
/**
 * Searchable text per word: written form, kana readings and every accepted English meaning, and
 * the notes unless `notes` is false (Overview's Search words, v0.16.6).
 */
export function searchIndex(words: Word[], notes = true) {
  return new Map(words.map((word) => [word.id, searchText(word, notes)]));
}
type SearchText = { text: string; kana: string[] };
const known = [new WeakMap<Word, SearchText>(), new WeakMap<Word, SearchText>()];
/** One word's searchable text, kept while the word stays unchanged (v0.18.0). */
export function searchText(w: Word, notes = true) {
  const texts = known[Number(notes)];
  let entry = texts.get(w);
  if (!entry) {
    entry = {
      text: `${w.japanese} ${w.reading} ${w.readings.join(' ')} ${meaningAnswers(w).join(' ')}${notes ? ` ${w.notes}` : ''}`
        .normalize('NFKC')
        .toLowerCase(),
      kana: [w.reading, ...w.readings].map((reading) => toHiragana(reading)),
    };
    texts.set(w, entry);
  }
  return entry;
}
/** Prepares the first search in idle time, a few words at a time; returns how to stop. */
export function warmSearch(words: Word[]) {
  if (typeof requestIdleCallback !== 'function') return () => {};
  let at = 0;
  let request = 0;
  const step = (deadline: IdleDeadline) => {
    while (at < words.length && deadline.timeRemaining() > 2) searchText(words[at++]);
    if (at < words.length) request = requestIdleCallback(step);
  };
  request = requestIdleCallback(step);
  return () => cancelIdleCallback(request);
}
export function searchQuery(value: string) {
  const text = value.normalize('NFKC').trim().toLowerCase();
  return { text, kana: text && isRomaji(text) ? toHiragana(text) : '' };
}
export function matchesQuery(
  entry: { text: string; kana: string[] },
  query: ReturnType<typeof searchQuery>,
) {
  return (
    entry.text.includes(query.text) ||
    (!!query.kana && entry.kana.some((reading) => reading.includes(query.kana)))
  );
}
export function selectPage(selected: string[], visible: string[], checked: boolean) {
  const page = new Set(visible);
  return checked ? [...new Set([...selected, ...visible])] : selected.filter((id) => !page.has(id));
}
