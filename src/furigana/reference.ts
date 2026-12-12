/**
 * The furigana reading reference (v0.14.9, D22): parsing docs/furigana/reference.txt and scoring
 * ruby parts against it. Used by the accuracy regression test and scripts/furigana-compare.mjs.
 */
import type { RubyPart } from './annotate';

const kanji = /[㐀-䶿一-鿿豈-﫿々〆ヶ]/u;
export type ReferenceRun = { start: number; end: number; readings: string[] };
export type ReferenceSentence = { category: string; text: string; runs: ReferenceRun[] };

/**
 * Parses the reference: each kanji run is followed by its reading in brackets, `|` separating
 * equally acceptable readings; adjacent bracketed runs form one run of the sentence.
 */
export function parseReference(source: string): ReferenceSentence[] {
  const sentences: ReferenceSentence[] = [];
  let category = '';
  for (const line of source.split(/\r?\n/)) {
    if (!line.trim() || line.startsWith('#')) continue;
    if (line.startsWith('@')) {
      category = line.slice(1).trim();
      continue;
    }
    let text = '';
    let chunk = '';
    const runs: ReferenceRun[] = [];
    for (const piece of line.split(/(\[[^\]]+\])/)) {
      if (!piece.startsWith('[')) {
        text += piece;
        chunk = piece;
        continue;
      }
      const readings = piece.slice(1, -1).split('|');
      let start = text.length;
      while (start > text.length - chunk.length && kanji.test(text[start - 1])) start--;
      if (start === text.length) throw new Error(`No kanji before ${piece}: ${line}`);
      const previous = runs.at(-1);
      if (previous && previous.end === start) {
        previous.end = text.length;
        previous.readings = previous.readings.flatMap((a) => readings.map((b) => a + b));
      } else runs.push({ start, end: text.length, readings });
      chunk = '';
    }
    for (let i = 0; i < text.length; i++)
      if (kanji.test(text[i]) && !runs.some((r) => i >= r.start && i < r.end))
        throw new Error(`Kanji without a reading: ${line}`);
    sentences.push({ category, text, runs });
  }
  return sentences;
}

export type Score = {
  runs: number;
  correct: number;
  wrong: number;
  missing: number;
  sentences: number;
  sentencesCorrect: number;
  byCategory: Record<string, { runs: number; correct: number }>;
  errors: string[];
};

/** Scores ruby parts per reference kanji run: correct, wrong, or missing (any kanji unread). */
export function score(reference: ReferenceSentence[], read: (text: string) => RubyPart[]): Score {
  const result: Score = {
    runs: 0,
    correct: 0,
    wrong: 0,
    missing: 0,
    sentences: reference.length,
    sentencesCorrect: 0,
    byCategory: {},
    errors: [],
  };
  for (const sentence of reference) {
    const reading: (string | undefined)[] = [];
    const covered: boolean[] = [];
    let at = 0;
    for (const part of read(sentence.text)) {
      if (part.reading) {
        reading[at] = part.reading;
        for (let k = at; k < at + part.text.length; k++) covered[k] = true;
      }
      at += part.text.length;
    }
    let all = true;
    for (const run of sentence.runs) {
      let found: string | undefined = '';
      for (let k = run.start; k < run.end && found !== undefined; k++)
        found = covered[k] ? found + (reading[k] ?? '') : undefined;
      const category = (result.byCategory[sentence.category] ??= { runs: 0, correct: 0 });
      result.runs++;
      category.runs++;
      if (found !== undefined && run.readings.includes(found)) {
        result.correct++;
        category.correct++;
        continue;
      }
      all = false;
      if (found === undefined) result.missing++;
      else result.wrong++;
      result.errors.push(
        `${sentence.text.slice(run.start, run.end)}: ${found ?? '—'} (${run.readings.join('|')})`,
      );
    }
    if (all) result.sentencesCorrect++;
  }
  return result;
}
