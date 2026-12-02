import { english, type Example, type Word } from './models';

export function meaningsOf(word: Word) {
  return word.meanings.map((meaning) => {
    const detail = word.meaningDetails?.find((item) => item.meaning === meaning);
    return { meaning, id: detail?.id, acceptedAnswers: detail?.acceptedAnswers ?? [] };
  });
}

export function meaningAnswers(word: Word) {
  return [
    ...new Set(meaningsOf(word).flatMap((sense) => [sense.meaning, ...sense.acceptedAnswers])),
  ];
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
