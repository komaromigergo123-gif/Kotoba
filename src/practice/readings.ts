import type { Config, Question } from '../domain/models';

export const protectedAnswers = (config: Config) =>
  config.guidedCheck ||
  config.mode === 'assessment' ||
  (config.mode === 'exam' && config.feedbackMode === 'deferred');

// Never expose a Japanese answer or the reading being tested.
export function canShowReading(q: Question, config: Config) {
  return (
    !protectedAnswers(config) &&
    !(q.exercise === 'mental' && q.recallDirection && q.recallDirection !== 'meaning') &&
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
export const readingKey = (questionId: string, wordId: string) => `${questionId}:${wordId}`;
