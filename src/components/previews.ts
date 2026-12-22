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
   * without Fill in the blank, a missing blank or no wrong choice. Selectable under its normal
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

function generate(id: ExerciseId, word: Word, pool: Word[], examples: Example[]) {
  const question = registry[id].generate(word, pool, seeded(1), defaultConfig, 6, examples);
  // Like a session, a question without its own sentence shows one of the word's examples.
  if (!question.example && id !== 'matching')
    question.example = examples.find((example) => example.vocabularyIds.includes(word.id));
  return question;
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
 * sentence, Fill in the blank on one of its examples, or wrong choices on a sentence with a blank.
 */
export function wordNeed(
  id: ExerciseId,
  word: Word,
  examples: Example[],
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
  if (id === 'sentence-choice' && !usable.some((example) => example.distractors?.length))
    return { needs: 'choices', sentences: usable.map((example) => example.id) };
  return undefined;
}

/** Generated from the whole library, so only when shown; eligible ones always have a question. */
const libraryExercises: ExerciseId[] = ['matching', 'ja-en-choice', 'en-ja-choice'];

/**
 * An entry whose question is generated when it is first read (v0.17.0). The editors build the
 * list on every keystroke; with the preview closed nothing reads it, and an open preview reads the
 * one shown question instead of all of them.
 */
function lazyEntry(
  entry: Pick<PreviewEntry, 'id' | 'label'>,
  reason: () => string | undefined,
  question: () => PreviewEntry,
): PreviewEntry {
  let generated: PreviewEntry | undefined;
  let checked: { reason?: string } | undefined;
  const result = () => (generated ??= question());
  const unavailable = () => (checked ??= { reason: reason() }).reason;
  return {
    ...entry,
    get question() {
      return unavailable() ? undefined : result().question;
    },
    get reason() {
      return (
        unavailable() ??
        // These always have a question once eligible, so the list need not generate them.
        (libraryExercises.includes(entry.id as ExerciseId) ? undefined : result().reason)
      );
    },
  };
}

export function wordPreviews(word: Word, library: Word[], examples: Example[]): PreviewEntry[] {
  let pool: Word[] | undefined;
  const words = () => (pool ??= previewPool(word, library));
  const entries = wordExercises.map((id): PreviewEntry => {
    const entry = { id, label: previewLabels[id] };
    const need = wordNeed(id, word, examples);
    if (need) return { ...entry, ...need };
    return lazyEntry(
      entry,
      () =>
        registry[id].eligible(word, words(), examples) ? undefined : wordReason(id, word, examples),
      () => {
        try {
          return { ...entry, question: generate(id, word, words(), examples) };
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
      if (id === 'sentence-choice' && !draft.distractors?.length)
        return { ...entry, needs: 'choices' as const };
      const pool = previewPool(target, library);
      if (!registry[id].eligible(target, pool, [draft]))
        return { ...entry, reason: 'Not available for this sentence.' };
      try {
        return { ...entry, question: generate(id, target, pool, [draft]) };
      } catch (error) {
        return {
          ...entry,
          reason:
            id === 'sentence-choice'
              ? 'Wrong answer choices must differ from the correct answers.'
              : error instanceof Error
                ? error.message
                : String(error),
        };
      }
    }),
    after,
  ];
}
