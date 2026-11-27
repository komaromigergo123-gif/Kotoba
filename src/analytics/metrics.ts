import { independent, dimensions, type Attempt, type Skill } from '../domain/models';
import { eligibleIndependent } from '../domain/models';
export const RULES = {
  window: 20,
  minFamiliar: 5,
  minStrong: 12,
  minRecall: 6,
  minRecallSessions: 3,
  strongAccuracy: 0.85,
  strugglingAccuracy: 0.5,
};
export type Status = 'Unpracticed' | 'Learning' | 'Struggling' | 'Familiar' | 'Strong';
export function dimension(a: Attempt): Skill {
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
  key: 'vocabularyId' | 'sessionId' = 'vocabularyId',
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
export function percent(n: number | null) {
  return n === null ? 'Not assessed' : `${Math.round(n * 100)}%`;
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
        : a.result;
}
export const assisted = (a: Attempt) =>
  !a.assessment &&
  a.phase !== 'introduction' &&
  a.exercise !== 'introduction' &&
  !!(a.hint || a.readingAssisted);
export function difficulty(a: Attempt) {
  if (a.assessment) return a.assessment !== 'knew';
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
function checkedRate(attempts: Attempt[]) {
  return attempts.length
    ? attempts.filter((a) => a.result === 'correct').length / attempts.length
    : null;
}
export function wordMetrics(attempts: Attempt[]) {
  const sorted = [...attempts].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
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
  const self = selfAssessment(sorted.filter((a) => a.assessment).slice(-RULES.window));
  // Skips, reveals and assistance still prevent avoidance from promoting a word.
  const learning = [...evidence, ...sorted.filter((a) => a.assessment).slice(-RULES.window)];
  const difficulties = learning.filter(difficulty).length;
  const learningSample = learning.filter(
    (a) => eligibleIndependent(a) || a.assessment || difficulty(a),
  );
  const difficultyRate = learningSample.length ? difficulties / learningSample.length : 0;
  const weakSkills = Object.fromEntries(
    Object.keys(bySkill).map((skill) => {
      const sample = learning.filter(
        (a) => dimension(a) === skill && (eligibleIndependent(a) || a.assessment || difficulty(a)),
      );
      const errors = sample.filter(difficulty).length;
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
  let status: Status = 'Learning';
  if (!attempts.length) status = 'Unpracticed';
  else if (errors >= 2 && difficultyRate > 1 - RULES.strugglingAccuracy) status = 'Struggling';
  else if (
    independentObservations >= RULES.minStrong &&
    successes.length >= RULES.minRecall &&
    recallSessions >= RULES.minRecallSessions &&
    (rate(recall) ?? 0) >= RULES.strongAccuracy &&
    (accuracy ?? 0) >= RULES.strongAccuracy &&
    difficultyRate <= 1 - RULES.strongAccuracy &&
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
    count: attempts.length,
    bySkill,
    errors,
    weak: errors >= 2 && difficultyRate > 0.25,
    weakSkills,
    difficultyRate,
    self,
    recallSessions,
    independentObservations,
    last: sorted.at(-1)?.timestamp,
  };
}
export function summarize(attempts: Attempt[]) {
  const objective = objectiveEvidence(attempts);
  const corrective = attempts.filter(
    (a) =>
      a.phase === 'corrective' &&
      !a.assessment &&
      !a.equivalent &&
      !a.hint &&
      !a.reveal &&
      !a.readingAssisted &&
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
    recallAccuracy: rate(objective.filter((a) => dimension(a) !== 'recognition')),
    recallTotal: objective.filter((a) => dimension(a) !== 'recognition').length,
    recognitionAccuracy: rate(objective.filter((a) => dimension(a) === 'recognition')),
    recognitionTotal: objective.filter((a) => dimension(a) === 'recognition').length,
    correctiveTotal: corrective.length,
    correctiveRate: checkedRate(corrective),
    self: selfAssessment(attempts),
    missed: new Set(attempts.filter(difficulty).map((a) => a.vocabularyId)).size,
    selfAssessed: attempts.filter((a) => a.assessment).length,
    overrides: attempts.filter((a) => a.result === 'manual').length,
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
