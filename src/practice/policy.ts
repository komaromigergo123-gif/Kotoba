import {
  english,
  type Attempt,
  type Config,
  type Example,
  type ExerciseId,
  type Objective,
  type Question,
  type Skill,
  type Word,
} from '../domain/models';
import { contextualAnswers, meaningsOf } from '../domain/meanings';
import { contextKey } from './contextRotation';
import {
  canCoverRecognition,
  clearsManualMark,
  difficulty,
  dimension,
  wordMetrics,
  effectiveDifficulty,
  initialEvidence,
  manualDifficulty,
  manualRecoveryStreaks,
  DIFFICULTY_WINDOW,
  RULES,
} from '../analytics/metrics';
import { currentExercises, registry, replacementExercise, seeded, type Random } from './exercises';
import { skillProgress } from '../progression/skills';

// Engineering hypotheses, not an optimized or validated memory model.
export const OBJECTIVE_POLICY: Record<Objective, Record<Skill, number>> = {
  comprehension: {
    recognition: 2,
    meaning: 6,
    reading: 4,
    understanding: 4,
    production: 0,
    construction: 0,
    contextual: 2,
    recall: 0,
    context: 0,
  },
  production: {
    recognition: 0.25,
    meaning: 1,
    reading: 3,
    understanding: 0.5,
    production: 8,
    construction: 8,
    contextual: 5,
    recall: 0,
    context: 0,
  },
  balanced: {
    recognition: 1,
    meaning: 5,
    reading: 3,
    understanding: 3,
    production: 5,
    construction: 5,
    contextual: 3,
    recall: 0,
    context: 0,
  },
};
/**
 * The exercises a session may generate. The learner's selection is authoritative (AUD-01, owner
 * Option A): adaptive practice chooses among the selected exercises and only adds the vocabulary
 * introduction it gives a brand-new word, never another exercise in their place. Difficult-word
 * practice that types meanings may also ask one in its sentence, only for a word that missed it
 * there (`missedSentences`, D49).
 */
export function permittedExercises(config: Config): ExerciseId[] {
  config = currentExercises(config);
  const ids = [...config.exercises];
  if (adaptiveIntroduction(config) && !ids.includes('introduction')) ids.push('introduction');
  if (config.isolated && ids.includes('ja-en-type')) ids.push('context-meaning');
  return config.weakSkill
    ? ids.filter((id) =>
        // Mental recall asks for meaning and reading; its skill is recorded as meaning (AUD-06).
        id === 'mental'
          ? config.weakSkill === 'meaning'
          : registry[id].skill === config.weakSkill && id !== 'introduction',
      )
    : ids;
}

/** Adaptive ordinary practice introduces unseen words before practicing them. */
export const adaptiveIntroduction = (config: Config) =>
  !!config.adaptive &&
  !config.preparation &&
  !config.guidedCheck &&
  (!config.mode || config.mode === 'practice');

const recognition: ReadonlySet<ExerciseId> = new Set(['matching', 'ja-en-choice', 'en-ja-choice']);
const usefulObservation = (a: Attempt) =>
  !a.preparationSupport && a.phase !== 'corrective' && a.phase !== 'followup';
const unassistedRating = (a: Attempt) =>
  a.exercise === 'mental' && a.readingAssisted === false && !a.audioAssisted && !a.hint;

function familiarity(
  w: Word,
  history: Attempt[],
  evidence: Attempt[],
  metrics: ReturnType<typeof wordMetrics>,
) {
  const completed = [...skillProgress(history)];
  const recognized = completed.filter((id) => recognition.has(id)).length;
  const recalled = completed.length - recognized;
  const reported =
    w.familiarity === 'familiar' || history.some((a) => a.known)
      ? 0.9
      : w.familiarity === 'partial' ||
          evidence.some((a) => unassistedRating(a) && a.assessment === 'partial')
        ? 0.45
        : 0.05;
  const demonstrated = recalled ? 0.7 + 0.1 * recalled : 0.05 + 0.16 * recognized;
  const recent = evidence.slice(-DIFFICULTY_WINDOW);
  const struggles = recent.filter(difficulty).length;
  return Math.max(
    0,
    Math.min(1, Math.max(reported, demonstrated)) -
      0.15 * Number(effectiveDifficulty(w, metrics)) -
      (0.25 * struggles) / Math.max(1, recent.length),
  );
}

function familiarityWeight(id: ExerciseId, known: number) {
  if (recognition.has(id)) return 10 - 9.4 * known;
  if (id === 'sentence-choice') return 2.7 - 1.8 * known;
  if (id === 'sentence-completion') return 0.25 + 3.2 * known;
  return 0.35 + 2.5 * known;
}

export function chooseAdaptive(
  w: Word,
  ids: ExerciseId[],
  config: Config,
  attempts: Attempt[],
  random?: Random,
  recentExercises: ExerciseId[] = [],
  m = wordMetrics(attempts),
): ExerciseId {
  if (
    !attempts.length &&
    (!w.familiarity || w.familiarity === 'unfamiliar') &&
    ids.includes('introduction')
  )
    return 'introduction';
  const skillOf = (id: ExerciseId) =>
    id === 'mental'
      ? (config.preferredRecallDirections?.[w.id] ?? config.mentalDirection ?? 'meaning')
      : registry[id].skill;
  ids = ids.filter((id) => id !== 'introduction');
  const restricted = ids.filter((id) => skillOf(id) === config.weakSkill);
  if (restricted.length) ids = restricted;
  if (!ids.length) return 'introduction';
  const policy = OBJECTIVE_POLICY[config.objective ?? 'balanced'];
  const ordered = attempts
    .filter(usefulObservation)
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  const evidence = ordered.filter(initialEvidence);
  const known = familiarity(w, ordered, evidence, m);
  const weighted = ids.map((id) => {
    const skill = skillOf(id);
    const sample = evidence.filter((a) => dimension(a) === skill).slice(-RULES.window);
    const profile = m.profiles[skill];
    const self = sample.filter((a) => a.assessment && unassistedRating(a));
    const selfRate = self.length
      ? self.filter((a) => a.assessment === 'knew').length / self.length
      : 0;
    const confidence =
      profile.checked >= 2 ? (profile.accuracy ?? 0) : self.length >= 2 ? selfRate * 0.7 : 0;
    const need = m.weakSkills[skill] ? 2 : 1 - confidence * 0.75;
    const ownSample = sample.filter((a) => a.exercise === id).slice(-DIFFICULTY_WINDOW);
    const retryWeight = 1 + ownSample.filter(difficulty).length / Math.max(1, ownSample.length);
    // Ordinary practice shares objective weight across renderers of the same skill.
    // A group's preparation follows the pack's Learning focus (v0.17.0, 10A) as a preference: every
    // exercise stays reachable, so no focus can block the next group. Exam preparation is mixed.
    const focused =
      config.preparationGroupId && config.objective && config.objective !== 'balanced';
    const objective = config.preparation
      ? retryWeight * (focused ? Math.max(0.1, policy[skill]) : 1)
      : // Difficult-word practice recovers whatever is weak; the learning focus never hides it.
        ((config.weakSkill || config.isolated ? 1 : policy[skill]) * need) /
        ids.filter((candidate) => skillOf(candidate) === skill).length;
    const repeated = recentExercises.filter((previous) => previous === id).length;
    // A matching board already gives several recognition opportunities in one round.
    const variety = (id === 'matching' ? 0.15 : 0.45) ** repeated;
    return { id, weight: objective * familiarityWeight(id, known) * variety };
  });
  // Stable fallback supports pure deterministic callers; sessions supply their seeded RNG.
  const hash = [...w.id].reduce((n, c) => (Math.imul(n, 31) + c.charCodeAt(0)) | 0, 17);
  const rng = random ?? seeded(hash + attempts.length);
  const total = weighted.reduce((n, x) => n + x.weight, 0);
  let draw = rng() * total;
  return weighted.find((item) => (draw -= item.weight) < 0)?.id ?? ids[0];
}
type RecoveryMetrics = Pick<
  ReturnType<typeof wordMetrics>,
  | 'weakSkills'
  | 'recoveryStartedAt'
  | 'recallSuccesses'
  | 'recognitionFailures'
  | 'productionFailures'
  | 'productionSuccesses'
  | 'understandingFailures'
>;
/**
 * The word's meanings whose Japanese was missed in the retired typing exercise or an earlier
 * Mental recall (v0.17.3, D49), the least recovered first. Building the word from the same English
 * is their way out; a meaning that is no longer on the word has none.
 */
export function missedMeanings(word: Word, metrics?: RecoveryMetrics) {
  if (!metrics?.weakSkills.production) return [];
  const missed = new Set(metrics.productionFailures.map((a) => english(a.prompt)));
  const answered = (meaning: string) =>
    metrics.productionSuccesses.filter((a) => english(a.prompt) === english(meaning)).length;
  return word.meanings
    .filter((meaning) => missed.has(english(meaning)))
    .sort((a, b) => answered(a) - answered(b));
}
/**
 * The word's sentences that show a meaning missed in a sentence (D49): linked to the same sense
 * or, when that link is not recorded or gone, accepting the same English. The meaning on its own
 * proves nothing about the sentence, so without one the skill has no way out.
 */
export function missedSentences(word: Word, examples: Example[], metrics?: RecoveryMetrics) {
  if (!metrics?.weakSkills.understanding) return [];
  const senses = new Set(meaningsOf(word).map(({ id }) => id));
  return examples.filter((example) => {
    if (!registry['context-meaning'].eligible(word, [], [example])) return false;
    const answers = new Set(contextualAnswers(word, example).map(english));
    return metrics.understandingFailures.some(
      (failure) =>
        failure.contextKey === contextKey(example) ||
        (!(example.meaningId && failure.contextKey && senses.has(failure.contextKey)) &&
          failure.expected.some((meaning) => answers.has(english(meaning)))),
    );
  });
}
/**
 * Why nothing can clear a skill that only retired exercises tested, or undefined when its
 * recovery question can be asked. Only these reasons can be dismissed (D49).
 */
export function retiredObstacle(
  word: Word,
  skill: Skill,
  examples: Example[],
  metrics?: RecoveryMetrics,
) {
  switch (skill) {
    case 'production':
      return missedMeanings(word, metrics).length
        ? undefined
        : 'The meaning you missed is no longer on this word';
    case 'understanding':
      return missedSentences(word, examples, metrics).length
        ? undefined
        : 'No sentence shows the meaning you missed';
    case 'recall':
    case 'context':
      return 'Only a removed exercise tested this';
    default:
      return undefined;
  }
}
/**
 * The skill a correct answer in this exercise is checked evidence of. A Flashcard rating is the
 * learner's own judgement and an introduction is study: neither ever advances a recovery streak.
 */
const checkedSkill = (id: ExerciseId): Skill | undefined =>
  id === 'mental' || id === 'introduction' ? undefined : registry[id].skill;

/** Whether the exercise tests something that still makes the word difficult and can recover. */
export function practicesDifficulty(word: Word, id: ExerciseId, metrics?: RecoveryMetrics) {
  const skill = checkedSkill(id);
  if (!skill) return false;
  return (
    !!metrics?.weakSkills[skill] ||
    (id === 'word-building' && missedMeanings(word, metrics).length > 0) ||
    canCoverRecognition(id, word, metrics?.recognitionFailures ?? []) ||
    (manualDifficulty(word, metrics) &&
      !!word.difficultyRecovery?.enabled &&
      // Asked only for its own weakness, never to clear a mark.
      id !== 'context-meaning' &&
      clearsManualMark(skill))
  );
}

/**
 * The exercises in which one independent correct answer advances the word's recovery
 * (issue #24): those of its weak skills and, for a recoverable manual mark, those of the one
 * skill closest to clearing it, because the mark follows the longest streak in a single skill.
 * Empty for a mark that stays until the learner removes it and for a skill nothing eligible
 * practices; the caller decides what that means and never fills in another exercise silently.
 */
export function recoveryExercises(word: Word, ids: ExerciseId[], metrics?: RecoveryMetrics) {
  const weak = ids.filter((id) => {
    const skill = checkedSkill(id);
    return (
      !!skill &&
      (!!metrics?.weakSkills[skill] ||
        (id === 'word-building' && missedMeanings(word, metrics).length > 0))
    );
  });
  // A setup without recognition exercises can still recover recognition by harder answers.
  if (metrics?.weakSkills.recognition && !ids.some((id) => checkedSkill(id) === 'recognition'))
    weak.push(
      ...ids.filter(
        (id) =>
          checkedSkill(id) &&
          !weak.includes(id) &&
          canCoverRecognition(id, word, metrics.recognitionFailures),
      ),
    );
  const streaks = manualRecoveryStreaks(word, metrics);
  if (!streaks || weak.some((id) => clearsManualMark(checkedSkill(id)!))) return weak;
  const manual = ids.filter((id) => !weak.includes(id) && practicesDifficulty(word, id, metrics));
  const streak = (id: ExerciseId) => streaks.get(checkedSkill(id)!) ?? 0;
  const best = [...manual].sort((a, b) => streak(b) - streak(a))[0];
  return best ? [...weak, best] : weak;
}
/** A planned question still asks something recoverable: Word building may recover one meaning only. */
export const asksDifficulty = (word: Word, q: Question, metrics: RecoveryMetrics) =>
  q.exercise !== 'word-building' ||
  metrics.weakSkills.construction ||
  !metrics.weakSkills.production ||
  canCoverRecognition(q.exercise, word, metrics.recognitionFailures) ||
  missedMeanings(word, metrics).some((meaning) => english(meaning) === english(q.prompt));
/**
 * Words missed in the last ordinary session that asked them, with the exercise missed last
 * (v0.17.0, owner decision 6A). Pack practice asks them first and prefers another exercise. A
 * later session without a miss clears the word; difficult-word practice and retries never count.
 */
export function missedExercises(groups: ReadonlyMap<string, Attempt[]>) {
  const missed = new Map<string, ExerciseId>();
  for (const [id, attempts] of groups) {
    let latest: Attempt | undefined;
    let last: Attempt | undefined;
    for (const a of attempts) {
      // An earlier session's observations never matter once a later one is known.
      if (latest && a.timestamp < latest.timestamp && a.sessionId !== latest.sessionId) continue;
      if (!initialEvidence(a)) continue;
      if (!latest || a.timestamp >= latest.timestamp) latest = a;
      if (
        difficulty(a) &&
        (!last || last.sessionId !== a.sessionId || a.timestamp >= last.timestamp)
      )
        last = a;
    }
    if (last && last.sessionId === latest?.sessionId)
      missed.set(id, currentExercise(last.exercise));
  }
  return missed;
}
const currentExercise = (id: ExerciseId): ExerciseId =>
  id === 'context-meaning' ? 'ja-en-type' : replacementExercise(id);

export function vocabularyWeight(
  w: Word,
  m: ReturnType<typeof wordMetrics> | undefined,
  config: Config,
) {
  if (config.selection !== 'mixed') return 1;
  if (effectiveDifficulty(w, m) || w.familiarity === 'unfamiliar') return 4;
  if (!m?.count && w.familiarity !== 'familiar')
    return config.mixedNew === 'less' ? 1 : config.mixedNew === 'more' ? 5 : 2;
  if (m?.profiles.meaning.checked === 0 && w.familiarity !== 'familiar') return 2.5;
  if (w.familiarity === 'familiar' || m?.status === 'Strong') return 1;
  return 1.5;
}
