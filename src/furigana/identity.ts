/**
 * Which sentence readings belong to a given word (v0.14.11). Pure: a reading is attributed to a
 * word only when the sentence holds the same lexical item read the same way. With the analyzer's
 * tokens, the item is found by its dictionary form (登っ → 登る, 所持/し/て → 所持), never by
 * substring; the readings shown over its kanji must equal the word's own reading, so a homograph
 * or another reading of the same kanji (人生 for 生, 来ない こ for 来る くる) is never matched.
 * Without tokens (loading or unavailable) the library's own alignment decides, which reads a word
 * only where it tiles a whole kanji run (annotate.ts).
 */
import { alignReading, annotate, type ReadingWord, type RubyPart } from './annotate';
import type { AnalyzedToken } from './context';

export type IdentityWord = ReadingWord & { readings?: readonly string[] };

const kanji = /[㐀-䶿一-鿿豈-﫿々〆ヶ]/u;
const form = (s: string) => s.normalize('NFKC').trim();

type Index = { byForm: Map<string, IdentityWord[]>; byKanji: Map<string, IdentityWord[]> };
const add = (map: Map<string, IdentityWord[]>, key: string, word: IdentityWord) => {
  const list = map.get(key);
  if (list) list.push(word);
  else map.set(key, [word]);
};
const indexes = new WeakMap<readonly IdentityWord[], Index>();
function index(words: readonly IdentityWord[]): Index {
  let found = indexes.get(words);
  if (found) return found;
  found = { byForm: new Map(), byKanji: new Map() };
  for (const word of words) {
    const written = form(word.japanese);
    add(found.byForm, written, word);
    const first = [...written].find((c) => kanji.test(c));
    if (first) add(found.byKanji, first, word);
  }
  indexes.set(words, found);
  return found;
}

/** The word's kanji, joined, with the reading of each of its readings over them. */
function kanjiReadings(word: IdentityWord) {
  const out: { text: string; reading: string }[] = [];
  for (const reading of new Set([word.reading, ...(word.readings ?? [])])) {
    const pieces = alignReading(form(word.japanese), form(reading));
    if (!pieces) continue;
    const runs = pieces.filter((p) => p.kanji);
    out.push({
      text: runs.map((p) => p.text).join(''),
      reading: runs.map((p) => p.reading).join(''),
    });
  }
  return out;
}

/**
 * For each of `parts` (the ruby shown for `text`), whether its reading belongs to one of `words`.
 * `tokens` are the analyzer's words for `text`, with their dictionary forms.
 */
export function wordReadings(
  text: string,
  parts: readonly RubyPart[],
  words: readonly IdentityWord[],
  tokens?: readonly AnalyzedToken[],
): boolean[] {
  const marked = parts.map(() => false);
  if (!words.length) return marked;
  const starts: number[] = [];
  let at = 0;
  for (const part of parts) {
    starts.push(at);
    at += part.text.length;
  }
  if (at !== text.length) return marked;
  const { byForm, byKanji } = index(words);
  // Marks the parts inside [start, end) when their readings are exactly one of the word's.
  const claim = (start: number, end: number, word: IdentityWord) => {
    const inside = parts.flatMap((part, i) =>
      part.reading && starts[i] >= start && starts[i] + part.text.length <= end ? [i] : [],
    );
    if (!inside.length) return;
    const shown = {
      text: inside.map((i) => parts[i].text).join(''),
      reading: inside.map((i) => parts[i].reading).join(''),
    };
    if (kanjiReadings(word).some((w) => w.text === shown.text && w.reading === shown.reading))
      for (const i of inside) marked[i] = true;
  };
  if (tokens) {
    // The tokens at their places in the text.
    const placed: { start: number; end: number; surface: string; base?: string }[] = [];
    let from = 0;
    for (const token of tokens) {
      const found = token.surface ? text.indexOf(token.surface, from) : -1;
      if (found < 0) continue;
      placed.push({
        start: found,
        end: found + token.surface.length,
        surface: token.surface,
        base: token.base && token.base !== '*' ? token.base : undefined,
      });
      from = found + token.surface.length;
    }
    // A word can span a few tokens (気/を/つける); only its last token may be inflected.
    for (let i = 0; i < placed.length; i++) {
      let prefix = '';
      for (let j = i; j < Math.min(placed.length, i + 4); j++) {
        if (j > i && placed[j].start !== placed[j - 1].end) break;
        const candidates = new Set([
          ...(byForm.get(form(prefix + placed[j].surface)) ?? []),
          ...(placed[j].base ? (byForm.get(form(prefix + placed[j].base!)) ?? []) : []),
        ]);
        for (const word of candidates) claim(placed[i].start, placed[j].end, word);
        prefix += placed[j].surface;
      }
    }
    return marked;
  }
  const present = new Set([...text].filter((c) => kanji.test(c)));
  for (const first of present)
    for (const word of byKanji.get(first) ?? []) {
      let start = 0;
      for (const part of annotate(text, [word], new Set([word.id]))) {
        const end = start + part.text.length;
        const i = starts.indexOf(start);
        if (
          part.reading &&
          i >= 0 &&
          parts[i].text === part.text &&
          parts[i].reading === part.reading
        )
          marked[i] = true;
        start = end;
      }
    }
  return marked;
}

/**
 * The lexical word each of `parts` belongs to (v0.14.12), so showing one reading on demand shows
 * the whole word (引き出し, 日本 and 料理 apart in 日本料理). With the analyzer's tokens a word is
 * a token; without them each reading stands alone. Parts without a reading get -1.
 */
export function lexicalGroups(
  text: string,
  parts: readonly RubyPart[],
  tokens?: readonly AnalyzedToken[],
): number[] {
  const ends: number[] = [];
  if (tokens) {
    let from = 0;
    for (const token of tokens) {
      const found = token.surface ? text.indexOf(token.surface, from) : -1;
      if (found < 0) continue;
      from = found + token.surface.length;
      ends.push(from);
    }
  }
  let at = 0;
  return parts.map((part, i) => {
    const start = at;
    at += part.text.length;
    if (!part.reading) return -1;
    const token = ends.findIndex((end) => end > start);
    return token >= 0 ? token : ends.length + i;
  });
}
