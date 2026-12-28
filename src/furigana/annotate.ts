/**
 * Contextual sentence furigana (v0.14.9, D22) from the library's authored readings only.
 * A reading is shown only where library words account for a whole run of kanji with one
 * reading; everything else renders as written, so a reading is never guessed. Presentation
 * only: nothing here is stored, synchronized or compared with answers.
 */
export type RubyPart = { text: string; reading?: string };
export type ReadingWord = { id: string; japanese: string; reading: string };

const kanji = /[㐀-䶿一-鿿豈-﫿々〆ヶ]/u;
const hiragana = /[ぁ-ゟ]/u;
const isKanji = (c: string | undefined) => !!c && kanji.test(c);
const toHiragana = (s: string) =>
  s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));

type Piece = { text: string; kanji: boolean; reading?: string };

/**
 * Splits a word into kanji and kana runs and gives each kanji run its part of the reading,
 * aligned on the kana runs. Undefined when the alignment is not unique.
 */
export function alignReading(japanese: string, reading: string): Piece[] | undefined {
  const runs: Piece[] = [];
  for (const c of japanese) {
    const k = isKanji(c);
    const last = runs.at(-1);
    if (last && last.kanji === k) last.text += c;
    else runs.push({ text: c, kanji: k });
  }
  if (!runs.some((r) => r.kanji)) return undefined;
  const target = toHiragana(reading.normalize('NFKC'));
  const solutions: string[][] = [];
  const walk = (index: number, at: number, found: string[]) => {
    if (solutions.length > 1) return;
    if (index === runs.length) {
      if (at === target.length) solutions.push(found);
      return;
    }
    const run = runs[index];
    if (!run.kanji) {
      const kana = toHiragana(run.text);
      if (target.startsWith(kana, at)) walk(index + 1, at + kana.length, found);
      return;
    }
    for (let end = at + 1; end <= target.length; end++)
      walk(index + 1, end, [...found, target.slice(at, end)]);
  };
  walk(0, 0, []);
  if (solutions.length !== 1 || solutions[0].some((r) => !/^[ぁ-ゟー]+$/u.test(r)))
    return undefined;
  let next = 0;
  return runs.map((r) => (r.kanji ? { ...r, reading: solutions[0][next++] } : r));
}

type Candidate = { pieces: Piece[]; preferred: boolean };
// Index by the first kanji cheaply. Only align words that could actually occur in this
// sentence. Reuse an unchanged word's alignment across library edits and pack projections.
const indexes = new WeakMap<readonly ReadingWord[], Map<string, ReadingWord[]>>();
const alignments = new WeakMap<ReadingWord, Piece[] | null>();
function index(words: readonly ReadingWord[]) {
  let byFirst = indexes.get(words);
  if (byFirst) return byFirst;
  byFirst = new Map();
  for (const word of words) {
    const first = kanji.exec(word.japanese)?.[0];
    if (!first) continue;
    const list = byFirst.get(first) ?? [];
    list.push(word);
    byFirst.set(first, list);
  }
  indexes.set(words, byFirst);
  return byFirst;
}
function candidates(words: readonly ReadingWord[], referenced: ReadonlySet<string>) {
  const resolved = new Map<string, Candidate[]>();
  return {
    get(first: string): Candidate[] {
      const known = resolved.get(first);
      if (known) return known;
      const matches: Candidate[] = [];
      for (const word of index(words).get(first) ?? []) {
        let pieces = alignments.get(word);
        if (pieces === undefined) {
          pieces = alignReading(word.japanese.trim(), word.reading.trim()) ?? null;
          alignments.set(word, pieces);
        }
        if (pieces) matches.push({ pieces, preferred: referenced.has(word.id) });
      }
      resolved.set(first, matches);
      return matches;
    },
  };
}

/**
 * The okurigana that stays when a word conjugates: all but its final kana (生きる → 生き,
 * 読む → 読). The stem of する compounds is the kanji alone; 来る changes its reading when it
 * conjugates (来ます, 来ない), so only its dictionary form is read.
 */
function stable(kanji: string, okurigana: string) {
  if (okurigana === 'する') return '';
  if (kanji.endsWith('来') && okurigana === 'る') return undefined;
  return okurigana.slice(0, -1);
}

/** The word matched at `at`: the end position and the readings of its kanji runs. */
function matchAt(text: string, at: number, c: Candidate) {
  const first = c.pieces.findIndex((p) => p.kanji);
  const parts: RubyPart[] = [];
  let i = at;
  for (const piece of c.pieces.slice(first)) {
    if (!text.startsWith(piece.text, i)) {
      // A trailing kana run may conjugate: the word then ends at its last kanji run, followed
      // by the unchanging part of its okurigana and more kana (食べる → 食べました).
      if (piece.kanji || piece !== c.pieces.at(-1)) return undefined;
      const stem = stable(c.pieces.at(-2)!.text, piece.text);
      if (
        stem === undefined ||
        !text.startsWith(stem, i) ||
        // A stem without okurigana must be followed by kana (読んだ, never 読書).
        (!stem && !hiragana.test(text[i] ?? ''))
      )
        return undefined;
      break;
    }
    parts.push(piece.kanji ? { text: piece.text, reading: piece.reading } : { text: piece.text });
    i += piece.text.length;
  }
  return { end: i, parts };
}

/**
 * Ruby parts for a sentence. Each maximal kanji sequence is annotated only when authored words
 * tile it completely with one reading; a referenced word wins over a homograph from the rest of
 * the library. `hidden` ranges (the tested target) are left as written.
 */
export function annotate(
  text: string,
  words: readonly ReadingWord[],
  referenced: ReadonlySet<string> = new Set(),
  hidden: readonly [number, number][] = [],
): RubyPart[] {
  const byFirst = candidates(words, referenced);
  const blocked = (from: number, to: number) => hidden.some(([a, b]) => from < b && to > a);
  // Tiles text[at..] up to the end of its kanji sequence; undefined when not uniquely possible.
  type Tiling = { end: number; parts: RubyPart[] } | undefined | null;
  const tiled = new Map<number, Tiling>();
  const tile = (at: number): Tiling => {
    if (!tiled.has(at)) tiled.set(at, tileFrom(at));
    return tiled.get(at);
  };
  const tileFrom = (at: number): Tiling => {
    const options = (byFirst.get(text[at]) ?? [])
      .map((c) => ({ c, m: matchAt(text, at, c) }))
      .flatMap(({ c, m }) => {
        if (!m || blocked(at, m.end)) return [];
        // Ending in kana, or before a character that is not kanji, the match is complete;
        // ending inside a run of kanji, the rest of the run must be tiled too.
        if (!isKanji(text[m.end]) || !isKanji(text[m.end - 1]))
          return [{ c, end: m.end, parts: m.parts }];
        const rest = tile(m.end);
        return rest ? [{ c, end: rest.end, parts: [...m.parts, ...rest.parts] }] : [];
      });
    if (!options.length) return undefined;
    const longest = Math.max(...options.map((o) => o.end));
    let best = options.filter((o) => o.end === longest);
    if (best.some((o) => o.c.preferred)) best = best.filter((o) => o.c.preferred);
    const key = (o: (typeof best)[number]) => JSON.stringify(o.parts);
    return best.every((o) => key(o) === key(best[0])) ? best[0] : null;
  };
  const out: RubyPart[] = [];
  const push = (part: RubyPart) => {
    const last = out.at(-1);
    if (!part.reading && last && !last.reading) last.text += part.text;
    else out.push(part);
  };
  let i = 0;
  while (i < text.length) {
    if (isKanji(text[i]) && !isKanji(text[i - 1])) {
      const found = tile(i);
      if (found) {
        found.parts.forEach(push);
        i = found.end;
        continue;
      }
      let end = i;
      while (isKanji(text[end])) end++;
      push({ text: text.slice(i, end) });
      i = end;
      continue;
    }
    push({ text: text[i] });
    i++;
  }
  return out;
}
