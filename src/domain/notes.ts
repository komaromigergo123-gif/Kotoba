import { contextualAnswers } from './meanings';
import type { Example, Word } from './models';

/**
 * Note visibility (v0.16.9, owner issue #21, D43). A word note (`Word.notes`) and a sentence note
 * (`Example.explanation`) are each shown after answering unless the learner checks Hide note
 * (`notesHidden`, `explanationHidden`). An explicit choice is applied exactly: a visible note
 * shows its text as entered, whatever it says. Data saved before v0.16.9 has no choice; it keeps
 * the outcome of the earlier automatic filter (`legacyNoteShown`) until the learner decides.
 */
const normalized = (text: string) =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\p{P}\p{Z}\p{S}\s]/gu, '');
const BOILERPLATE = /Game-context vocabulary; original practice sentence\./gi;

/**
 * The pre-v0.16.9 filter, applied only to notes without a choice: known content boilerplate and
 * exact restatements of the word and its meanings were hidden; other authored notes were shown.
 */
export function legacyNoteShown(text: string | undefined, word: Word, definitions: string[]) {
  if (!text?.trim()) return undefined;
  text = text.replace(BOILERPLATE, '').trim();
  if (!text) return undefined;
  const value = normalized(text);
  const forms = [word.japanese, `${word.japanese}${word.reading}`];
  const all = [...definitions, ...word.meanings, definitions.join(''), word.meanings.join('')];
  return forms.some((form) =>
    all.some((definition) => normalized(`${form}${definition}`) === value),
  )
    ? undefined
    : text;
}

/** The meanings the earlier filter compared a note with (the word's, and its sentence's). */
export const legacyDefinitions = (word: Word, example?: Example) => [
  ...new Set([...word.meanings, ...(example ? contextualAnswers(word, example) : [])]),
];

/** The text a note shows after answering, or undefined when it is empty or hidden. */
export function shownNote(
  text: string | undefined,
  hidden: boolean | undefined,
  word: Word,
  definitions: string[],
) {
  if (!text?.trim()) return undefined;
  if (hidden === undefined) return legacyNoteShown(text, word, definitions);
  return hidden ? undefined : text.trim();
}

/**
 * The Hide note checkbox as an editor opens it: the stored choice; for an older note the earlier
 * filter's outcome (a suppressed note starts checked, a shown one unchecked); checked for a new,
 * empty note.
 */
export function initialHidden(
  text: string | undefined,
  hidden: boolean | undefined,
  word: Word | undefined,
  definitions: string[],
) {
  // A new note always starts hidden, also after an earlier visible one was removed (v0.17.0).
  if (!text?.trim()) return true;
  if (hidden !== undefined) return hidden;
  // Without the word only the boilerplate can be recognized.
  if (!word) return !text.replace(BOILERPLATE, '').trim();
  return legacyNoteShown(text, word, definitions) === undefined;
}

/**
 * The stored choice after editing: unchanged text and checkbox keep the stored value exactly
 * (also its absence); otherwise the checkbox is stored, except for an empty note.
 */
export function storedHidden(
  text: string,
  hidden: boolean,
  original: { text?: string; hidden?: boolean; initial: boolean } | undefined,
) {
  if (original && (original.text ?? '') === text && original.initial === hidden)
    return original.hidden;
  if (!text.trim()) return original?.hidden;
  return hidden;
}

/** How many saved notes stay hidden after answering, for export choices. */
export function hiddenNotes(words: readonly Word[], examples: readonly Example[]) {
  const byId = new Map(words.map((word) => [word.id, word]));
  return (
    words.filter(
      (word) =>
        word.notes.trim() &&
        !shownNote(word.notes, word.notesHidden, word, legacyDefinitions(word)),
    ).length +
    examples.filter((example) => {
      const word = byId.get(example.targetVocabularyId ?? example.vocabularyIds[0]);
      return (
        !!word &&
        !!example.explanation?.trim() &&
        !shownNote(
          example.explanation,
          example.explanationHidden,
          word,
          legacyDefinitions(word, example),
        )
      );
    }).length
  );
}
