import { exampleSchema, uid, type Example, type Word } from '../domain/models';
import { meaningsOf, unresolvedSense } from '../domain/meanings';
import { initialHidden, legacyDefinitions, storedHidden } from '../domain/notes';

/**
 * The sentence editor's draft (v0.16.6): a whole Japanese sentence, its translation and the exact
 * text a sentence exercise hides. It converts to and from the stored before/target/after segments
 * without loss: fields the learner leaves untouched keep their stored value exactly.
 */
export interface SentenceDraft {
  targetId: string;
  japanese: string;
  translation: string;
  /** Used in Sentence completion: the sentence has one hidden part. */
  practice: boolean;
  /** The exact text as it appears in the sentence (may be conjugated). */
  surface: string;
  /** Which occurrence of `surface` is hidden; -1 when not chosen yet. */
  occurrence: number;
  /** Other correct answers, one per line (the hidden text itself is always correct). */
  answers: string;
  /** Wrong answer choices for multiple choice, one per line. */
  distractors: string;
  meaningId: string;
  /**
   * Stored context meanings, one per line. No longer edited or shown as the definition (v0.16.9,
   * D44); kept exactly for grading compatibility and older clients.
   */
  contextMeanings: string;
  /** Note shown after answering unless hidden. */
  explanation: string;
  /** Hide note (v0.16.9, D43). */
  explanationHidden: boolean;
}

/**
 * How the editor can treat a stored sentence. `protected` sentences (several hidden parts, or
 * segments the simple editor cannot rebuild) keep everything except the translation and note.
 */
export type SentenceShape =
  { kind: 'new' | 'example' | 'single' } | { kind: 'protected'; reason: string };

const lines = (s: string) =>
  s
    .split('\n')
    .map((v) => v.trim())
    .filter(Boolean);
const unique = (values: string[]) => [...new Set(values)];

/** Start positions of every occurrence of `part` in `text`. */
export function occurrences(text: string, part: string) {
  const found: number[] = [];
  if (!part) return found;
  for (let i = text.indexOf(part); i >= 0; i = text.indexOf(part, i + 1)) found.push(i);
  return found;
}

export function sentenceShape(example?: Example): SentenceShape {
  if (!example) return { kind: 'new' };
  const blanks = (example.segments ?? []).filter((s) => s.blank);
  if (!(example.segments ?? []).length) return { kind: 'example' };
  if (blanks.length > 1)
    return {
      kind: 'protected',
      reason: `This sentence has ${blanks.length} hidden parts. This editor changes sentences with one hidden part, so the Japanese sentence and its answers are kept exactly as they are. Sentence exercises use sentences with exactly one hidden part.`,
    };
  const blank = blanks[0];
  if (
    !example.targetVocabularyId ||
    !blank ||
    (example.segments ?? []).map((s) => s.text).join('') !== example.japanese ||
    blank.text !== example.targetSurface ||
    !blank.acceptedAnswers.length ||
    (example.segments ?? []).some((s) => !s.blank && s.acceptedAnswers.length)
  )
    return {
      kind: 'protected',
      reason:
        'This sentence was written in an older format. Its Japanese text and hidden part are kept exactly as they are.',
    };
  return { kind: 'single' };
}

/** The first written form of the word that occurs in the sentence, when it is unambiguous. */
export function suggestedSurface(word: Word | undefined, japanese: string) {
  if (!word) return '';
  return (
    [word.japanese, ...word.acceptedJapanese, word.reading, ...word.readings].find(
      (form) => form && occurrences(japanese, form).length > 0,
    ) ?? ''
  );
}

const han = /\p{Script=Han}/u;
const katakana = /[\p{Script=Katakana}ー]/u;

/**
 * The one place the word stands in the sentence exactly as written (v0.17.0, issue #22 32A), or
 * nothing when it is absent, repeated, inflected or part of a longer word (生 in 人生). Only such
 * a blank is preselected; every other sentence is left to the learner.
 */
export function exactBlank(word: Word | undefined, japanese: string) {
  const surface = suggestedSurface(word, japanese);
  const starts = occurrences(japanese, surface);
  if (starts.length !== 1) return undefined;
  const before = japanese[starts[0] - 1] ?? '';
  const after = japanese[starts[0] + surface.length] ?? '';
  for (const script of [han, katakana])
    if (
      (script.test(surface[0]) && script.test(before)) ||
      (script.test(surface.at(-1)!) && script.test(after))
    )
      return undefined;
  // One or two kana can be any part of the sentence.
  if (surface.length < 3 && !han.test(surface) && !katakana.test(surface)) return undefined;
  return { surface, occurrence: 0 };
}

const leadingSurface = (example?: Example) => {
  const blank = (example?.segments ?? []).find((s) => s.blank);
  return !blank || blank.acceptedAnswers[0] === blank.text;
};

export function draftFromExample(
  example: Example | undefined,
  wordId?: string,
  /** The practiced word, for an older note's initial Hide note state. */
  word?: Word,
): SentenceDraft {
  const blankIndex = (example?.segments ?? []).findIndex((s) => s.blank) ?? -1;
  const blank = blankIndex >= 0 ? (example!.segments ?? [])[blankIndex] : undefined;
  const before = blank
    ? example!.segments
        .slice(0, blankIndex)
        .map((s) => s.text)
        .join('')
    : '';
  const surface = example?.targetSurface ?? blank?.text ?? '';
  const starts = occurrences(example?.japanese ?? '', surface);
  return {
    targetId: example?.targetVocabularyId ?? wordId ?? example?.vocabularyIds[0] ?? '',
    japanese: example?.japanese ?? '',
    translation: example?.translation ?? '',
    practice: !!blank,
    surface,
    // Unchosen until the learner picks one when the text appears more than once.
    occurrence: blank ? starts.indexOf(before.length) : starts.length === 1 ? 0 : -1,
    answers: (leadingSurface(example)
      ? (blank?.acceptedAnswers.slice(1) ?? [])
      : blank!.acceptedAnswers
    ).join('\n'),
    distractors: example?.distractors?.join('\n') ?? '',
    meaningId: example?.meaningId ?? '',
    contextMeanings: example?.contextMeanings?.join('\n') ?? '',
    explanation: example?.explanation ?? '',
    explanationHidden: initialHidden(
      example?.explanation,
      example?.explanationHidden,
      word,
      word ? legacyDefinitions(word, example) : [],
    ),
  };
}

/** Turn a schema failure into the learner-facing reason. */
function parse(value: Example) {
  const result = exampleSchema.safeParse(value);
  if (result.success) return result.data;
  const message = result.error.issues[0]?.message ?? 'Invalid sentence';
  throw new Error(
    message.startsWith('Distractors must be distinct')
      ? 'Wrong answer choices must be different from each other and from the correct answers.'
      : message.startsWith('Distractors must contain')
        ? 'Remove empty wrong answer choices.'
        : message.startsWith('Target surface')
          ? 'The word as it appears must be text from the Japanese sentence.'
          : message,
  );
}

/**
 * Build the stored example from the draft. Unchanged fields keep their stored values exactly, so
 * saving an unedited sentence changes nothing. Throws a learner-facing reason when invalid.
 */
export function exampleFromDraft(
  draft: SentenceDraft,
  original: Example | undefined,
  options: { wordId?: string; target?: Word; id?: string; initial?: SentenceDraft },
): Example {
  const initial = options.initial ?? draftFromExample(original, options.wordId, options.target);
  const shape = sentenceShape(original);
  const same = <K extends keyof SentenceDraft>(key: K) => !!original && draft[key] === initial[key];
  const translation = same('translation') ? original!.translation : draft.translation.trim();
  const explanation = same('explanation')
    ? original?.explanation
    : draft.explanation.trim() || undefined;
  const explanationHidden = storedHidden(
    explanation ?? '',
    draft.explanationHidden,
    original && {
      text: original.explanation,
      hidden: original.explanationHidden,
      initial: initial.explanationHidden,
    },
  );
  if (shape.kind === 'protected') {
    if (!translation.trim()) throw new Error('Add the English translation.');
    // Only the translation and the note change; segments and answers stay exactly as stored.
    return parse(withoutUndefined({ ...original!, translation, explanation, explanationHidden }));
  }
  const japanese = same('japanese') ? original!.japanese : draft.japanese.trim();
  if (!japanese.trim()) throw new Error('Add the Japanese sentence.');
  if (!translation.trim()) throw new Error('Add the English translation.');
  const targetId = draft.targetId;
  if (!targetId) throw new Error('Choose the word this sentence practices.');
  const { target } = options;
  const unresolved =
    !!original?.meaningId &&
    draft.meaningId === original.meaningId &&
    targetId === original.targetVocabularyId &&
    !!target &&
    unresolvedSense(target, original);
  // A meaning link is kept only for a meaning of the chosen word (or an untouched removed one).
  const meaningId =
    draft.meaningId &&
    (unresolved || (!!target && meaningsOf(target).some((sense) => sense.id === draft.meaningId)))
      ? draft.meaningId
      : undefined;
  const vocabularyIds = unique([
    ...(original?.vocabularyIds ?? []),
    ...(options.wordId ? [options.wordId] : []),
    targetId,
  ]);
  // An emptied list is stored empty only where the sentence already had one.
  const list = (key: 'contextMeanings' | 'distractors') => {
    if (same(key)) return original?.[key];
    const values = lines(draft[key]);
    return values.length || original?.[key] ? values : undefined;
  };
  const contextMeanings = list('contextMeanings');
  const distractors = list('distractors');
  const base = {
    ...original,
    id: original?.id ?? options.id ?? uid(),
    japanese,
    translation,
    vocabularyIds,
    meaningId,
    explanation,
    explanationHidden,
    contextMeanings,
  };
  const surface = draft.surface;
  if (!draft.practice) {
    // An example only: shown with the word, never hidden in an exercise.
    const keepsSurface = !!meaningId || !!original?.targetSurface;
    const targetSurface = keepsSurface && surface.trim() ? surface : undefined;
    const targeted = !!meaningId || !!targetSurface;
    if (targetSurface && !japanese.includes(targetSurface))
      throw new Error('The word as it appears must be text from the Japanese sentence.');
    return parse(
      withoutUndefined({
        ...base,
        segments: shape.kind === 'single' ? [] : (original?.segments ?? []),
        targetVocabularyId: targeted ? targetId : undefined,
        targetSurface,
        // Wrong choices belong to the hidden part, so turning practice off removes them.
        distractors: shape.kind === 'single' ? undefined : distractors,
        contextMeanings: targeted ? contextMeanings : original?.contextMeanings,
      }),
    );
  }
  if (!surface.trim()) throw new Error('Choose the blank: select it in the sentence.');
  const starts = occurrences(japanese, surface);
  if (!starts.length)
    throw new Error(`The blank “${surface}” does not appear in the Japanese sentence anymore.`);
  if (starts.length > 1 && (draft.occurrence < 0 || draft.occurrence >= starts.length))
    throw new Error(`“${surface}” appears ${starts.length} times. Choose which one is the blank.`);
  const start = starts[starts.length > 1 ? draft.occurrence : 0];
  const others = lines(draft.answers).filter((answer) => answer !== surface);
  const unchanged = shape.kind === 'single' && japanese === original!.japanese;
  const originalBlank = (original?.segments ?? []).find((s) => s.blank);
  const sameBlank =
    unchanged &&
    surface === originalBlank?.text &&
    occurrences(japanese, surface).indexOf(start) === initial.occurrence;
  // The hidden text comes first: multiple choice shows the first answer as the correct choice.
  // A stored sentence whose first answer differs keeps its own order.
  const acceptedAnswers =
    sameBlank && same('answers')
      ? originalBlank!.acceptedAnswers
      : sameBlank && !leadingSurface(original) && lines(draft.answers).length
        ? unique(lines(draft.answers))
        : unique([surface, ...others]);
  const segments = sameBlank
    ? (original!.segments ?? []).map((s) => (s.blank ? { ...s, acceptedAnswers } : s))
    : [
        { text: japanese.slice(0, start), blank: false, acceptedAnswers: [] },
        { text: surface, blank: true, acceptedAnswers },
        { text: japanese.slice(start + surface.length), blank: false, acceptedAnswers: [] },
      ];
  return parse(
    withoutUndefined({
      ...base,
      segments,
      targetVocabularyId: targetId,
      targetSurface: surface,
      distractors,
    }),
  );
}

function withoutUndefined<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;
}

/** The hidden part with a little context on each side, to tell repeated occurrences apart. */
export function occurrenceContext(japanese: string, start: number, length: number) {
  const before = japanese.slice(Math.max(0, start - 6), start);
  const after = japanese.slice(start + length, start + length + 6);
  return {
    before: (start > 6 ? '…' : '') + before,
    hidden: japanese.slice(start, start + length),
    after: after + (start + length + 6 < japanese.length ? '…' : ''),
  };
}

/** Where the draft's blank starts in its sentence, or -1 when it is not placed. */
export function blankStart(draft: Pick<SentenceDraft, 'japanese' | 'surface' | 'occurrence'>) {
  const starts = occurrences(draft.japanese, draft.surface);
  if (!draft.surface || !starts.length) return -1;
  if (starts.length === 1) return starts[0];
  return starts[draft.occurrence] ?? -1;
}

/** Place the blank on `japanese.slice(start, end)`. */
export function placeBlank(japanese: string, start: number, end: number) {
  const surface = japanese.slice(start, end);
  return { surface, occurrence: occurrences(japanese, surface).indexOf(start) };
}

/**
 * Follow the blank through an edit of the sentence (v0.16.7): an edit before or after it moves
 * it with its text; an edit that touches it removes it, so it never jumps to another occurrence.
 */
export function followBlank(before: string, after: string, start: number, length: number) {
  if (start < 0) return -1;
  let head = 0;
  const shortest = Math.min(before.length, after.length);
  while (head < shortest && before[head] === after[head]) head++;
  let tail = 0;
  while (
    tail < shortest - head &&
    before[before.length - 1 - tail] === after[after.length - 1 - tail]
  )
    tail++;
  const editStart = head;
  const editEnd = before.length - tail;
  if (editEnd === editStart && after.length === before.length) return start;
  if (start + length <= editStart) return start;
  if (start >= editEnd) return start + after.length - before.length;
  return -1;
}

/**
 * A sentence removed from one word: deleted when it belongs to no other word, otherwise kept for
 * the others without this word's target, blank and meaning link.
 */
export function detachSentence(example: Example, wordId: string): Example | undefined {
  const ids = example.vocabularyIds.filter((id) => id !== wordId);
  if (!ids.length) return undefined;
  if (example.targetVocabularyId !== wordId) return { ...example, vocabularyIds: ids };
  const {
    targetVocabularyId: _target,
    targetSurface: _surface,
    contextMeanings: _meanings,
    meaningId: _meaning,
    japaneseOnly: _japaneseOnly,
    ...rest
  } = example;
  return { ...rest, vocabularyIds: ids, segments: [] };
}
