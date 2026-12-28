import {
  effectiveDifficulty,
  manualDifficulty,
  manualRecoveryStreak,
  wordMetrics,
} from '../analytics/metrics';
import { dismissedBy, type Dismissals } from './dismissals';
import { skillLabels, type Attempt, type Skill, type Word } from '../domain/models';

export type RecoveryChange = NonNullable<
  import('../domain/models').Session['difficultyChanges']
>[number];
export type RecoveryStep = RecoveryChange['steps'][number];
export const recoveryLabel = (skill: Skill) =>
  (
    ({
      recognition: 'Recognition',
      meaning: 'Meaning',
      construction: 'Word building',
      reading: 'Reading',
      contextual: 'Sentence completion',
    }) as Partial<Record<Skill, string>>
  )[skill] ?? skillLabels[skill];

/**
 * The difficulty recovery a session caused, derived only from recorded attempts: each word's
 * difficulty state from the evidence before the session's first answer, compared with the state
 * after its last answer. Undone answers no longer exist, a resumed session's earlier answers are
 * included, and synchronized attempts from other devices are read like local ones. Later sessions
 * do not change an earlier session's result. Only words
 * whose recovery changed are returned; nothing is reported when the evidence shows no change.
 */
export function sessionRecoveryChanges(
  sessionId: string,
  words: Word[],
  attemptsByWord: Map<string, Attempt[]>,
  dismissals?: Dismissals,
): RecoveryChange[] {
  const changes: RecoveryChange[] = [];
  for (const word of words) {
    const all = attemptsByWord.get(word.id) ?? [];
    const own = all.filter((attempt) => attempt.sessionId === sessionId);
    if (!own.length) continue;
    const times = own.map((attempt) => attempt.timestamp).sort();
    const start = times[0];
    const end = times[times.length - 1];
    const before = wordMetrics(
      all.filter((attempt) => attempt.sessionId !== sessionId && attempt.timestamp < start),
      dismissedBy(dismissals?.get(word.id), start),
    );
    // A reason dismissed after the session was still there when it ended; one dismissed during it
    // did not recover (D49).
    const dismissed = dismissedBy(dismissals?.get(word.id), end);
    const after = wordMetrics(
      all.filter((attempt) => attempt.timestamp <= end),
      dismissed,
    );
    const already = effectiveDifficulty(word, before);
    const steps: RecoveryStep[] = [];
    for (const skill of Object.keys(after.recoveryStreaks) as Skill[]) {
      if (!before.weakSkills[skill])
        steps.push({
          reason: skill,
          label: recoveryLabel(skill),
          before: 0,
          after: after.recoveryStreaks[skill] ?? 0,
          status: 'new',
        });
    }
    for (const [skill, streak] of Object.entries(before.recoveryStreaks) as [Skill, number][]) {
      if ((dismissed?.get(skill) ?? '') > start) continue;
      const next = after.weakSkills[skill] ? (after.recoveryStreaks[skill] ?? 0) : undefined;
      const step = classify(skill, recoveryLabel(skill), streak, next);
      if (step) steps.push(step);
    }
    if (manualDifficulty(word, before)) {
      const streak = manualRecoveryStreak(word, before);
      // A persistent mark has no streak; it stays until the learner removes it.
      if (streak !== undefined) {
        const next = manualDifficulty(word, after) ? manualRecoveryStreak(word, after) : undefined;
        const step = classify('manual', 'Marked difficult', streak, next);
        if (step) steps.push(step);
      }
    }
    // A resumed activity can straddle answers on another device. Attribute each final
    // change to the session that actually made it, including harder-skill coverage.
    let ownsWordChange = true;
    if (
      steps.length &&
      all.some((a) => a.sessionId !== sessionId && a.timestamp >= start && a.timestamp <= end)
    ) {
      const timeline = all
        .filter((a) => a.timestamp <= end)
        .sort((a, b) => a.timestamp.localeCompare(b.timestamp));
      const owners = new Map<RecoveryStep['reason'], boolean>();
      let previous = before;
      const value = (state: typeof before, reason: RecoveryStep['reason']) =>
        reason === 'manual' ? manualRecoveryStreak(word, state) : state.recoveryStreaks[reason];
      for (const [index, attempt] of timeline.entries()) {
        if (attempt.timestamp < start) continue;
        const current = wordMetrics(
          timeline.slice(0, index + 1),
          dismissedBy(dismissals?.get(word.id), attempt.timestamp),
        );
        const mine = attempt.sessionId === sessionId;
        if (effectiveDifficulty(word, previous) !== effectiveDifficulty(word, current))
          ownsWordChange = mine;
        for (const { reason } of steps)
          if (value(previous, reason) !== value(current, reason)) owners.set(reason, mine);
        previous = current;
      }
      for (let i = steps.length - 1; i >= 0; i--)
        if (!owners.get(steps[i].reason)) steps.splice(i, 1);
    }
    if (steps.length)
      changes.push({
        word,
        steps,
        cleared: ownsWordChange && already && !effectiveDifficulty(word, after),
        ...(ownsWordChange && !already && effectiveDifficulty(word, after)
          ? { newlyDifficult: true }
          : {}),
        remaining: [
          ...(Object.keys(after.recoveryStreaks) as Skill[]).map(recoveryLabel),
          ...(manualDifficulty(word, after) ? ['Marked difficult'] : []),
        ],
      });
  }
  return changes;
}

function classify(
  reason: RecoveryStep['reason'],
  label: string,
  before: number,
  after: number | undefined,
): RecoveryStep | undefined {
  if (after === undefined) return { reason, label, before, after: before, status: 'recovered' };
  if (after > before) return { reason, label, before, after, status: 'progress' };
  if (after < before) return { reason, label, before, after, status: 'reset' };
  return undefined;
}
