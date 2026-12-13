/**
 * Contextual sentence furigana from a morphological analyzer (v0.14.9, D22). Pure: the worker
 * supplies the analyzer's words and readings; this module turns them into ruby parts, corrects
 * the readings of counted numbers and 何, keeps the library's authored readings where they apply in
 * context and never reads a concealed range.
 */
import { alignReading, annotate, type ReadingWord, type RubyPart } from './annotate';
import { countReading, isCounter, isNumeral, numberValue, whatCountReading } from './numerals';

/**
 * One analyzed word: its exact surface, its reading in kana when the analyzer knows it, and its
 * dictionary form (登っ → 登る) for lexical identity (identity.ts, v0.14.11).
 */
export type AnalyzedToken = { surface: string; reading?: string; base?: string };

const kanji = /[㐀-䶿一-鿿豈-﫿々〆ヶ]/u;
const hasKanji = (s: string) => [...s].some((c) => kanji.test(c));
const hiragana = (s: string) =>
  s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));

type Span = { start: number; end: number; reading?: string };

/** Places tokens on the text; a token that does not match the text at its place is dropped. */
function place(text: string, tokens: readonly AnalyzedToken[]): Span[] {
  const spans: Span[] = [];
  let at = 0;
  for (const token of tokens) {
    if (!token.surface || !text.startsWith(token.surface, at)) {
      const found = token.surface ? text.indexOf(token.surface, at) : -1;
      if (found < 0) continue;
      at = found;
    }
    const reading = token.reading && hiragana(token.reading.normalize('NFKC'));
    spans.push({
      start: at,
      end: at + token.surface.length,
      reading: reading && /^[ぁ-ゟー]+$/u.test(reading) ? reading : undefined,
    });
    at += token.surface.length;
  }
  return spans;
}

const allNumerals = (s: string) => !!s && [...s].every(isNumeral);

/**
 * Counted numbers: a number followed by a counter is read as counted (三匹 → さんびき), whether
 * the analyzer split it (三/匹) or kept it whole with the plain reading (一日 → いちにち, or
 * ついたち after a month). A whole word with another reading is the analyzer's own word and
 * stays (十分 じゅうぶん, 一人 ひとり, 一緒).
 */
function counted(text: string, spans: Span[]): Span[] {
  const out: Span[] = [];
  const numbered = new Set<Span>();
  for (let i = 0; i < spans.length; i++) {
    const span = spans[i];
    const surface = text.slice(span.start, span.end);
    const date = /月の?$/u.test(text.slice(0, span.start));
    // 何 before a counter or before だ, で, と, の, な (なんの, なんで, なんだ, なんと).
    if (surface === '何' && span.reading) {
      const next = spans[i + 1];
      const after = next && text.slice(next.start, next.end);
      const counter = after?.[0];
      const what = counter && after && isCounter(counter) && whatCountReading(counter);
      const rest = what && next.reading && restOf(after, counter, next.reading);
      if (what && rest !== undefined) {
        out.push({ start: span.start, end: next.end, reading: what + rest });
        i++;
        continue;
      }
      if (/^[だでとのな]/u.test(text.slice(span.end))) {
        out.push({ ...span, reading: 'なん' });
        continue;
      }
      out.push(span);
      continue;
    }
    // IPADIC reads a lone 間 as ま (瞬く間, 間もなく); after の or an adjective it is あいだ
    // (その間, 二人の間, 長い間).
    if (surface === '間' && span.reading === 'ま' && /[のい]$/u.test(text.slice(0, span.start))) {
      out.push({ ...span, reading: 'あいだ' });
      continue;
    }
    if (!allNumerals(surface[0] ?? '')) {
      out.push(span);
      continue;
    }
    // Numbers split over several words: 二/十/日.
    let j = i;
    let number = '';
    while (j < spans.length && allNumerals(text.slice(spans[j].start, spans[j].end))) {
      number += text.slice(spans[j].start, spans[j].end);
      j++;
    }
    if (j > i) {
      const next = spans[j];
      const after = next ? text.slice(next.start, next.end) : '';
      const counter = isCounter(after[0] ?? '') ? after[0] : '';
      const reading = numberValue(number) !== undefined && countReading(number, counter, date);
      const rest = counter && next?.reading ? restOf(after, counter, next.reading) : '';
      if (reading && rest !== undefined && (counter || !kanji.test(text[spans[j - 1].end] ?? ''))) {
        const end = counter ? next.end : spans[j - 1].end;
        const whole = { start: span.start, end, reading: reading + rest };
        out.push(whole);
        if (counter) numbered.add(whole);
        i = counter ? j : j - 1;
        continue;
      }
      out.push(span);
      continue;
    }
    // One word holding the number and its counter, read plainly by the analyzer: 一日, 三人.
    const digits = surface.match(/^[〇一二三四五六七八九十百千万]+/u)?.[0] ?? '';
    const counter = surface.slice(digits.length);
    if (digits && isCounter(counter) && span.reading) {
      const plainNumber = countReading(digits, '');
      const plainCounter = counterBase[counter];
      const reading = countReading(digits, counter, date);
      if (reading && plainNumber && span.reading === plainNumber + plainCounter) {
        const whole = { ...span, reading };
        out.push(whole);
        numbered.add(whole);
        continue;
      }
    }
    out.push(span);
  }
  // 中 after a counted span means "throughout" (一日中, 一年中).
  for (let i = 1; i < out.length; i++) {
    if (numbered.has(out[i - 1]) && text.slice(out[i].start, out[i].end) === '中')
      out[i] = { ...out[i], reading: 'じゅう' };
  }
  return out;
}

/** The plain reading of each counter as a dictionary gives it on its own. */
const counterBase: Record<string, string> = {
  人: 'にん',
  日: 'にち',
  月: 'がつ',
  時: 'じ',
  分: 'ふん',
  本: 'ほん',
  匹: 'ひき',
  杯: 'はい',
  泊: 'はく',
  個: 'こ',
  回: 'かい',
  階: 'かい',
  冊: 'さつ',
  歳: 'さい',
  才: 'さい',
  件: 'けん',
  軒: 'けん',
  曲: 'きょく',
  週: 'しゅう',
  頭: 'とう',
  点: 'てん',
  着: 'ちゃく',
  足: 'そく',
  枚: 'まい',
  台: 'だい',
  番: 'ばん',
  度: 'ど',
  秒: 'びょう',
  倍: 'ばい',
  円: 'えん',
  年: 'ねん',
};

/**
 * The reading of what follows the counter in its word (日間 にちかん → かん), when the word's
 * reading starts with the counter's plain reading; '' when the word is the counter alone.
 */
function restOf(word: string, counter: string, reading: string) {
  if (word === counter) return '';
  const base = counterBase[counter];
  if (!base || !reading.startsWith(base)) return undefined;
  const rest = reading.slice(base.length);
  // The rest of the word must be read by the rest of the reading alone (間 → かん).
  return alignReading(word.slice(counter.length), rest) || !hasKanji(word.slice(counter.length))
    ? rest
    : undefined;
}

/**
 * Ruby parts for `text` from the analyzer's tokens. The sentence's own vocabulary is read as
 * authored where it applies in context: `own` words replace the analyzer's reading of a word the
 * analyzer found when they read all of its kanji (日本 in 日本/料理, 食べる in 食べ), and
 * `authored` (annotate over those words for the whole sentence) applies where the analyzer has a
 * word or kanji boundary at both of its ends, for vocabulary the analyzer splits. A stem or
 * homograph that only covers part of the analyzer's word never applies. `library` holds readings
 * from the whole library, used only where the analyzer has none. `hidden` ranges (the tested
 * word) are never read.
 */
export function contextRuby(
  text: string,
  tokens: readonly AnalyzedToken[],
  {
    own = [],
    authored = [],
    library = [],
    hidden = [],
    rules = true,
  }: {
    own?: readonly ReadingWord[];
    authored?: readonly RubyPart[];
    library?: readonly RubyPart[];
    hidden?: readonly (readonly [number, number])[];
    /** False only to measure the analyzer's own readings (scripts/furigana-compare.mjs). */
    rules?: boolean;
  } = {},
): RubyPart[] {
  const blocked = (from: number, to: number) => hidden.some(([a, b]) => from < b && to > a);
  const placed = place(text, tokens);
  const spans = rules ? counted(text, placed) : placed;
  // The reading of each kanji run, by its start.
  const reading = new Map<number, { end: number; reading: string }>();
  const covered = new Set<number>();
  const boundaries = new Set<number>();
  const set = (at: number, end: number, value: string) => {
    for (const [start, run] of reading) if (start < end && run.end > at) reading.delete(start);
    reading.set(at, { end, reading: value });
    for (let k = at; k < end; k++) covered.add(k);
  };
  for (const span of spans) {
    const surface = text.slice(span.start, span.end);
    // Word boundaries and the kanji/kana boundaries inside each word (食|べ).
    boundaries.add(span.start).add(span.end);
    for (let k = span.start + 1; k < span.end; k++)
      if (kanji.test(text[k]) !== kanji.test(text[k - 1])) boundaries.add(k);
    if (!hasKanji(surface) || blocked(span.start, span.end)) continue;
    const pieces = span.reading ? alignReading(surface, span.reading) : undefined;
    let at = span.start;
    for (const piece of pieces ?? []) {
      if (piece.kanji && piece.reading) set(at, at + piece.text.length, piece.reading);
      at += piece.text.length;
    }
    // The sentence's own vocabulary, when it reads all of this word's kanji.
    if (!own.length) continue;
    const mine = annotate(surface, own, new Set(own.map((w) => w.id)));
    const read = mine.filter((p) => p.reading).reduce((n, p) => n + p.text.length, 0);
    if (read !== [...surface].filter((c) => kanji.test(c)).length) continue;
    at = span.start;
    for (const part of mine) {
      if (part.reading) set(at, at + part.text.length, part.reading);
      at += part.text.length;
    }
  }
  const apply = (parts: readonly RubyPart[], onlyGaps: boolean) => {
    let at = 0;
    for (const part of parts) {
      const end = at + part.text.length;
      if (part.reading && !blocked(at, end)) {
        const gap = [...Array(end - at).keys()].every((k) => !covered.has(at + k));
        const agrees = boundaries.has(at) && boundaries.has(end);
        if (onlyGaps ? gap : agrees) set(at, end, part.reading);
      }
      at = end;
    }
  };
  if (authored.map((p) => p.text).join('') === text) apply(authored, false);
  if (library.map((p) => p.text).join('') === text) apply(library, true);

  const out: RubyPart[] = [];
  const push = (part: RubyPart) => {
    const last = out.at(-1);
    if (!part.reading && last && !last.reading) last.text += part.text;
    else out.push(part);
  };
  for (let i = 0; i < text.length;) {
    const run = reading.get(i);
    if (run) {
      push({ text: text.slice(i, run.end), reading: run.reading });
      i = run.end;
    } else push({ text: text[i++] });
  }
  return out;
}
