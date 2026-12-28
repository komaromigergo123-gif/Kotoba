import {
  english,
  creditedAnswer,
  japanese,
  progressionEvidence,
  type Attempt,
  type Config,
  type Example,
  type ExerciseId,
  type Word,
} from '../domain/models';
import { meaningAnswers, unresolvedSense } from '../domain/meanings';
import { exercises, registry, replacementExercise } from '../practice/exercises';
import { manualChoices, singleBlank } from '../practice/sentenceChoices';
import { wordMetrics } from '../analytics/metrics';
import { FAMILIARITY_CREDIT, type Credit } from './credit';

export const packExercises = exercises.flatMap(({ id }) =>
  id === 'introduction' || id === 'en-ja-type' || id === 'context-meaning' ? [] : [id],
);

export function packExerciseEligibility(pool: Word[]) {
  const written = new Map<string, Word[]>();
  const byMeaning = new Map<string, Word[]>();
  const add = (index: Map<string, Word[]>, key: string, word: Word) => {
    const list = index.get(key);
    if (list) list.push(word);
    else index.set(key, [word]);
  };
  for (const word of pool) {
    add(written, japanese(word.japanese), word);
    for (const meaning of new Set(meaningAnswers(word).map(english))) add(byMeaning, meaning, word);
  }
  return (id: ExerciseId, word: Word, examples: Example[]) => {
    if (!registry[id].eligible(word, pool, examples)) return false;
    // Identical prompts with conflicting expected answers cannot reliably check the target.
    const form = japanese(word.japanese);
    if (id === 'matching' || id === 'ja-en-choice')
      return !written
        .get(form)
        ?.some(
          (other) =>
            other.id !== word.id &&
            !word.meanings.some((meaning) =>
              other.meanings.some((candidate) => english(candidate) === english(meaning)),
            ),
        );
    if (id === 'en-ja-choice' || id === 'en-ja-type' || id === 'word-building')
      return word.meanings.some(
        (meaning) =>
          !byMeaning
            .get(english(meaning))
            ?.some((other) => other.id !== word.id && japanese(other.japanese) !== form),
      );
    return true;
  };
}

/**
 * Exercises the word has completed: independent initial successes, plus the self-reported
 * familiarity credit (D39) when `credited`, which is never an attempt.
 */
export function skillProgress(attempts: Attempt[], credited: Credit = false) {
  return observedSkills(attempts, credited).completed;
}

function observedSkills(attempts: Attempt[], credited: Credit) {
  let creditedConstruction = false;
  const observations = new Set<string>();
  const completed = new Set<ExerciseId>(credited === true ? FAMILIARITY_CREDIT : []);
  if (Array.isArray(credited)) {
    // Derive revocation from the transition in the durable ledger. Recovery doesn't reinstate
    // a grant. Undo and merging offline answers work without a competing metadata write.
    const transition = credited.some((g) => g.recheck.length)
      ? wordMetrics(attempts).lastBecameDifficult
      : undefined;
    for (const grant of credited)
      for (const id of grant.auto)
        if (!transition || transition <= grant.at || !grant.recheck.includes(id)) completed.add(id);
  }
  for (const a of [...attempts].sort((a, b) => a.timestamp.localeCompare(b.timestamp))) {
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
    const key = JSON.stringify([a.sessionId, a.exercise]);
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
  return { completed, creditedConstruction };
}

// These weights balance preparation credit. Selection and difficulty have their own policies.
export const preparationWeights = {
  'ja-en-type': 14,
  reading: 14,
  'word-building': 15,
  'sentence-completion': 16,
  mental: 20,
  'ja-en-choice': 4,
  'en-ja-choice': 5,
  matching: 5,
  'sentence-choice': 7,
} satisfies Record<Exclude<ExerciseId, 'introduction' | 'en-ja-type' | 'context-meaning'>, number>;

export function preparationSkills(
  word: Word,
  attempts: Attempt[],
  examples: Example[],
  eligible: ReturnType<typeof packExerciseEligibility>,
  credited: Credit = false,
) {
  const { completed: complete, creditedConstruction } = observedSkills(attempts, credited);
  /**
   * Automatic sentence choices (v0.17.1, D47) are an opportunity, never a requirement: a success
   * adds its weight, and a word prepared before they existed stays prepared. A sentence with its
   * own wrong choices keeps requiring them, as before.
   */
  const own = examples.filter(
    (example) =>
      example.targetVocabularyId === word.id &&
      !!singleBlank(example) &&
      !unresolvedSense(word, example),
  );
  const required = own.filter(manualChoices);
  const automatic = own.length > required.length;
  const applicable = packExercises.filter((id) =>
    id === 'sentence-choice'
      ? (own.length === required.length && eligible(id, word, examples)) ||
        (required.length > 0 && eligible(id, word, required)) ||
        (automatic && complete.has(id))
      : // Two words in this very pack can share every cue. A qualifying override is an
        // optional success, never a new requirement or a change to exam eligibility.
        (id === 'word-building' && creditedConstruction) || eligible(id, word, examples),
  );
  const remaining = applicable.filter((id) => !complete.has(id));
  const total = applicable.reduce((sum, id) => sum + preparationWeights[id], 0);
  const incomplete = remaining.reduce((sum, id) => sum + preparationWeights[id], 0);
  return {
    applicable: applicable.length,
    remaining,
    /** Exercises that would still add preparation without being required. */
    optional:
      automatic && !complete.has('sentence-choice') && !remaining.includes('sentence-choice')
        ? (['sentence-choice'] as ExerciseId[])
        : [],
    percent: total ? (100 * (total - incomplete)) / total : 100,
  };
}

export function isPackPractice(config: Config) {
  return (
    config.packActivity === 'preparation' ||
    config.packActivity === 'practice' ||
    config.packActivity === 'difficult'
  );
}
