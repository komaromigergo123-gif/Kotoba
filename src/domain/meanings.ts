import { english, japanese, type Example, type Word } from './models';

/**
 * Word-level accepted English answers (v0.16.7, owner issue #19). They are stored as one extra
 * `meaningDetails` entry with this fixed ID, so every client version, backup and synchronization
 * keeps them verbatim (an unknown field would be stripped by an older client's schema). The entry
 * is never a meaning: `meaningsOf` leaves it out, so it is never a prompt, a choice label, a sense
 * of a sentence or part of a sense's contextual answers. Only `meaningAnswers` (Type the meaning
 * and the ambiguity checks) and `acceptedAnswersOf` (the editor's flat list) include it.
 */
export const WORD_ANSWERS_ID = 'word-answers';
const WORD_ANSWERS_LABEL = 'Other accepted answers';

const isSense = (detail: { id: string }) => detail.id !== WORD_ANSWERS_ID;

/** The sense details of a word, without the word-level entry. */
export const senseDetails = (word: Word) => (word.meaningDetails ?? []).filter(isSense);

/** Answers accepted for the word as a whole, not for one meaning. */
export const wordAnswers = (word: Word) =>
  word.meaningDetails?.find((detail) => !isSense(detail))?.acceptedAnswers ?? [];

/** The stored entry for word-level answers, or none when there are none. */
export const wordAnswersDetail = (answers: string[]) =>
  answers.length
    ? [{ id: WORD_ANSWERS_ID, meaning: WORD_ANSWERS_LABEL, acceptedAnswers: answers }]
    : [];

/** The longest prompt hint the editor takes: one short line under the prompt. */
export const PROMPT_HINT_LIMIT = 80;

const japaneseScript = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

/** Whether a prompt hint would give the answer away: it names the word or its reading. */
export function hintReveals(
  word: Pick<Word, 'japanese' | 'reading' | 'readings' | 'acceptedJapanese'>,
  hint: string,
) {
  const text = japanese(hint, true);
  return [word.japanese, word.reading, ...word.readings, ...word.acceptedJapanese].some(
    // A word written in Latin letters may stand inside an ordinary English one.
    (form) => japaneseScript.test(form) && text.includes(japanese(form, true)),
  );
}

/** The hint shown with a meaning when it is the prompt (issue #26), never one with the answer. */
export function promptHint(word: Word, meaning: string) {
  const hint = senseDetails(word).find((detail) => detail.meaning === meaning)?.promptHint;
  return hint && !hintReveals(word, hint) ? hint : undefined;
}

export function meaningsOf(word: Word) {
  const details = senseDetails(word);
  return word.meanings.map((meaning) => {
    const detail = details.find((item) => item.meaning === meaning);
    return { meaning, id: detail?.id, acceptedAnswers: detail?.acceptedAnswers ?? [] };
  });
}

/** Every other accepted English answer once, sense answers first in meaning order. */
export function acceptedAnswersOf(word: Word) {
  return [
    ...new Set([
      ...meaningsOf(word).flatMap((sense) => sense.acceptedAnswers),
      ...wordAnswers(word),
    ]),
  ];
}

export function meaningAnswers(word: Word) {
  return [
    ...new Set([
      ...meaningsOf(word).flatMap((sense) => [sense.meaning, ...sense.acceptedAnswers]),
      ...wordAnswers(word),
    ]),
  ];
}

/**
 * A sense-specific example whose meaning no longer exists on its target (A33). It keeps its
 * authored fields and reference, is flagged for relinking and is skipped by contextual exercises.
 */
export function unresolvedSense(word: Word, example: Example) {
  return (
    !!example.meaningId &&
    example.targetVocabularyId === word.id &&
    !meaningsOf(word).some((sense) => sense.id === example.meaningId)
  );
}

export function contextualAnswers(word: Word, example: Example) {
  if (!example.meaningId) return example.contextMeanings ?? [];
  const sense = meaningsOf(word).find((item) => item.id === example.meaningId);
  return sense
    ? [...new Set([sense.meaning, ...sense.acceptedAnswers, ...(example.contextMeanings ?? [])])]
    : [];
}

/** Normalize spelling and punctuation for duplicate review, never infer synonyms. */
export function translationKey(value: string) {
  return english(value)
    .replace(/[.!?。！？]+$/u, '')
    .trim();
}

export const translationReviewKey = (value: string) => translationKey(value).replace(/^to /, '');
