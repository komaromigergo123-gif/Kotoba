import { attachExample } from '../practice/wordExample';
import {
  defaultConfig,
  japanese,
  type Example,
  type ExerciseId,
  type Question,
  type Word,
} from '../domain/models';
import { unresolvedSense } from '../domain/meanings';
import { registry, seeded } from '../practice/exercises';
import { hasSentenceChoices, manualChoices } from '../practice/sentenceChoices';
import type { EditField } from './editHighlight';

/**
 * Editor previews (v0.16.6): the real question generation of each exercise for a draft word or
 * sentence, with a fixed seed and the learner's library as context. Nothing is written: no
 * session, attempt, progress, study time, synchronization or audio request.
 */
export type PreviewId = ExerciseId | 'example' | 'after-answering';
/**
 * A missing editor action an exercise needs (v0.16.9): the preview names it under the exercise's
 * normal name and the editor cues the control that fixes it, never an error.
 */
export type PreviewNeed = 'sentence' | 'blank' | 'picker' | 'choices';
export interface PreviewEntry {
  id: PreviewId;
  label: string;
  question?: Question;
  /** Why the exercise cannot use this draft, in learner terms. */
  reason?: string;
  /**
   * What the learner still has to add (v0.16.8, extended in v0.16.9): no sentence, an example
   * without Fill in the blank, a missing blank or no usable wrong choice. Selectable under its normal
   * name; the editor guides to the control instead of reporting an error.
   */
  needs?: PreviewNeed;
  /** Word previews: the sentences the need applies to (`needs` 'blank', 'picker' or 'choices'). */
  sentences?: string[];
}

export const previewLabels: Record<PreviewId, string> = {
  example: 'Example',
  introduction: 'Introduction',
  matching: 'Matching pairs',
  'ja-en-choice': 'Japanese → English',
  'en-ja-choice': 'English → Japanese',
  'ja-en-type': 'Type the meaning',
  reading: 'Type the reading',
  'word-building': 'Word building',
  mental: 'Flashcards',
  'sentence-completion': 'Sentence typing',
  'sentence-choice': 'Sentence choice',
  'en-ja-type': 'Japanese recall (typing)',
  'context-meaning': 'Meaning in context',
  'after-answering': 'After answering',
};

/** The exercise a preview opens on after a field changes (v0.16.7). */
export type EditedField = 'reading' | 'answers' | 'meanings' | 'blank' | 'choices' | 'sentence';
export const fieldExercise: Record<EditedField, PreviewId> = {
  reading: 'reading',
  answers: 'ja-en-type',
  meanings: 'ja-en-type',
  blank: 'sentence-completion',
  choices: 'sentence-choice',
  sentence: 'example',
};

/**
 * Previews that show a field's content, in order of preference (v0.16.8): when the shown
 * exercise cannot show the field being edited, the preview shows one of these while it is edited.
 */
export const highlightExercises: Partial<Record<EditField, PreviewId[]>> = {
  japanese: ['introduction', 'ja-en-type'],
  reading: ['reading', 'word-building'],
  meaning: ['ja-en-type'],
  answer: ['ja-en-type'],
  sentence: ['example', 'sentence-completion'],
  translation: ['example', 'sentence-completion'],
  blank: ['sentence-completion', 'example'],
  typed: ['sentence-completion'],
  choice: ['sentence-choice'],
  variant: ['word-building'],
  note: ['after-answering'],
  'word-note': ['after-answering'],
  'prompt-hint': ['word-building', 'en-ja-choice'],
};

const wordExercises: ExerciseId[] = [
  'introduction',
  'matching',
  'ja-en-choice',
  'en-ja-choice',
  'ja-en-type',
  'reading',
  'word-building',
  'mental',
  'sentence-completion',
  'sentence-choice',
];

/** The library as practice sees it, with the draft in place of the saved word. */
export function previewPool(word: Word, library: Word[]) {
  return [word, ...library.filter((other) => other.id !== word.id && !other.archived)];
}

/** `context`: the library's sentences, whose inflected forms can serve as automatic choices. */
function generate(
  id: ExerciseId,
  word: Word,
  pool: Word[],
  examples: Example[],
  context: Example[] = examples,
  /** The meaning an English prompt asks for; otherwise the generator chooses. */
  meaning?: string,
) {
  const question = registry[id].generate(
    word,
    pool,
    seeded(1),
    defaultConfig,
    6,
    examples,
    pool,
    context,
    meaning,
  );
  // Like a session, a question without its own sentence shows one of the word's examples.
  return attachExample(question, word, examples);
}

function wordReason(id: ExerciseId, word: Word, examples: Example[]) {
  switch (id) {
    case 'matching':
    case 'ja-en-choice':
      return 'Needs another word in your library whose meanings differ from this word’s.';
    case 'en-ja-choice':
      return 'Needs another word in your library with a different meaning, written form and reading.';
    case 'reading':
      if (!/\p{Script=Han}/u.test(word.japanese))
        return 'The written form has no kanji, so the reading is not asked separately.';
      if (japanese(word.japanese, true) === japanese(word.reading, true))
        return 'The written form is the same as the reading.';
      return 'Another word with the same written form has a different reading, so the reading would be ambiguous.';
    case 'sentence-completion':
    case 'sentence-choice': {
      const own = examples.filter((example) => example.targetVocabularyId === word.id);
      if (own.length && own.every((example) => unresolvedSense(word, example)))
        return 'The meaning linked to its sentence was removed. Edit the sentence and choose a meaning again.';
      return 'Not available for this word.';
    }
    default:
      return 'Not available for this word.';
  }
}

const singleBlank = (example: Example) => example.segments.filter((s) => s.blank).length === 1;

/**
 * What a word's sentence exercise still needs, with the sentences it applies to (v0.16.9): a
 * sentence, Fill in the blank on one of its examples, or a wrong choice of the learner's own when
 * the library has no clearly different word for automatic choices (v0.17.1).
 */
export function wordNeed(
  id: ExerciseId,
  word: Word,
  examples: Example[],
  pool: () => Word[] = () => [word],
): Pick<PreviewEntry, 'needs' | 'sentences'> | undefined {
  if (id !== 'sentence-completion' && id !== 'sentence-choice') return undefined;
  const mine = examples.filter((example) => example.vocabularyIds.includes(word.id));
  if (!mine.length) return { needs: 'sentence' };
  const usable = mine.filter(
    (example) =>
      example.targetVocabularyId === word.id &&
      singleBlank(example) &&
      !unresolvedSense(word, example),
  );
  if (!usable.length) {
    const blanks = mine.filter((example) => !example.segments.some((s) => s.blank));
    if (!blanks.length) return undefined;
    return { needs: 'blank', sentences: blanks.map((example) => example.id) };
  }
  if (
    id === 'sentence-choice' &&
    !usable.some((example) => manualChoices(example) || hasSentenceChoices(word, example, pool()))
  )
    return { needs: 'choices', sentences: usable.map((example) => example.id) };
  return undefined;
}

/**
 * An entry whose question is generated when it is first read (v0.17.0). The editors build the
 * list on every keystroke; with the preview closed nothing reads it, and an open preview generates
 * the one shown question instead of all of them.
 */
function lazyEntry(
  entry: { id: ExerciseId; label: string },
  ineligible: () => string | undefined,
  generated: () => PreviewEntry,
): PreviewEntry {
  let checked: { reason?: string } | undefined;
  let result: PreviewEntry | undefined;
  const unavailable = () => (checked ??= { reason: ineligible() }).reason;
  const outcome = () => (result ??= generated());
  return {
    ...entry,
    get question() {
      return unavailable() ? undefined : outcome().question;
    },
    get reason() {
      // Only Sentence choice can still fail once eligible: no clearly different choice remains.
      return unavailable() ?? (entry.id === 'sentence-choice' ? outcome().reason : result?.reason);
    },
  };
}

export function wordPreviews(
  word: Word,
  library: Word[],
  examples: Example[],
  meaning?: string,
): PreviewEntry[] {
  let pool: Word[] | undefined;
  const words = () => (pool ??= previewPool(word, library));
  const entries = wordExercises.map((id): PreviewEntry => {
    const entry = { id, label: previewLabels[id] };
    const need = wordNeed(id, word, examples, words);
    if (need) return { ...entry, ...need };
    return lazyEntry(
      entry,
      () =>
        registry[id].eligible(word, words(), examples) ? undefined : wordReason(id, word, examples),
      () => {
        try {
          return { ...entry, question: generate(id, word, words(), examples, examples, meaning) };
        } catch (error) {
          return { ...entry, reason: error instanceof Error ? error.message : String(error) };
        }
      },
    );
  });
  return [...entries, { id: 'after-answering', label: previewLabels['after-answering'] }];
}

/** Previews of a draft sentence: as an example, and in both sentence exercises. */
export function sentencePreviews(
  target: Word | undefined,
  library: Word[],
  draft: Example | Error,
  /** Fill in the blank is on but no valid blank is chosen: the picker is the next action. */
  blankMissing = false,
  /** The library's sentences; the draft stands for its stored version. */
  context: Example[] = [],
): PreviewEntry[] {
  const after = {
    id: 'after-answering' as const,
    label: previewLabels['after-answering'],
    ...(target && blankMissing
      ? { needs: 'picker' as const }
      : draft instanceof Error
        ? { reason: draft.message }
        : !target
          ? { reason: 'Choose the word this sentence practices.' }
          : {}),
  };
  const example = { id: 'example' as const, label: previewLabels.example };
  return [
    target && blankMissing
      ? { ...example, needs: 'picker' as const }
      : draft instanceof Error
        ? { ...example, reason: draft.message }
        : !target
          ? { ...example, reason: 'Choose the word this sentence practices.' }
          : example,
    ...(['sentence-completion', 'sentence-choice'] as const).map((id) => {
      const entry = { id, label: previewLabels[id] };
      if (!target) return { ...entry, reason: 'Choose the word this sentence practices.' };
      if (blankMissing) return { ...entry, needs: 'picker' as const };
      if (draft instanceof Error) return { ...entry, reason: draft.message };
      const blanks = draft.segments.filter((s) => s.blank).length;
      if (!blanks) return { ...entry, needs: 'blank' as const };
      if (blanks > 1)
        return {
          ...entry,
          reason: `Sentence exercises use sentences with one blank; this one has ${blanks}.`,
        };
      if (draft.targetVocabularyId !== target.id || unresolvedSense(target, draft))
        return {
          ...entry,
          reason: 'The meaning linked to this sentence was removed. Choose a meaning again.',
        };
      const pool = previewPool(target, library);
      if (!registry[id].eligible(target, pool, [draft]))
        return id === 'sentence-choice' && !manualChoices(draft)
          ? { ...entry, needs: 'choices' as const }
          : {
              ...entry,
              reason:
                id === 'sentence-choice'
                  ? 'Wrong answer choices must differ from the correct answers.'
                  : 'Not available for this sentence.',
            };
      try {
        const others = context.filter((example) => example.id !== draft.id);
        return { ...entry, question: generate(id, target, pool, [draft], [draft, ...others]) };
      } catch (error) {
        return {
          ...entry,
          reason: error instanceof Error ? error.message : String(error),
        };
      }
    }),
    after,
  ];
}
