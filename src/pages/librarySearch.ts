import { isRomaji, toHiragana } from 'wanakana';
import { meaningAnswers } from '../domain/meanings';
import type { Word } from '../domain/models';
/**
 * Searchable text per word: written form, kana readings and every accepted English meaning, and
 * the notes unless `notes` is false (Overview's Search words, v0.16.6).
 */
export function searchIndex(words: Word[], notes = true) {
  return new Map(
    words.map((w) => [
      w.id,
      {
        text: `${w.japanese} ${w.reading} ${w.readings.join(' ')} ${meaningAnswers(w).join(' ')}${notes ? ` ${w.notes}` : ''}`
          .normalize('NFKC')
          .toLowerCase(),
        kana: [w.reading, ...w.readings].map((reading) => toHiragana(reading)),
      },
    ]),
  );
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
