import { english, type Attempt, type Example, type ExerciseId, type Word } from '../domain/models';
import { contextualAnswers, unresolvedSense } from '../domain/meanings';
import { hasSentenceChoices } from './sentenceChoices';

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
  /** The words automatic sentence choices come from. */
  pool: Word[],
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
      !unresolvedSense(word, example) &&
      (id === 'context-meaning'
        ? contextualAnswers(word, example).length > 0 &&
          !!(example.targetSurface || example.meaningId)
        : example.segments.some((part) => part.blank) &&
          (id !== 'sentence-choice' || hasSentenceChoices(word, example, pool))),
  );
  const weight = (example: Example) => {
    const key = contextKey(example);
    return (counts.get(key) ?? 0) + (planned.get(plannedContextKey(word.id, example)) ?? 0);
  };
  if (!eligible.length) return examples;
  const minimum = Math.min(...eligible.map(weight));
  const candidates = eligible.filter((example) => weight(example) === minimum);
  // A sense can have several sentences. Break ties by actual presentation, including retries.
  const seen = new Map<string, string>();
  for (const a of history)
    if (a.exampleId && (seen.get(a.exampleId) ?? '') < a.timestamp)
      seen.set(a.exampleId, a.timestamp);
  const recent = (example: Example) => seen.get(example.id) ?? '';
  const oldest = candidates.map(recent).sort()[0];
  return candidates.filter((example) => recent(example) === oldest);
}
