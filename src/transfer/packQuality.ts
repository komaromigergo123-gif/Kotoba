import { translationKey } from '../domain/meanings';
import { packEntrySchema, type PackEntry, type PackExample } from './packFormat';

/**
 * Hints about a pack's example sentences (v0.17.6). Everything here is a suggestion for the
 * author: nothing blocks an import, and no hint claims that a sentence is wrong. The importer's
 * own validation decides what is valid.
 */
export type PackHint = {
  /** Position in the vocabulary list, from 1. */
  entry: number;
  word: string;
  kind: keyof typeof hintText;
  detail?: string;
};
export const hintText = {
  invalid: 'does not match the pack format',
  missing: 'has no example sentence',
  'missing-meaning': 'has a meaning without its own example',
  unassigned: 'has examples that belong to no particular meaning',
  short: 'has a very short example without context',
  target: 'has an example that does not show where the word is used',
  'other-word': 'has a target that may be a form of another word',
  repeated: 'reuses one sentence for different meanings or words',
  kana: 'has a blank that accepts no kana answer',
  answer: 'has a completion sentence that shows its answer outside the blank',
  translation: 'has a translation that only repeats the meaning',
  distractors: 'has automatic completion choices; write distractors if none of them fits',
} as const;
/** Hints worth fixing first; the others are ideas. */
export const importantHints: ReadonlySet<PackHint['kind']> = new Set([
  'invalid',
  'missing',
  'missing-meaning',
  'short',
  'other-word',
  'repeated',
  'answer',
]);

/** A sentence shorter than this, without punctuation, rarely tells one meaning from another. */
const SHORT = 8;
const spoken = (text: string) => [...text.replace(/[\p{P}\p{S}\s]/gu, '')].length;
const kanji = /\p{Script=Han}/u;
const inflected = /[うくぐすつぬぶむるい]$/u;
/** Verbs whose written stem changes with inflection. */
const irregular = /(?:する|為る|来る|くる)$/u;
/**
 * Whether the target can be a form of this entry: the part before the last kana stays the same,
 * so 起こす gives 起こして but never 起きて (起きる).
 */
function ownForm(word: string, surface: string) {
  if (surface.includes(word) || irregular.test(word) || !inflected.test(word)) return true;
  const stem = [...word].slice(0, -1).join('');
  return !stem || surface.includes(stem);
}

export function packHints(vocabulary: readonly unknown[]): PackHint[] {
  const hints: PackHint[] = [];
  const sentences = new Map<string, { entry: number; meaning: string }>();
  vocabulary.forEach((raw, index) => {
    const parsed = packEntrySchema.safeParse(raw);
    const entry = index + 1;
    if (!parsed.success) {
      const name = (raw as { japanese?: unknown } | null)?.japanese;
      hints.push({
        entry,
        word: typeof name === 'string' ? name : '',
        kind: 'invalid',
        detail: parsed.error.issues[0]?.message,
      });
      return;
    }
    const word: PackEntry = parsed.data;
    const add = (kind: PackHint['kind'], detail?: string) =>
      hints.push({ entry, word: word.japanese, kind, ...(detail ? { detail } : {}) });
    const general = word.examples ?? [];
    const without = word.meanings.filter((sense) => !sense.examples?.length);
    if (without.length === word.meanings.length && !general.length) add('missing');
    // A single meaning's general example can only be about that meaning.
    else if (word.meanings.length > 1)
      for (const sense of without) add('missing-meaning', sense.meaning);
    if (general.length && word.meanings.length > 1) add('unassigned');
    const check = (example: PackExample, meaning: string) => {
      const text = example.japanese.trim();
      if (spoken(text) < SHORT) add('short', text);
      const forms = [word.japanese, ...(word.acceptedJapanese ?? []), word.reading];
      if (!example.targetSurface && !forms.some((form) => text.includes(form))) add('target', text);
      if (
        example.targetSurface &&
        !ownForm(word.japanese, example.targetSurface) &&
        !forms.slice(1).some((form) => ownForm(form, example.targetSurface!))
      )
        add('other-word', example.targetSurface);
      if (translationKey(example.translation) === translationKey(meaning)) add('translation', text);
      const blank = example.segments?.find((part) => part.blank);
      if (blank) {
        if (kanji.test(blank.text) && !blank.acceptedAnswers.some((answer) => !kanji.test(answer)))
          add('kana', blank.text);
        if (example.segments!.some((part) => !part.blank && part.text.includes(blank.text)))
          add('answer', text);
        if (!example.distractors?.length) add('distractors', text);
      }
      const used = sentences.get(text);
      if (used && (used.entry !== entry || used.meaning !== meaning)) add('repeated', text);
      else sentences.set(text, { entry, meaning });
    };
    for (const sense of word.meanings)
      for (const example of sense.examples ?? []) check(example, sense.meaning);
    for (const example of general) check(example, word.meanings[0].meaning);
  });
  return hints;
}

/** What a pack covers, for the author's summary. */
export function packCoverage(vocabulary: readonly unknown[]) {
  const entries = vocabulary.flatMap((raw) => packEntrySchema.safeParse(raw).data ?? []);
  const examples = entries.flatMap((word) => [
    ...(word.examples ?? []),
    ...word.meanings.flatMap((sense) => sense.examples ?? []),
  ]);
  return {
    entries: vocabulary.length,
    meanings: entries.reduce((sum, word) => sum + word.meanings.length, 0),
    examples: examples.length,
    completions: examples.filter((example) => example.segments?.some((part) => part.blank)).length,
    withoutExample: entries.filter(
      (word) => !word.examples?.length && word.meanings.every((sense) => !sense.examples?.length),
    ).length,
  };
}
