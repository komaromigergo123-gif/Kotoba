import { creditFor } from '../progression/credit';
import {
  eligibleIndependent,
  independent,
  progressionEvidence,
  type Attempt,
  type Config,
  type Example,
  type ExerciseId,
  type Question,
  type Word,
} from '../domain/models';
import { dimension, groupAttempts, effectiveDifficulty, wordMetrics } from '../analytics/metrics';
import type { Evidence } from '../analytics/attemptHistory';
import { chooseAdaptive } from '../practice/policy';
import { skillProgress } from '../progression/skills';
import { noCredits } from '../progression/credit';
import type { Dismissals } from '../progression/dismissals';
import { generateQuestions } from '../practice/engine';
import { registry, seeded } from '../practice/exercises';
import type { GuidedPreferences, PackLearning } from './models';

// Adjustable engineering defaults, not a validated memory model or a schedule.
export const GUIDED_POLICY = { extraPracticeFraction: 0.6, previousFraction: 0.2, retryGap: 3 };
export function orderedMembers(words: Word[], packId: string, sourceOrder: string[] = []) {
  const positions = new Map(sourceOrder.map((id, index) => [id, index]));
  return words
    .filter((w) => !w.archived && w.packIds.includes(packId))
    .sort(
      (a, b) =>
        (positions.get(a.id) ?? Infinity) - (positions.get(b.id) ?? Infinity) ||
        a.createdAt.localeCompare(b.createdAt) ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
}
export function plannedGroups(ordered: Word[], groups: PackLearning['groups'], size: number) {
  const assigned = new Set(groups.flatMap((group) => group.wordIds));
  const remaining = ordered.filter((word) => !assigned.has(word.id));
  return Array.from({ length: Math.ceil(remaining.length / size) }, (_, i) =>
    remaining.slice(i * size, (i + 1) * size),
  );
}
export function encountered(word: Word, attempts: Attempt[], sharedIntroductions: Set<string>) {
  attempts = attempts.filter(progressionEvidence);
  return (
    sharedIntroductions.has(word.id) ||
    word.familiarity === 'familiar' ||
    attempts.some(
      (a) =>
        a.result === 'studied' ||
        a.known ||
        (a.assessment === 'knew' && a.readingAssisted === false && !a.audioAssisted && !a.hint),
    ) ||
    attempts.filter(
      (a) =>
        eligibleIndependent(a) &&
        a.result === 'correct' &&
        !['recognition', 'construction'].includes(dimension(a)),
    ).length >= 2
  );
}
export function introducedIds(learning?: PackLearning) {
  return new Set(learning?.groups.flatMap((g) => Object.keys(g.introduced)) ?? []);
}
export function completedIds(
  learning: PackLearning | undefined,
  attempts: Evidence,
  sessionAttempts = groupAttempts(attempts, 'sessionId'),
) {
  const ids = new Set<string>();
  for (const group of learning?.groups ?? []) {
    if (group.phase !== 'complete') continue;
    const members = new Set(group.wordIds);
    for (const sessionId of group.sessionIds)
      for (const a of sessionAttempts.get(sessionId) ?? [])
        if (members.has(a.vocabularyId) && group.introduced[a.vocabularyId])
          ids.add(a.vocabularyId);
  }
  return ids;
}
export function guidedConfig(
  preferences: GuidedPreferences,
  packId: string,
  ids: string[],
): Config {
  return {
    packIds: [packId],
    wordIds: ids,
    selection: 'random',
    count: Math.max(1, ids.length),
    exercises: ['ja-en-type', 'word-building', 'reading'],
    unlimited: false,
    furigana: false,
    readingDisplay: 'hidden',
    acceptKana: true,
    timer: false,
    objective: preferences.objective,
    retrieval: preferences.retrieval,
    adaptive: false,
    mode: 'practice',
    feedbackMode: 'immediate',
    maxRetries: 1,
    retryGap: GUIDED_POLICY.retryGap,
  };
}
export function planGuidedQuestions(
  current: Word[],
  previous: Word[],
  attempts: Evidence,
  examples: Example[],
  preferences: GuidedPreferences,
  config: Config,
  seed: number,
  recallOnly = false,
  reviewCounts = new Map<string, number>(),
  /** Words with familiarity credit (D39): their credited recognition exercises are complete. */
  credits: ReadonlySet<string> = noCredits,
  /** The word introduced last: practice opens with another word when there is one (v0.17.0). */
  introducedLast?: string,
  dismissals?: Dismissals,
) {
  const history = groupAttempts(attempts);
  const rng = seeded(seed);
  const unfamiliar = current.filter(
    (w) =>
      w.familiarity !== 'familiar' &&
      !(history.get(w.id) ?? []).some(
        (a) =>
          independent(a) ||
          (progressionEvidence(a) &&
            a.assessment === 'knew' &&
            a.readingAssisted === false &&
            !a.audioAssisted &&
            !a.hint),
      ),
  );
  // Final visible exercises already scheduled per word: one initial exercise per word and
  // exercise in a session, with every Mental recall direction counted as Mental recall.
  const scheduled = new Map<string, Set<ExerciseId>>();
  const recognition = ['ja-en-choice', 'en-ja-choice'] as const;
  const recallFor = () =>
    preferences.objective === 'production'
      ? (['word-building'] as const)
      : preferences.objective === 'comprehension'
        ? (['ja-en-type', 'reading'] as const)
        : (['ja-en-type', 'word-building', 'reading'] as const);
  const candidatesFor = (word: Word, recallOnly: boolean, pool: Word[]) => {
    const done = scheduled.get(word.id);
    const mentalOnly = preferences.retrieval === 'mental';
    const candidates: ExerciseId[] =
      recallOnly || mentalOnly ? [...recallFor()] : [...recognition, ...recallFor()];
    // With Mental recall as the only recall form, a used Mental recall leaves no recall exercise.
    if (done && mentalOnly && done.has('mental')) return [];
    const open = candidates.filter((id) => registry[id].eligible(word, pool) && !done?.has(id));
    // v0.16.2: an exercise the word has already completed (an independent initial success,
    // `skillProgress`) earns nothing new, so prefer one it has not. When every candidate is
    // complete the question is deliberate review: avoid the most recently practiced one.
    const evidence = history.get(word.id) ?? [];
    const complete = skillProgress(evidence, creditFor(credits, word.id));
    const fresh = open.filter((id) => !complete.has(id));
    if (fresh.length) return fresh;
    const latest = evidence
      .filter((a) => (!a.phase || a.phase === 'initial') && open.includes(a.exercise))
      .reduce<Attempt | undefined>(
        (last, a) => (!last || a.timestamp > last.timestamp ? a : last),
        undefined,
      );
    const varied = open.filter((id) => id !== latest?.exercise);
    return varied.length ? varied : open;
  };
  const mentalEarned = (id: string) => skillProgress(history.get(id) ?? []).has('mental');
  const mentalEligible = (word: Word, pool: Word[]) => registry.mental.eligible(word, pool);
  const extraPracticeLimit = recallOnly
    ? 0
    : Math.ceil(current.length * GUIDED_POLICY.extraPracticeFraction);
  const count =
    !recallOnly && preferences.includePrevious
      ? Math.min(
          previous.length,
          Math.round(
            ((current.length + extraPracticeLimit) * GUIDED_POLICY.previousFraction) /
              (1 - GUIDED_POLICY.previousFraction),
          ),
        )
      : 0;
  const reviews = count
    ? previous
        .map((w) => {
          const evidence = history.get(w.id) ?? [];
          const successes = new Set(
            evidence.filter(independent).map((a) => `${a.sessionId}:${dimension(a)}`),
          ).size;
          const weight =
            (effectiveDifficulty(w, wordMetrics(evidence, dismissals?.get(w.id))) ? 3 : 1) /
            (1 + successes);
          return {
            w,
            count: reviewCounts.get(w.id) ?? 0,
            priority: -Math.log(Math.max(Number.MIN_VALUE, rng())) / weight,
          };
        })
        .sort((a, b) => a.count - b.count || a.priority - b.priority)
        .slice(0, count)
        .map((x) => x.w)
    : [];
  // Only the chosen review targets need distractor/eligibility work. Keep equivalence
  // checking across the complete introduced pool, with no future vocabulary.
  const pool = [...current, ...reviews];
  const poolIds = new Set(pool.map((w) => w.id));
  const poolAttempts = pool.flatMap((word) => history.get(word.id) ?? []);
  const poolExamples = examples.filter((e) => e.vocabularyIds.some((id) => poolIds.has(id)));
  const questions: Question[] = [];
  const lastExercise = new Map<string, ExerciseId>();
  const add = (words: Word[], recallOnly: boolean) => {
    const preferredExercises: NonNullable<Config['preferredExercises']> = {};
    const targets: Word[] = [];
    for (const word of words) {
      const eligible = candidatesFor(word, recallOnly, pool);
      // A word's first question falls back to meaning recall; later ones need an unused exercise.
      if (!eligible.length && scheduled.has(word.id)) continue;
      const ids = eligible.length ? eligible : (['ja-en-type'] as const);
      const last = lastExercise.get(word.id);
      const chosen = chooseAdaptive(
        word,
        [...ids],
        config,
        history.get(word.id) ?? [],
        rng,
        last ? [last] : [],
      );
      lastExercise.set(word.id, chosen);
      // Mental recall is the current meaning-and-reading form only (AUD-06). With the default
      // Mixed preference it replaces a typed check only while the word's Mental recall
      // requirement is unfinished, so every scheduled question can still earn preparation.
      const mental =
        !recognition.some((id) => id === chosen) &&
        !scheduled.get(word.id)?.has('mental') &&
        (preferences.retrieval === 'mental' ||
          (preferences.retrieval === 'mixed' &&
            !mentalEarned(word.id) &&
            mentalEligible(word, pool) &&
            rng() < 0.5));
      preferredExercises[word.id] = mental ? 'mental' : chosen;
      targets.push(word);
    }
    if (!targets.length) return;
    const opening = questions.length ? undefined : introducedLast;
    const batch: Config = {
      ...config,
      exercises: [
        'ja-en-choice',
        'en-ja-choice',
        'ja-en-type',
        'word-building',
        'reading',
        'mental',
      ],
      count: targets.length,
      preferredExercises,
      preferredRecallDirections: undefined,
    };
    for (const question of generateQuestions(pool, batch, seed + questions.length, opening, {
      attempts: poolAttempts,
      examples: poolExamples,
      answerWords: [...current, ...previous],
      tileWords: [...current, ...previous],
      targetIds: targets.map((w) => w.id),
      credits,
    })) {
      // Check the generated exercise, after any fallback, rather than the planned candidate.
      const word = question.targets[0].id;
      const done = scheduled.get(word) ?? new Set<ExerciseId>();
      if (done.has(question.exercise)) continue;
      done.add(question.exercise);
      scheduled.set(word, done);
      questions.push(question);
    }
  };
  // Give every current word an initial question before returning to unfamiliar words.
  add(current, recallOnly);
  // Additional practice goes to unfamiliar words that still have an unused exercise.
  add(
    unfamiliar
      .filter((word) => candidatesFor(word, false, pool).length)
      .slice(0, extraPracticeLimit),
    false,
  );
  if (reviews.length) {
    const before = questions.length;
    add(reviews, true);
    const reviewQuestions = questions.splice(before);
    // Spread earlier vocabulary between current-group questions.
    reviewQuestions.forEach((q, i) =>
      questions.splice(Math.min(questions.length, 3 + i * 4), 0, q),
    );
  }
  return questions;
}
