import {
  creditedAnswer,
  progressionEvidence,
  type Attempt,
  type ExerciseId,
} from '../domain/models';
import { replacementExercise } from '../practice/exercises';

/** The exercises a word's own answers completed, before any familiarity credit. */
export type ObservedSkills = { completed: ExerciseId[]; creditedConstruction: boolean };

/** Independent initial successes: the first answer of each exercise in each session counts. */
export function observedSkills(attempts: readonly Attempt[]): ObservedSkills {
  let creditedConstruction = false;
  const observations = new Set<string>();
  const completed = new Set<ExerciseId>();
  for (const a of [...attempts].sort((a, b) =>
    a.timestamp < b.timestamp ? -1 : a.timestamp > b.timestamp ? 1 : 0,
  )) {
    if (
      !progressionEvidence(a) ||
      a.phase === 'corrective' ||
      a.phase === 'followup' ||
      a.phase === 'introduction' ||
      a.exercise === 'introduction' ||
      a.exercise === 'context-meaning' ||
      a.preparationSupport ||
      (a.exercise === 'mental' && (a.recallDirection ?? 'meaning') !== 'meaning')
    )
      continue;
    const key = `${a.exercise} ${a.sessionId}`;
    if (observations.has(key)) continue;
    observations.add(key);
    if (
      a.exercise === 'mental'
        ? a.assessment === 'knew' &&
          a.readingAssisted === false &&
          !a.audioAssisted &&
          !a.hint &&
          !a.equivalent &&
          a.known === undefined &&
          (a.result === 'self-assessed' || a.result === 'revealed')
        : creditedAnswer(a)
    ) {
      const exercise = replacementExercise(a.exercise);
      completed.add(exercise);
      if (exercise === 'word-building' && a.creditedEquivalent) creditedConstruction = true;
    }
  }
  return { completed: [...completed], creditedConstruction };
}
