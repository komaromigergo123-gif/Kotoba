import { independent, type Attempt, type Skill } from '../domain/models';
export const RULES = {
  window: 20,
  minFamiliar: 5,
  minStrong: 12,
  minRecall: 6,
  strongAccuracy: 0.85,
  strugglingAccuracy: 0.5,
};
export type Status = 'Unpracticed' | 'Learning' | 'Struggling' | 'Familiar' | 'Strong';
export function rate(attempts: Attempt[]) {
  return attempts.length ? attempts.filter(independent).length / attempts.length : null;
}
export function percent(n: number | null) {
  return n === null ? '—' : `${Math.round(n * 100)}%`;
}
export function wordMetrics(attempts: Attempt[]) {
  const sorted = [...attempts].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  const bySkill = Object.fromEntries(
    (['recognition', 'recall', 'reading', 'context'] as Skill[]).map((skill) => [
      skill,
      sorted.filter((a) => a.skill === skill).slice(-RULES.window),
    ]),
  ) as Record<Skill, Attempt[]>;
  const recent = Object.values(bySkill).flat();
  const accuracy = rate(recent);
  const recall = bySkill.recall;
  const errors = recent.filter((a) => a.result === 'incorrect').length;
  let status: Status = 'Learning';
  if (!attempts.length) status = 'Unpracticed';
  else if (errors >= 2 && (accuracy ?? 1) < RULES.strugglingAccuracy) status = 'Struggling';
  else if (
    recent.length >= RULES.minStrong &&
    recall.filter(independent).length >= RULES.minRecall &&
    (rate(recall) ?? 0) >= RULES.strongAccuracy &&
    (accuracy ?? 0) >= RULES.strongAccuracy &&
    Object.values(bySkill).filter((a) => a.length).length >= 2
  )
    status = 'Strong';
  else if (recent.length >= RULES.minFamiliar && (accuracy ?? 0) >= 0.75) status = 'Familiar';
  return {
    status,
    accuracy,
    count: attempts.length,
    bySkill,
    errors,
    last: sorted.at(-1)?.timestamp,
  };
}
export function summarize(attempts: Attempt[]) {
  return {
    total: attempts.length,
    correct: attempts.filter(independent).length,
    incorrect: attempts.filter((a) => a.result === 'incorrect').length,
    skipped: attempts.filter((a) => a.result === 'skipped').length,
    assisted: attempts.filter((a) => a.hint || a.reveal || a.result === 'manual').length,
    accuracy: rate(attempts),
  };
}
