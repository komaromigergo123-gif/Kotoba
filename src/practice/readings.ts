import type { Config, Question } from '../domain/models';

export const protectedAnswers = (config: Config) =>
  config.guidedCheck ||
  config.mode === 'assessment' ||
  (config.mode === 'exam' && config.feedbackMode === 'deferred');

// Never expose a Japanese answer or the reading being tested.
export function canShowReading(q: Question, config: Config) {
  return (
    !protectedAnswers(config) &&
    !(q.exercise === 'mental' && q.recallDirection !== 'meaning') &&
    [
      'introduction',
      'matching',
      'ja-en-choice',
      'ja-en-type',
      'mental',
      'context-meaning',
    ].includes(q.exercise)
  );
}
export function automaticReading(q: Question, config: Config) {
  const policy = config.readingDisplay ?? 'introductions';
  return (
    canShowReading(q, config) &&
    (q.exercise === 'introduction'
      ? policy !== 'hidden'
      : policy === 'always' && q.exercise !== 'matching')
  );
}
/**
 * Whether the exercise asks only for a meaning (F02, A26). Hearing or reading the pronunciation
 * of its visible Japanese prompt reveals nothing it tests, so neither audio nor a shown reading
 * is assistance there.
 */
export const testsMeaningOnly = (q: Question) =>
  ['matching', 'ja-en-choice', 'ja-en-type', 'context-meaning'].includes(q.exercise) ||
  (q.exercise === 'mental' && q.recallDirection === 'meaning');
/** A shown reading (automatic or revealed) is assistance only where it can reveal what is tested. */
export const readingIsAssistance = (q: Question) =>
  q.exercise !== 'introduction' && !testsMeaningOnly(q);
export const readingKey = (questionId: string, wordId: string) => `${questionId}:${wordId}`;
