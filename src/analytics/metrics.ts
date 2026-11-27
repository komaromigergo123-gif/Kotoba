import { independent, dimensions, type Attempt, type Skill } from '../domain/models';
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
  return attempts.length ? attempts.filter(independent).length / attempts.length : null;
}
export function percent(n: number | null) {
  return n === null ? '—' : `${Math.round(n * 100)}%`;
}
export const objectiveEvidence = (attempts: Attempt[]) =>
  attempts.filter((a) => !a.assessment && a.phase !== 'introduction');
export function wordMetrics(attempts: Attempt[]) {
  const sorted = [...attempts].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  const bySkill = Object.fromEntries(
    [...dimensions, 'recall', 'context'].map((skill) => [skill, [] as Attempt[]]),
  ) as Record<Skill, Attempt[]>;
  for (const a of objectiveEvidence(sorted)) bySkill[dimension(a)].push(a);
  for (const skill of Object.keys(bySkill) as Skill[])
    bySkill[skill] = bySkill[skill].slice(-RULES.window);
  const recent = Object.values(bySkill).flat();
  const evidence = recent.filter((a) => a.phase !== 'introduction');
  const accuracy = rate(evidence);
  const recall = [...bySkill.meaning, ...bySkill.production, ...bySkill.contextual];
  const successes = recall.filter(independent);
  const recallSessions = new Set(successes.map((a) => a.sessionId)).size;
  const independentObservations = new Set(
    evidence.filter(independent).map((a) => `${a.sessionId}:${dimension(a)}`),
  ).size;
  const errors = evidence.filter((a) => a.result === 'incorrect').length;
  let status: Status = 'Learning';
  if (!attempts.length) status = 'Unpracticed';
  else if (errors >= 2 && (accuracy ?? 1) < RULES.strugglingAccuracy) status = 'Struggling';
  else if (
    independentObservations >= RULES.minStrong &&
    successes.length >= RULES.minRecall &&
    recallSessions >= RULES.minRecallSessions &&
    (rate(recall) ?? 0) >= RULES.strongAccuracy &&
    (accuracy ?? 0) >= RULES.strongAccuracy &&
    Object.values(bySkill).filter((a) => a.some(independent)).length >= 2
  )
    status = 'Strong';
  else if (evidence.length >= RULES.minFamiliar && (accuracy ?? 0) >= 0.75) status = 'Familiar';
  return {
    status,
    accuracy,
    count: attempts.length,
    bySkill,
    errors,
    recallSessions,
    independentObservations,
    last: sorted.at(-1)?.timestamp,
  };
}
export function summarize(attempts: Attempt[]) {
  return {
    total: attempts.length,
    correct: attempts.filter(independent).length,
    incorrect: attempts.filter((a) => a.result === 'incorrect').length,
    skipped: attempts.filter((a) => a.result === 'skipped').length,
    assisted: attempts.filter((a) => a.hint || a.reveal || a.result === 'manual' || a.equivalent)
      .length,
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
