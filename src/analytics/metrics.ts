import {
  independent,
  initialRetrieval,
  progressionEvidence,
  dimensions,
  english,
  type Attempt,
  type ExerciseId,
  type Skill,
} from '../domain/models';
import { eligibleIndependent, manuallyAccepted, ownSessionView } from '../domain/models';
import type { Objective } from '../domain/models';
import type { Word } from '../domain/models';
import { mentalRatingLabels } from '../domain/labels';
import type { Dismissals, WordDismissals } from '../progression/dismissals';
import type { Evidence } from './attemptHistory';
type DifficultyState = Pick<
  ReturnType<typeof wordMetrics>,
  'weak' | 'recoveryStartedAt' | 'recallSuccesses'
>;

export const manualDifficulty = (
  word: Word,
  metrics?: Pick<DifficultyState, 'recoveryStartedAt'>,
) =>
  word.manuallyDifficult === true &&
  !(
    word.difficultyRecovery?.enabled &&
    metrics?.recoveryStartedAt &&
    metrics.recoveryStartedAt > word.difficultyRecovery.markedAt
  );

/**
 * Progress toward clearing a recoverable manual mark: the longest current run of independent
 * successes since the mark in a skill that can clear it. Undefined for a persistent mark or none.
 */
export function manualRecoveryStreak(
  word: Word,
  metrics?: Pick<DifficultyState, 'recoveryStartedAt' | 'recallSuccesses'>,
) {
  const streaks = manualRecoveryStreaks(word, metrics);
  return streaks && Math.min(DIFFICULTY_RECOVERY - 1, Math.max(0, ...streaks.values()));
}

/** The same progress for each skill that can clear the mark. */
export function manualRecoveryStreaks(
  word: Word,
  metrics?: Pick<DifficultyState, 'recoveryStartedAt' | 'recallSuccesses'>,
) {
  const recovery = word.difficultyRecovery;
  if (!manualDifficulty(word, metrics) || !recovery?.enabled) return undefined;
  return new Map(
    (metrics?.recallSuccesses ?? []).map(([skill, times]) => [
      skill,
      times.filter((time) => time > recovery.markedAt).length,
    ]),
  );
}

/** Recognition and word building never clear a manual mark. */
export const clearsManualMark = (skill: Skill) =>
  skill !== 'recognition' && skill !== 'construction';

export const effectiveDifficulty = (word: Word, metrics?: DifficultyState) =>
  manualDifficulty(word, metrics) || metrics?.weak === true;

export const DIFFICULTY_FAILURES = 2;
export const DIFFICULTY_RECOVERY = 3;
export const DIFFICULTY_WINDOW = 5;

/**
 * Whether a correct answer in this harder exercise would cover the word's recognition failures by
 * the rule below, for a setup that leaves every recognition exercise out (issue #24). A word
 * with several meanings can be asked for another one in Word building, so it makes no promise.
 */
export function canCoverRecognition(id: ExerciseId, word: Word, failures: Attempt[]) {
  if (!failures.length || (id !== 'ja-en-type' && id !== 'word-building')) return false;
  if (id === 'word-building' && word.meanings.length > 1) return false;
  const meaning = word.meanings[0];
  return recoversRecognition({ exercise: id, answer: meaning, prompt: meaning }, failures);
}

/**
 * Whether a harder checked answer also shows what every recorded recognition failure tested
 * (v0.17.0, owner decision 12A): typing the meaning covers choosing or matching it, producing the
 * word from the same English covers choosing it, and typing a sentence's blank covers choosing it
 * in the same sentence. The answer must name the same sense: a homograph's meaning, another
 * prompt or another sentence never counts. It only advances the recovery of a word already weak
 * in recognition; every other skill and manual marks keep their own evidence.
 */
function recoversRecognition(
  answer: Pick<Attempt, 'exercise' | 'answer' | 'prompt' | 'contextKey'>,
  failures: Attempt[],
) {
  return failures.every((failure) => {
    switch (answer.exercise) {
      case 'ja-en-type':
        return (
          (['matching', 'ja-en-choice', 'ja-en-type'].includes(failure.exercise) ||
            (failure.exercise === 'mental' &&
              (failure.recallDirection ?? 'meaning') === 'meaning')) &&
          failure.expected.some((meaning) => english(meaning) === english(answer.answer))
        );
      case 'word-building':
      case 'en-ja-type':
        return (
          failure.exercise === 'en-ja-choice' && english(failure.prompt) === english(answer.prompt)
        );
      case 'sentence-completion':
        return (
          failure.exercise === 'sentence-choice' &&
          !!failure.contextKey &&
          failure.contextKey === answer.contextKey
        );
      default:
        return false;
    }
  });
}

/**
 * Marks a Word building answer that difficult-word practice asked as a recovery of Recalling the
 * Japanese (v0.17.3, D49), in `Attempt.variant`, which every client version, backup and
 * synchronization keeps verbatim. Only these answers are read that way: building a word in any
 * other practice, or before v0.17.3, stays evidence of construction alone.
 */
export const RECALL_VARIANT = 'word-building-recall';

/** The answer was asked for the same meaning as a recorded Japanese recall failure. */
const recallsMissedMeaning = (answer: Attempt, failures: Attempt[]) =>
  answer.exercise === 'word-building' &&
  answer.variant === RECALL_VARIANT &&
  failures.some((failure) => english(failure.prompt) === english(answer.prompt));

/**
 * Automatic difficulty per skill. Its evidence is every initial observation, including
 * difficult-word practice (v0.15.3): those answers can mark and recover a skill like any other
 * initial answer, while corrective retries, support and introductions never count.
 *
 * A dismissed reason (D49) is set aside as it stood at that moment; answers after it count anew.
 */
const retiredSkill = (skill: Skill) =>
  ['production', 'understanding', 'recall', 'context'].includes(skill);
function difficultyState(sorted: Attempt[], dismissals?: WordDismissals) {
  type State = {
    recent: boolean[];
    /** The current run of successes, including those of another exercise that covers the skill. */
    successes: Attempt[];
    /** The same run in the skill's own exercises: the only one that can clear a manual mark. */
    own: string[];
    weak: boolean;
    failures: Attempt[];
  };
  const skills = new Map<Skill, State>();
  let lastBecameDifficult: string | undefined;
  let recoveryStartedAt: string | undefined;
  const dismissed = new Map(dismissals);
  const dismiss = (before?: string) => {
    for (const [skill, at] of dismissed) {
      if (before !== undefined && at >= before) continue;
      dismissed.delete(skill);
      const state = skills.get(skill);
      if (state)
        skills.set(skill, { ...state, recent: [], successes: [], weak: false, failures: [] });
    }
  };
  for (const attempt of sorted) {
    if (dismissed.size) dismiss(attempt.timestamp);
    const skill = dimension(attempt);
    const production = skills.get('production');
    const recalls = !!production?.weak && recallsMissedMeaning(attempt, production.failures);
    if (independent(attempt)) {
      observe(skill, false, attempt);
      const recognition = skills.get('recognition');
      if (recognition?.weak && recoversRecognition(attempt, recognition.failures))
        observe('recognition', false, attempt);
      if (recalls) observe('production', false, attempt, true);
    } else if (difficulty(attempt)) {
      observe(skill, true, attempt);
      if (recalls) observe('production', true, attempt);
      if (skill !== 'recognition' && skillDifficulty(attempt, 'recognition'))
        observe('recognition', true, attempt);
    }
  }
  dismiss();
  function observe(skill: Skill, failed: boolean, attempt: Attempt, covered = false) {
    const state = skills.get(skill) ?? {
      recent: [],
      successes: [],
      own: [],
      weak: false,
      failures: [],
    };
    state.recent = [...state.recent.slice(1 - DIFFICULTY_WINDOW), failed];
    if (failed) {
      state.successes = [];
      state.own = [];
      state.failures = [...state.failures.slice(1 - DIFFICULTY_WINDOW), attempt];
    } else {
      state.successes.push(attempt);
      if (!covered) state.own.push(attempt.timestamp);
    }
    if (state.own.length >= DIFFICULTY_RECOVERY) {
      const start = state.own.shift()!;
      if (clearsManualMark(skill) && (!recoveryStartedAt || start > recoveryStartedAt))
        recoveryStartedAt = start;
    }
    if (state.successes.length >= DIFFICULTY_RECOVERY) {
      state.weak = false;
      state.recent = [];
      state.failures = [];
      state.successes.shift();
    } else if (!state.weak && state.recent.filter(Boolean).length >= DIFFICULTY_FAILURES) {
      if (
        !retiredSkill(skill) &&
        ![...skills].some(([key, state]) => !retiredSkill(key) && state.weak)
      )
        lastBecameDifficult = attempt.timestamp;
      state.weak = true;
    }
    skills.set(skill, state);
  }
  const weakSkills = Object.fromEntries(
    // Retired evidence remains in profiles and accuracy, never an active recovery obligation.
    evidenceSkills.map((skill) => [
      skill,
      !retiredSkill(skill) && (skills.get(skill)?.weak ?? false),
    ]),
  ) as Record<Skill, boolean>;
  // Consecutive independent successes toward recovery (0 to DIFFICULTY_RECOVERY - 1) per weak skill.
  const recoveryStreaks = Object.fromEntries(
    evidenceSkills
      .filter((skill) => weakSkills[skill])
      .map((skill) => [skill, skills.get(skill)!.successes.length]),
  ) as Partial<Record<Skill, number>>;
  // Current streaks of the skills whose recovery can clear a recoverable manual mark.
  const recallSuccesses = [...skills]
    .filter(([skill]) => clearsManualMark(skill))
    .map(([skill, state]): [Skill, string[]] => [skill, state.own]);
  return {
    weak: Object.values(weakSkills).some(Boolean),
    recoveryStartedAt,
    lastBecameDifficult,
    weakSkills,
    recoveryStreaks,
    recallSuccesses,
    recognitionFailures: weakSkills.recognition ? skills.get('recognition')!.failures : [],
    // What the exercises that no longer run in ordinary practice missed (D49).
    productionFailures: weakSkills.production ? skills.get('production')!.failures : [],
    productionSuccesses: weakSkills.production ? skills.get('production')!.successes : [],
    understandingFailures: weakSkills.understanding ? skills.get('understanding')!.failures : [],
  };
}
const evidenceSkills = [...dimensions, 'recall', 'context'] as const;
export const RULES = {
  window: 20,
  minFamiliar: 5,
  minStrong: 6,
  minRecall: 4,
  minRecallSessions: 3,
  strongAccuracy: 0.85,
  strugglingAccuracy: 0.5,
};
export type Status = 'Unpracticed' | 'Learning' | 'Struggling' | 'Familiar' | 'Strong';
export function dimension(a: Attempt): Skill {
  if (a.exercise === 'word-building') return 'construction';
  if (a.exercise === 'mental') return a.recallDirection ?? 'meaning';
  if (a.skill === 'recall')
    return a.exercise === 'ja-en-type'
      ? 'meaning'
      : a.exercise === 'en-ja-type'
        ? 'production'
        : 'recall';
  if (a.skill === 'context')
    return a.exercise === 'context-meaning'
      ? 'understanding'
      : a.exercise === 'sentence-completion'
        ? 'contextual'
        : 'context';
  return a.skill;
}
const isList = (attempts: Evidence): attempts is readonly Attempt[] => Array.isArray(attempts);
/** Attempts by word, session or exercise; the indexed history answers without a scan. */
export function groupAttempts(
  attempts: Evidence,
  key: 'vocabularyId' | 'sessionId' = 'vocabularyId',
): Map<string, Attempt[]> {
  if (!isList(attempts))
    return key === 'sessionId' ? attempts.attemptsBySession : attempts.attemptsByWord;
  const groups = new Map<string, Attempt[]>();
  for (const a of attempts) {
    const group = groups.get(a[key]);
    if (group) group.push(a);
    else groups.set(a[key], [a]);
  }
  return groups;
}
export function metricsByWord(attempts: Evidence, dismissals?: Dismissals) {
  if (!isList(attempts))
    return attempts.withMetrics(
      new Map(
        [...(dismissals ?? [])].flatMap(([id, skills]) => {
          const own = attempts.attemptsByWord.get(id);
          return own ? [[id, wordMetrics(own, skills)] as const] : [];
        }),
      ),
    ).metrics;
  return new Map(
    [...groupAttempts(attempts)].map(([id, group]) => [
      id,
      wordMetrics(group, dismissals?.get(id)),
    ]),
  );
}
export function rate(attempts: Attempt[]) {
  const checked = objectiveEvidence(attempts);
  return checked.length ? checked.filter(independent).length / checked.length : null;
}
/** Practice attempts per word, without matching filler. */
export function practicedGroups(
  attempts: Evidence = [],
): Pick<Map<string, Attempt[]>, 'get' | 'has'> {
  if (isList(attempts)) return groupAttempts(attempts.filter((a) => !a.preparationSupport));
  const { attemptsByWord, metrics } = attempts;
  const has = (id: string) => (metrics.get(id)?.count ?? 0) > 0;
  return {
    has,
    get: (id) =>
      has(id) ? attemptsByWord.get(id)?.filter((a) => !a.preparationSupport) : undefined,
  };
}
/** Whole-percent accuracy, rounded down so it never shows a threshold that was not reached. */
export function percent(n: number | null) {
  return n === null ? 'Not assessed' : `${Math.floor(n * 100 + 1e-7)}%`;
}
/** How many of the latest checked answers Recent accuracy describes. */
export const RECENT_ANSWERS = 30;
/**
 * Accuracy over the latest checked initial answers (v0.17.0, owner decision 15A), shown beside
 * Preparation progress: preparation is earned coverage and never falls, this follows the latest
 * results. Difficult-word practice and self-ratings are left out, like every accuracy.
 */
export function recentAccuracy(
  evidence: Evidence,
  /** Only these words' answers. */
  words?: readonly string[],
  limit = RECENT_ANSWERS,
) {
  let attempts: readonly Attempt[];
  if (isList(evidence)) {
    const own = words && new Set(words);
    attempts = own ? evidence.filter((a) => own.has(a.vocabularyId)) : evidence;
  } else {
    // Only words that hold one of the latest checked answers are decoded.
    const own = [...(words ?? evidence.marks.keys())];
    const times: number[] = [];
    for (const id of own)
      for (const mark of evidence.marks.get(id) ?? []) if (mark.checked) times.push(mark.at);
    const from = Float64Array.from(times).sort().at(-limit) ?? -Infinity;
    attempts = own.flatMap((id) =>
      evidence.marks.get(id)?.some((mark) => mark.checked && mark.at >= from)
        ? evidence.attemptsByWord.get(id)!
        : [],
    );
  }
  const checked = objectiveEvidence(attempts)
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp) || a.id.localeCompare(b.id))
    .slice(-limit);
  return { count: checked.length, accuracy: rate(checked) };
}
export const objectiveEvidence = (attempts: readonly Attempt[]) =>
  attempts.filter(eligibleIndependent);
export const assessmentLabels = mentalRatingLabels;
export function outcomeLabel(a: Attempt) {
  return a.assessment
    ? assessmentLabels[a.assessment]
    : a.phase === 'introduction' || a.exercise === 'introduction'
      ? 'Word studied'
      : a.equivalent && !a.creditedEquivalent
        ? 'Valid equivalent'
        : manuallyAccepted(a)
          ? 'Accepted manually'
          : a.result;
}
export const assisted = (a: Attempt) =>
  !a.assessment &&
  a.phase !== 'introduction' &&
  a.exercise !== 'introduction' &&
  !!(a.hint || a.readingAssisted || a.audioAssisted);
export function difficulty(a: Attempt) {
  if (a.preparationSupport) return false;
  if (a.assessment)
    return a.assessment !== 'knew' || !!(a.readingAssisted || a.audioAssisted || a.hint);
  if (
    a.phase === 'introduction' ||
    a.exercise === 'introduction' ||
    a.equivalent ||
    a.result === 'manual'
  )
    return false;
  return (
    a.result === 'incorrect' || a.result === 'skipped' || a.result === 'revealed' || assisted(a)
  );
}
/** Only observations used by a learning calculation can occupy its recent window. */
export const initialEvidence = (a: Attempt) =>
  initialRetrieval(a) && (eligibleIndependent(a) || !!a.assessment || difficulty(a));
// A successful meaning retrieved only after seeing kana signals written recognition
// difficulty; it is not an incorrect meaning response.
function skillDifficulty(a: Attempt, skill: Skill) {
  if (!difficulty(a)) return false;
  if (skill === 'recognition' && (a.readingAssisted || a.audioAssisted)) return true;
  return (
    dimension(a) === skill &&
    !((a.readingAssisted || a.audioAssisted) && (a.result === 'correct' || a.assessment === 'knew'))
  );
}
export function selfAssessment(attempts: Attempt[]) {
  const assessed = attempts.filter((a) => a.assessment);
  const known = assessed.filter((a) => a.assessment === 'knew').length;
  const partial = assessed.filter((a) => a.assessment === 'partial').length;
  const unknown = assessed.length - known - partial;
  return {
    total: assessed.length,
    known,
    partial,
    unknown,
    fullRate: assessed.length ? known / assessed.length : null,
    partialRate: assessed.length ? partial / assessed.length : null,
    unknownRate: assessed.length ? unknown / assessed.length : null,
  };
}
function selfAssessmentEvidence(attempts: Attempt[]) {
  const assessed = attempts.filter((a) => a.assessment);
  return {
    unassisted: selfAssessment(
      assessed.filter((a) => a.readingAssisted === false && !a.audioAssisted && !a.hint),
    ),
    readingAssisted: selfAssessment(assessed.filter((a) => a.readingAssisted)),
    otherAssisted: selfAssessment(
      assessed.filter((a) => !a.readingAssisted && (a.hint || a.audioAssisted)),
    ),
    unknownAssistance: selfAssessment(
      assessed.filter((a) => a.readingAssisted === undefined && !a.audioAssisted && !a.hint),
    ),
  };
}
export type Knowledge =
  'Not assessed' | 'Needs practice' | 'Developing' | 'Familiar' | 'Strong evidence';
export function knowledgeProfile(sample: Attempt[], skill?: Skill) {
  const checked = objectiveEvidence(sample);
  const correct = checked.filter(independent);
  const observations = new Set(correct.map((a) => `${a.sessionId}:${dimension(a)}`)).size;
  const sessions = new Set(correct.map((a) => a.sessionId)).size;
  const isDifficulty = (a: Attempt) => (skill ? skillDifficulty(a, skill) : difficulty(a));
  const difficulties = sample.filter(isDifficulty).length;
  const denominator = sample.filter((a) => eligibleIndependent(a) || isDifficulty(a)).length;
  const trouble = denominator ? difficulties / denominator : 0;
  const accuracy = rate(checked);
  let label: Knowledge = 'Not assessed';
  if (difficulties >= 2 && trouble > 0.25) label = 'Needs practice';
  else if (
    checked.length >= 4 &&
    observations >= 4 &&
    sessions >= 3 &&
    (accuracy ?? 0) >= 0.85 &&
    trouble <= 0.15
  )
    label = 'Strong evidence';
  else if (checked.length >= 3 && (accuracy ?? 0) >= 0.75 && trouble <= 0.25) label = 'Familiar';
  else if (checked.length || sample.some(isDifficulty)) label = 'Developing';
  return {
    label,
    checked: checked.length,
    correct: correct.length,
    accuracy,
    sessions,
    observations,
    difficulties,
    self: selfAssessmentEvidence(sample),
  };
}
export const objectiveSkills: Record<Objective, Skill[]> = {
  comprehension: ['recognition', 'meaning', 'reading', 'understanding'],
  production: ['production', 'reading', 'contextual'],
  balanced: [...dimensions],
};
export function objectiveKnowledge(sample: Attempt[], objective: Objective) {
  const relevant = sample.filter((a) => objectiveSkills[objective].includes(dimension(a)));
  const profile = knowledgeProfile(relevant);
  const checked = relevant.filter(independent);
  const recall = checked.filter((a) =>
    ['meaning', 'production', 'contextual'].includes(dimension(a)),
  );
  const required =
    objective === 'balanced'
      ? ['meaning', 'production']
      : objective === 'production'
        ? ['production']
        : ['meaning'];
  if (
    profile.label === 'Strong evidence' &&
    (profile.observations < RULES.minStrong ||
      recall.length < RULES.minRecall ||
      new Set(recall.map((a) => a.sessionId)).size < RULES.minRecallSessions ||
      !required.every(
        (skill) =>
          new Set(checked.filter((a) => dimension(a) === skill).map((a) => a.sessionId)).size >=
          RULES.minRecallSessions,
      ))
  )
    profile.label = 'Familiar';
  return profile;
}
function checkedRate(attempts: Attempt[]) {
  return attempts.length
    ? attempts.filter((a) => a.result === 'correct').length / attempts.length
    : null;
}
export function wordMetrics(attempts: Attempt[], dismissals?: WordDismissals) {
  const practiced = attempts
    .filter((a) => !a.preparationSupport)
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  // Isolated difficult-word practice is never learning evidence (D10); it is difficulty
  // evidence only (v0.15.3), read as an ordinary initial observation of its own session.
  const sorted = practiced.filter(progressionEvidence);
  const difficultyEvidence = practiced.map(ownSessionView).filter(initialEvidence);
  const initial = sorted.filter(initialEvidence);
  const bySkill = Object.fromEntries(
    evidenceSkills.map((skill) => [skill, [] as Attempt[]]),
  ) as Record<Skill, Attempt[]>;
  const ratings: Partial<Record<Skill, Attempt[]>> = {};
  for (const a of initial) {
    const skill = dimension(a);
    if (a.assessment) (ratings[skill] ??= []).push(a);
    else bySkill[skill].push(a);
  }
  for (const skill of evidenceSkills) bySkill[skill] = bySkill[skill].slice(-RULES.window);
  const evidence = Object.values(bySkill).flat();
  const accuracy = rate(evidence);
  const selfRecent = evidenceSkills.flatMap((skill) => ratings[skill]?.slice(-RULES.window) ?? []);
  const self = selfAssessment(selfRecent);
  // Skips, reveals and assistance still prevent avoidance from promoting a word.
  const learning = [...evidence, ...selfRecent];
  const difficulties = learning.filter(difficulty).length;
  const difficultyRate = learning.length ? difficulties / learning.length : 0;
  const objectiveDifficultySample = learning.filter((a) => eligibleIndependent(a) || difficulty(a));
  const strongDifficultyRate = objectiveDifficultySample.length
    ? difficulties / objectiveDifficultySample.length
    : 0;
  const recall = [...bySkill.meaning, ...bySkill.production, ...bySkill.contextual];
  const successes = recall.filter(independent);
  const recallSessions = new Set(successes.map((a) => a.sessionId)).size;
  const independentObservations = new Set(
    evidence.filter(independent).map((a) => `${a.sessionId}:${dimension(a)}`),
  ).size;
  const errors = difficulties;
  // Most consumers need only evidence, accuracy and difficulty. Keep the more expensive
  // knowledge summaries local to this immutable history snapshot and compute on demand.
  const buildProfiles = () =>
    Object.fromEntries(
      evidenceSkills.map((skill) => [
        skill,
        knowledgeProfile(
          learning.filter(
            (a) =>
              dimension(a) === skill ||
              (skill === 'recognition' && (a.readingAssisted || a.audioAssisted)),
          ),
          skill as Skill,
        ),
      ]),
    ) as Record<Skill, ReturnType<typeof knowledgeProfile>>;
  const buildObjectives = () =>
    Object.fromEntries(
      (['comprehension', 'production', 'balanced'] as const).map((objective) => [
        objective,
        objectiveKnowledge(learning, objective),
      ]),
    ) as Record<Objective, ReturnType<typeof objectiveKnowledge>>;
  let profiles: ReturnType<typeof buildProfiles> | undefined;
  let objectives: ReturnType<typeof buildObjectives> | undefined;
  let status: Status = 'Learning';
  if (!sorted.length) status = 'Unpracticed';
  else if (errors >= 2 && difficultyRate > 1 - RULES.strugglingAccuracy) status = 'Struggling';
  else if (
    independentObservations >= RULES.minStrong &&
    successes.length >= RULES.minRecall &&
    recallSessions >= RULES.minRecallSessions &&
    (rate(recall) ?? 0) >= RULES.strongAccuracy &&
    (accuracy ?? 0) >= RULES.strongAccuracy &&
    strongDifficultyRate <= 1 - RULES.strongAccuracy &&
    Object.values(bySkill).filter((a) => a.some(independent)).length >= 2
  )
    status = 'Strong';
  else if (
    objectiveEvidence(evidence).length >= RULES.minFamiliar &&
    (accuracy ?? 0) >= 0.75 &&
    difficultyRate <= 0.25
  )
    status = 'Familiar';
  return {
    status,
    accuracy,
    count: practiced.length,
    bySkill,
    errors,
    ...difficultyState(difficultyEvidence, dismissals),
    difficultyRate,
    self,
    recallSessions,
    independentObservations,
    /** Whether recalling the meaning was ever checked, which decides how often a word is asked. */
    meaningChecked: objectiveEvidence(bySkill.meaning).length > 0,
    get profiles() {
      return (profiles ??= buildProfiles());
    },
    get objectives() {
      return (objectives ??= buildObjectives());
    },
    last: practiced.at(-1)?.timestamp,
  };
}
export function summarize(attempts: Attempt[]) {
  attempts = attempts.filter((a) => !a.preparationSupport);
  const objective = objectiveEvidence(attempts);
  const recall = objective.filter((a) => !['recognition', 'construction'].includes(dimension(a)));
  const construction = objective.filter((a) => dimension(a) === 'construction');
  const corrective = attempts.filter(
    (a) =>
      a.phase === 'corrective' &&
      !a.assessment &&
      !a.equivalent &&
      !a.hint &&
      !a.reveal &&
      !a.readingAssisted &&
      !a.audioAssisted &&
      (a.result === 'correct' || a.result === 'incorrect'),
  );
  const assistance = attempts.filter(assisted);
  const assistedChecked = assistance.filter(
    (a) => a.result === 'correct' || a.result === 'incorrect',
  );
  return {
    total: attempts.length,
    correct: attempts.filter(independent).length,
    incorrect: attempts.filter((a) => a.result === 'incorrect').length,
    skipped: attempts.filter((a) => a.result === 'skipped').length,
    assisted: assistance.length,
    assistedChecked: assistedChecked.length,
    assistedRate: checkedRate(assistedChecked),
    revealed: attempts.filter(
      (a) =>
        !a.assessment &&
        a.phase !== 'introduction' &&
        a.exercise !== 'introduction' &&
        (a.result === 'revealed' || a.reveal),
    ).length,
    introductions: attempts.filter(
      (a) => a.phase === 'introduction' || a.exercise === 'introduction',
    ).length,
    equivalents: attempts.filter((a) => a.equivalent).length,
    objectiveTotal: objective.length,
    recallAccuracy: rate(recall),
    recallTotal: recall.length,
    constructionAccuracy: rate(construction),
    constructionTotal: construction.length,
    recognitionAccuracy: rate(objective.filter((a) => dimension(a) === 'recognition')),
    recognitionTotal: objective.filter((a) => dimension(a) === 'recognition').length,
    correctiveTotal: corrective.length,
    correctiveRate: checkedRate(corrective),
    self: selfAssessment(attempts),
    missed: new Set(attempts.filter(difficulty).map((a) => a.vocabularyId)).size,
    selfAssessed: attempts.filter((a) => a.assessment).length,
    overrides: attempts.filter((a) => a.result === 'manual' || manuallyAccepted(a)).length,
    corrective: attempts.filter((a) => a.phase === 'corrective').length,
    initial: attempts.filter((a) => !a.phase || a.phase === 'initial').length,
    accuracy: rate(attempts),
  };
}
