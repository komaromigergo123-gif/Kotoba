import type { Attempt, Config, Example, ExerciseId, Session, Word } from '../domain/models';
import { currentExercises, replacementExercise } from './exercises';
import { packExerciseEligibility } from '../progression/skills';
import { exerciseEligible } from './eligibility';

export const examMistake = (attempt: Attempt) =>
  !attempt.preparationSupport && (attempt.result === 'incorrect' || attempt.result === 'skipped');

export function examMistakePlan(
  session: Session,
  attempts: Attempt[],
  words: Word[],
  examples: Example[],
  base: Config,
  offset = 0,
) {
  const packIds = session.officialExam ? [session.officialExam.packId] : session.config.packIds;
  const config: Config = currentExercises({
    ...base,
    mode: 'practice',
    assessmentKind: undefined,
    feedbackMode: 'immediate',
    selection: 'random',
    packIds,
    wordIds: undefined,
    packActivity: session.officialExam ? 'practice' : undefined,
    guidedCheck: undefined,
    introducedOnly: undefined,
    preparation: undefined,
    weakSkill: undefined,
    preferredExercises: undefined,
    preferredRecallDirections: undefined,
    adaptive: false,
    unlimited: false,
    contextualVariant: 'translation',
    readingDisplay: 'hidden',
  });
  const scope = words.filter(
    (word) =>
      !word.archived && (!packIds.length || word.packIds.some((id) => packIds.includes(id))),
  );
  const byId = new Map(scope.map((word) => [word.id, word]));
  const authored = new Map<string, Example[]>();
  for (const example of examples) {
    if (!example.targetVocabularyId) continue;
    const items = authored.get(example.targetVocabularyId) ?? [];
    items.push(example);
    authored.set(example.targetVocabularyId, items);
  }
  const eligible = session.officialExam && packExerciseEligibility(scope, config.acceptKana);
  const missed = new Map<string, Set<ExerciseId>>();
  for (const attempt of attempts) {
    if (attempt.sessionId !== session.id || !examMistake(attempt)) continue;
    const word = byId.get(attempt.vocabularyId);
    if (!word) continue;
    const id =
      attempt.exercise === 'context-meaning' ? 'ja-en-type' : replacementExercise(attempt.exercise);
    const context = authored.get(word.id) ?? [];
    if (
      !exerciseEligible(id, word, scope, config, context) ||
      (eligible && !eligible(id, word, context))
    )
      continue;
    const ids = missed.get(word.id) ?? new Set<ExerciseId>();
    ids.add(id);
    missed.set(word.id, ids);
  }
  const entries = [...missed].flatMap(([wordId, ids]) => [...ids].map((id) => ({ wordId, id })));
  const size = session.officialExam ? 10 : Math.min(20, base.count);
  const start = Math.min(offset, Math.max(0, entries.length - 1));
  const targets = new Map<string, Set<ExerciseId>>();
  for (const { wordId, id } of entries.slice(start, start + size)) {
    const ids = targets.get(wordId) ?? new Set<ExerciseId>();
    ids.add(id);
    targets.set(wordId, ids);
  }
  return {
    targets,
    size,
    total: entries.length,
    config: {
      ...config,
      wordIds: [...targets.keys()],
      exercises: [...new Set([...targets.values()].flatMap((ids) => [...ids]))],
      count: Math.min(size, entries.length - start),
    },
  };
}
