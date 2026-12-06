import type { Config, Example, ExerciseId, Word } from '../domain/models';
import { registry } from './exercises';

export function exerciseEligible(
  id: ExerciseId,
  w: Word,
  pool: Word[],
  config: Config,
  examples: Example[],
) {
  return (
    id !== 'context-meaning' &&
    !(
      config.mode === 'exam' &&
      config.feedbackMode === 'deferred' &&
      ['mental', 'introduction'].includes(id)
    ) &&
    (config.mode !== 'assessment' ||
      (config.assessmentKind === 'self-assessed'
        ? id === 'mental'
        : !['mental', 'introduction'].includes(id))) &&
    !(
      id === 'mental' &&
      (config.preferredRecallDirections?.[w.id] ?? config.mentalDirection) === 'reading' &&
      !registry.reading.eligible(w, pool)
    ) &&
    (!['sentence-completion', 'sentence-choice'].includes(id) ||
      config.contextualVariant !== 'japanese-only' ||
      examples.some((e) => e.japaneseOnly && registry[id].eligible(w, pool, [e]))) &&
    registry[id].eligible(w, pool, examples)
  );
}
