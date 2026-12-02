import { currentGroup } from './lifecycle';
import {
  eligibleIndependent,
  independent,
  type Attempt,
  type Config,
  type Example,
  type Question,
  type Word,
} from '../domain/models';
import { dimension, groupAttempts, effectiveDifficulty, wordMetrics } from '../analytics/metrics';
import { chooseAdaptive } from '../practice/policy';
import { generateQuestions } from '../practice/engine';
import { registry, seeded } from '../practice/exercises';
import type { GuidedPreferences, LearningGroup, PackLearning } from './models';

// Adjustable engineering defaults, not a validated memory model or a schedule.
export const GUIDED_POLICY = { scaffoldFraction: 0.6, previousFraction: 0.2, retryGap: 3 };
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
export function encountered(word: Word, attempts: Attempt[], sharedIntroductions: Set<string>) {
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
  attempts: Attempt[],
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
export function learningAction(
  learning: PackLearning | undefined,
  members: Word[],
  attempts: Attempt[] = [],
  sessionAttempts?: Map<string, Attempt[]>,
) {
  const group = currentGroup(learning);
  if (group && group.phase !== 'complete') return 'Resume learning';
  const completed = completedIds(learning, attempts, sessionAttempts);
  const remaining = members.filter((w) => !completed.has(w.id));
  if (!remaining.length && members.length) return 'Practice this pack';
  if (!group) return 'Start learning';
  return learning?.completedCollection ? 'Learn new words' : 'Continue learning';
}
export function guidedConfig(
  preferences: GuidedPreferences,
  packId: string,
  ids: string[],
  check = false,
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
    mode: check ? 'exam' : 'practice',
    feedbackMode: 'immediate',
    maxRetries: check ? 0 : 1,
    retryGap: GUIDED_POLICY.retryGap,
    guidedCheck: check,
  };
}
export function planGuidedQuestions(
  current: Word[],
  previous: Word[],
  attempts: Attempt[],
  examples: Example[],
  preferences: GuidedPreferences,
  config: Config,
  seed: number,
  check = false,
  reviewCounts = new Map<string, number>(),
) {
  const history = groupAttempts(attempts);
  const rng = seeded(seed);
  const unfamiliar = current.filter(
    (w) =>
      w.familiarity !== 'familiar' &&
      !(history.get(w.id) ?? []).some(
        (a) =>
          independent(a) ||
          (a.assessment === 'knew' && a.readingAssisted === false && !a.audioAssisted && !a.hint),
      ),
  );
  const scaffold = check
    ? []
    : unfamiliar.slice(0, Math.ceil(current.length * GUIDED_POLICY.scaffoldFraction));
  const count =
    !check && preferences.includePrevious
      ? Math.min(
          previous.length,
          Math.round(
            ((current.length + scaffold.length) * GUIDED_POLICY.previousFraction) /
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
          const weight = (effectiveDifficulty(w, wordMetrics(evidence)) ? 3 : 1) / (1 + successes);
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
  const poolAttempts = attempts.filter((a) => poolIds.has(a.vocabularyId));
  const poolExamples = examples.filter((e) => e.vocabularyIds.some((id) => poolIds.has(id)));
  const questions: Question[] = [];
  const add = (targets: Word[], scaffold = false) => {
    if (!targets.length) return;
    const preferredExercises: NonNullable<Config['preferredExercises']> = {};
    const preferredRecallDirections: NonNullable<Config['preferredRecallDirections']> = {};
    for (const word of targets) {
      const recall =
        preferences.objective === 'production'
          ? (['word-building'] as const)
          : preferences.objective === 'comprehension'
            ? (['ja-en-type', 'reading'] as const)
            : (['ja-en-type', 'word-building', 'reading'] as const);
      const eligible = recall.filter((id) => registry[id].eligible(word, pool));
      const ids = eligible.length ? eligible : (['ja-en-type'] as const);
      const chosen =
        scaffold && registry['ja-en-choice'].eligible(word, pool)
          ? 'ja-en-choice'
          : chooseAdaptive(word, [...ids], config, history.get(word.id) ?? [], rng);
      const mental =
        chosen !== 'ja-en-choice' &&
        (preferences.retrieval === 'mental' || (preferences.retrieval === 'mixed' && rng() < 0.5));
      preferredExercises[word.id] = mental ? 'mental' : chosen;
      preferredRecallDirections[word.id] =
        chosen === 'word-building' ? 'production' : chosen === 'reading' ? 'reading' : 'meaning';
    }
    const batch: Config = {
      ...config,
      exercises: ['ja-en-choice', 'ja-en-type', 'word-building', 'reading', 'mental'],
      count: targets.length,
      preferredExercises,
      preferredRecallDirections,
    };
    questions.push(
      ...generateQuestions(pool, batch, seed + questions.length, undefined, {
        attempts: poolAttempts,
        examples: poolExamples,
        answerWords: [...current, ...previous],
        tileWords: [...current, ...previous],
        targetIds: targets.map((w) => w.id),
      }),
    );
  };
  const scaffoldIds = new Set(scaffold.map((w) => w.id));
  add(scaffold, preferences.retrieval !== 'mental');
  // Complete coverage before cycling, then give scaffolded words independent retrieval.
  add(current.filter((w) => !scaffoldIds.has(w.id)));
  add(scaffold);
  if (reviews.length) {
    const before = questions.length;
    add(reviews);
    const reviewQuestions = questions.splice(before);
    // Spread earlier vocabulary between current-group questions.
    reviewQuestions.forEach((q, i) =>
      questions.splice(Math.min(questions.length, 3 + i * 4), 0, q),
    );
  }
  return questions;
}
export function groupEvidence(group: LearningGroup, attempts: Attempt[]) {
  const sessionIds = new Set(group.sessionIds);
  const ids = new Set(group.wordIds);
  const evidence = attempts.filter((a) => sessionIds.has(a.sessionId) && ids.has(a.vocabularyId));
  const practiced = new Set(evidence.map((a) => a.vocabularyId));
  return { evidence, practiced };
}
