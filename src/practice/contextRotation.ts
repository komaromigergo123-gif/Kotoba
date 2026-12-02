import { english, type Attempt, type Example, type ExerciseId, type Word } from '../domain/models';
import { contextualAnswers } from '../domain/meanings';

export const contextualExercise = (id: ExerciseId) =>
  id === 'context-meaning' || id === 'sentence-completion' || id === 'sentence-choice';

const answerKey = (answers: string[]) => JSON.stringify(answers.map(english).sort());

export const contextKey = (example: Example) =>
  example.meaningId ??
  (example.contextMeanings?.length ? answerKey(example.contextMeanings) : example.id);

export const plannedContextKey = (wordId: string, example: Example) =>
  JSON.stringify([wordId, contextKey(example)]);

export function nextContextExamples(
  id: ExerciseId,
  word: Word,
  examples: Example[],
  history: Attempt[],
  planned: ReadonlyMap<string, number>,
  japaneseOnly = false,
) {
  if (!contextualExercise(id)) return examples;
  const counts = new Map<string, number>();
  for (const attempt of history) {
    if (!contextualExercise(attempt.exercise) || attempt.phase === 'corrective') continue;
    const key =
      attempt.contextKey ??
      (attempt.exercise === 'context-meaning' ? answerKey(attempt.expected) : undefined);
    if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const eligible = examples.filter(
    (example) =>
      example.targetVocabularyId === word.id &&
      (id === 'context-meaning'
        ? contextualAnswers(word, example).length > 0 &&
          !!(example.targetSurface || example.meaningId)
        : (!japaneseOnly || example.japaneseOnly) &&
          example.segments.some((part) => part.blank) &&
          (id !== 'sentence-choice' || !!example.distractors?.length)),
  );
  const weight = (example: Example) => {
    const key = contextKey(example);
    return (counts.get(key) ?? 0) + (planned.get(plannedContextKey(word.id, example)) ?? 0);
  };
  if (!eligible.length) return examples;
  const minimum = Math.min(...eligible.map(weight));
  return eligible.filter((example) => weight(example) === minimum);
}
