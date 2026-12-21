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
export type PreviewId = ExerciseId | 'example';
export interface PreviewEntry {
  id: PreviewId;
  label: string;
  question?: Question;
  /** Why the exercise cannot use this draft, in learner terms. */
  reason?: string;
  /**
   * Sentence choice with a valid blank and no wrong choice yet (v0.16.8): selectable under its
   * normal name; the editor guides to + Add multiple choice instead of reporting an error.
   */
  needs?: 'choices';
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
      if (!own.some((example) => example.segments.filter((s) => s.blank).length === 1))
        return 'Add a sentence and turn on Fill in the blank.';
      return 'Add multiple choice to one of the word’s sentences.';
    }
    default:
      return 'Not available for this word.';
  }
}

export function wordPreviews(word: Word, library: Word[], examples: Example[]): PreviewEntry[] {
  const pool = previewPool(word, library);
  return wordExercises.map((id) => {
    const entry = { id, label: previewLabels[id] };
    if (!registry[id].eligible(word, pool, examples))
      return { ...entry, reason: wordReason(id, word, examples) };
    try {
      const question = generate(id, word, pool, examples);
      if (id === 'matching' && question.targets.length < 2)
        return { ...entry, reason: wordReason(id, word, examples) };
      return { ...entry, question };
    } catch (error) {
      return { ...entry, reason: error instanceof Error ? error.message : String(error) };
    }
  });
}

/** Previews of a draft sentence: as an example, and in both sentence exercises. */
export function sentencePreviews(
  target: Word | undefined,
  library: Word[],
  draft: Example | Error,
): PreviewEntry[] {
  const example = { id: 'example' as const, label: previewLabels.example };
  return [
    draft instanceof Error
      ? { ...example, reason: draft.message }
      : !target
        ? { ...example, reason: 'Choose the word this sentence practices.' }
        : example,
    ...(['sentence-completion', 'sentence-choice'] as const).map((id) => {
      const entry = { id, label: previewLabels[id] };
      if (draft instanceof Error) return { ...entry, reason: draft.message };
      if (!target) return { ...entry, reason: 'Choose the word this sentence practices.' };
      const blanks = draft.segments.filter((s) => s.blank).length;
      if (!blanks)
        return {
          ...entry,
          reason: 'This sentence is an example only. Turn on Fill in the blank to practice it.',
        };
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
  ];
}
