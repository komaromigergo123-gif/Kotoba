import {
  effectiveDifficulty,
  manualDifficulty,
  manualRecoveryStreak,
  wordMetrics,
} from '../analytics/metrics';
import { dismissedBy, type Dismissals } from './dismissals';
import { skillLabels, type Attempt, type Skill, type Word } from '../domain/models';

/** One difficulty reason's change during a session (v0.16.0, owner issue #11). */
export type RecoveryStep = {
  /** A skill, or `manual` for a recoverable manual mark. */
  reason: Skill | 'manual';
  label: string;
  /** Streak toward recovery before and after the session (0 to DIFFICULTY_RECOVERY - 1). */
  before: number;
  after: number;
  status: 'recovered' | 'progress' | 'reset';
};
export type RecoveryChange = {
  word: Word;
  steps: RecoveryStep[];
  /** True when the word is no longer difficult at all; otherwise only some reasons cleared. */
  cleared: boolean;
  /** What still makes the word difficult after the session. */
  remaining: string[];
};

/**
 * The difficulty recovery a session caused, derived only from recorded attempts: each word's
 * difficulty state from the evidence before the session's first answer, compared with the state
 * after its last answer. Undone answers no longer exist, a resumed session's earlier answers are
 * included, and synchronized attempts from other devices are read like local ones. Later sessions
 * do not change an earlier session's result. Only words that were difficult before the session and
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
    if (!effectiveDifficulty(word, before)) continue;
    const steps: RecoveryStep[] = [];
    for (const [skill, streak] of Object.entries(before.recoveryStreaks) as [Skill, number][]) {
      if ((dismissed?.get(skill) ?? '') > start) continue;
      const next = after.weakSkills[skill] ? (after.recoveryStreaks[skill] ?? 0) : undefined;
      const step = classify(skill, skillLabels[skill], streak, next);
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
    if (steps.length)
      changes.push({
        word,
        steps,
        cleared: !effectiveDifficulty(word, after),
        remaining: [
          ...(Object.keys(after.recoveryStreaks) as Skill[]).map((skill) => skillLabels[skill]),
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
