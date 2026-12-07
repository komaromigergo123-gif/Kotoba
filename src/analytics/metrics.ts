import { independent, dimensions, type Attempt, type Skill } from '../domain/models';
import { eligibleIndependent, manuallyAccepted } from '../domain/models';
import type { Objective } from '../domain/models';
import type { Word } from '../domain/models';
type DifficultyState = Pick<ReturnType<typeof wordMetrics>, 'weak' | 'recoveryStartedAt'>;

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

export const effectiveDifficulty = (word: Word, metrics?: DifficultyState) =>
  manualDifficulty(word, metrics) || metrics?.weak === true;

export const DIFFICULTY_FAILURES = 2;
export const DIFFICULTY_RECOVERY = 3;
export const DIFFICULTY_WINDOW = 5;

function difficultyState(sorted: Attempt[]) {
  const skills = new Map<Skill, { recent: boolean[]; successes: string[]; weak: boolean }>();
  let recoveryStartedAt: string | undefined;
  for (const attempt of sorted) {
    if (
      attempt.preparationSupport ||
      attempt.phase === 'corrective' ||
      attempt.phase === 'followup'
    )
      continue;
    const failed = difficulty(attempt);
    const success = independent(attempt);
    if (!failed && !success) continue;
    const skill = dimension(attempt);
    const state = skills.get(skill) ?? { recent: [], successes: [], weak: false };
    state.recent = [...state.recent.slice(1 - DIFFICULTY_WINDOW), failed];
    if (failed) state.successes = [];
    else state.successes.push(attempt.timestamp);
    if (state.successes.length >= DIFFICULTY_RECOVERY) {
      state.weak = false;
      state.recent = [];
      const start = state.successes.shift()!;
      if (
        skill !== 'recognition' &&
        skill !== 'construction' &&
        (!recoveryStartedAt || start > recoveryStartedAt)
      )
        recoveryStartedAt = start;
    } else if (state.recent.filter(Boolean).length >= DIFFICULTY_FAILURES) state.weak = true;
    skills.set(skill, state);
  }
  return { weak: [...skills.values()].some((state) => state.weak), recoveryStartedAt };
}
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
export function groupAttempts(
  attempts: Attempt[],
  key: 'vocabularyId' | 'sessionId' | 'exercise' = 'vocabularyId',
) {
  const groups = new Map<string, Attempt[]>();
  for (const a of attempts) {
    const group = groups.get(a[key]);
    if (group) group.push(a);
    else groups.set(a[key], [a]);
  }
  return groups;
}
export function metricsByWord(attempts: Attempt[]) {
  return new Map([...groupAttempts(attempts)].map(([id, group]) => [id, wordMetrics(group)]));
}
export function rate(attempts: Attempt[]) {
  const checked = objectiveEvidence(attempts);
  return checked.length ? checked.filter(independent).length / checked.length : null;
}
/** Whole-percent accuracy, rounded down so it never shows a threshold that was not reached. */
export function percent(n: number | null) {
  return n === null ? 'Not assessed' : `${Math.floor(n * 100 + 1e-7)}%`;
}
export const objectiveEvidence = (attempts: Attempt[]) => attempts.filter(eligibleIndependent);
export const assessmentLabels = {
  knew: 'Knew it',
  partial: 'Partially knew it',
  'did-not-know': 'Did not know it',
};
export function outcomeLabel(a: Attempt) {
  return a.assessment
    ? assessmentLabels[a.assessment]
    : a.phase === 'introduction' || a.exercise === 'introduction'
      ? 'Word studied'
      : a.equivalent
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
// A successful meaning retrieved only after seeing kana signals written recognition
// difficulty; it is not an incorrect meaning response.
export function skillDifficulty(a: Attempt, skill: Skill) {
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
export function selfAssessmentEvidence(attempts: Attempt[]) {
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
export function wordMetrics(attempts: Attempt[]) {
  const sorted = attempts
    .filter((a) => !a.preparationSupport)
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  const bySkill = Object.fromEntries(
    [...dimensions, 'recall', 'context'].map((skill) => [skill, [] as Attempt[]]),
  ) as Record<Skill, Attempt[]>;
  for (const a of sorted)
    if (!a.assessment && a.phase !== 'introduction' && a.exercise !== 'introduction')
      bySkill[dimension(a)].push(a);
  for (const skill of Object.keys(bySkill) as Skill[])
    bySkill[skill] = bySkill[skill].slice(-RULES.window);
  const recent = Object.values(bySkill).flat();
  const evidence = recent.filter((a) => a.phase !== 'introduction');
  const accuracy = rate(evidence);
  const selfRecent = dimensions.flatMap((skill) =>
    sorted.filter((a) => a.assessment && dimension(a) === skill).slice(-RULES.window),
  );
  const self = selfAssessment(selfRecent);
  // Skips, reveals and assistance still prevent avoidance from promoting a word.
  const learning = [...evidence, ...selfRecent];
  const difficulties = learning.filter(difficulty).length;
  const learningSample = learning.filter(
    (a) => eligibleIndependent(a) || a.assessment || difficulty(a),
  );
  const difficultyRate = learningSample.length ? difficulties / learningSample.length : 0;
  const objectiveDifficultySample = learning.filter((a) => eligibleIndependent(a) || difficulty(a));
  const strongDifficultyRate = objectiveDifficultySample.length
    ? difficulties / objectiveDifficultySample.length
    : 0;
  const weakSkills = Object.fromEntries(
    Object.keys(bySkill).map((skill) => {
      const sample = learning.filter(
        (a) =>
          (dimension(a) === skill ||
            (skill === 'recognition' && (a.readingAssisted || a.audioAssisted))) &&
          (eligibleIndependent(a) || a.assessment || difficulty(a)),
      );
      const errors = sample.filter((a) => skillDifficulty(a, skill as Skill)).length;
      return [skill, errors >= 2 && errors / sample.length > 0.25];
    }),
  ) as Record<Skill, boolean>;
  const recall = [...bySkill.meaning, ...bySkill.production, ...bySkill.contextual];
  const successes = recall.filter(independent);
  const recallSessions = new Set(successes.map((a) => a.sessionId)).size;
  const independentObservations = new Set(
    evidence.filter(independent).map((a) => `${a.sessionId}:${dimension(a)}`),
  ).size;
  const errors = difficulties;
  const profiles = Object.fromEntries(
    [...dimensions, 'recall', 'context'].map((skill) => [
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
  const objectives = Object.fromEntries(
    (['comprehension', 'production', 'balanced'] as const).map((objective) => [
      objective,
      objectiveKnowledge(learning, objective),
    ]),
  ) as Record<Objective, ReturnType<typeof objectiveKnowledge>>;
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
    count: sorted.length,
    bySkill,
    errors,
    ...difficultyState(sorted),
    weakSkills,
    difficultyRate,
    self,
    recallSessions,
    independentObservations,
    profiles,
    objectives,
    last: sorted.at(-1)?.timestamp,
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
export function confusions(attempts: Attempt[]) {
  const pairs = new Map<string, { vocabularyId: string; distractorId: string; count: number }>();
  for (const a of attempts)
    if (a.result === 'incorrect' && a.distractorId) {
      const key = JSON.stringify([a.vocabularyId, a.distractorId]);
      const pair = pairs.get(key) ?? {
        vocabularyId: a.vocabularyId,
        distractorId: a.distractorId,
        count: 0,
      };
      pair.count++;
      pairs.set(key, pair);
    }
  return [...pairs.values()].filter((p) => p.count >= 2).sort((a, b) => b.count - a.count);
}
