import type { Config, ExerciseId } from '../domain/models';
export const assessmentFocus: Record<string, ExerciseId[]> = {
  meaning: ['ja-en-type'],
  reading: ['reading'],
  production: ['word-building'],
  receptive: ['ja-en-type', 'reading', 'context-meaning'],
  balanced: ['ja-en-type', 'word-building', 'reading', 'context-meaning', 'sentence-completion'],
};
export function assessmentPreset(config: Config, focus: string, selfAssessed = false): Config {
  return {
    ...config,
    mode: 'assessment',
    preparation: undefined,
    assessmentKind: selfAssessed ? 'self-assessed' : 'objective',
    adaptive: false,
    exercises: selfAssessed ? ['mental'] : (assessmentFocus[focus] ?? assessmentFocus.balanced),
    mentalDirection:
      focus === 'reading' ? 'reading' : focus === 'production' ? 'production' : 'meaning',
    unlimited: false,
    maxRetries: 0,
    readingDisplay: 'hidden',
    furigana: false,
    feedbackMode: 'deferred',
  };
}

export const deferredExam = (config: Config) =>
  (config.mode === 'exam' || config.mode === 'assessment') && config.feedbackMode === 'deferred';
