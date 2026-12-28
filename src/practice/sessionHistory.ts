import { mentalRatingLabels, familiarityLabels } from '../domain/labels';
import {
  manuallyAccepted,
  scoredTargets,
  type Attempt,
  type Question,
  type Session,
  type Word,
} from '../domain/models';
import type { PackLearning } from '../guided/models';
import { registry } from './exercises';

export type HistoryTone = 'correct' | 'incorrect' | 'neutral';
export type HistoryOutcome = { label: string; tone: HistoryTone };

/** One completed pair of a matching board, from its first saved attempt. */
export type HistoryPair = {
  word: Word;
  first?: Attempt;
  support: boolean;
};

export type SessionHistoryEntry = {
  kind: 'exercise';
  key: string;
  number: number;
  question: Question;
  /** The question's own saved attempts in submission order. */
  attempts: Attempt[];
  /** The word snapshots saved with the question; support pairs are not scored targets. */
  words: Word[];
  exercise: string;
  outcome: HistoryOutcome;
  attemptType?: 'Retry' | 'Follow-up';
  pairs?: HistoryPair[];
};

export type IntroductionHistoryEntry = {
  kind: 'introduction';
  key: string;
  number: number;
  word: Word;
  exercise: string;
  outcome: HistoryOutcome;
};

export type HistoryEntry = SessionHistoryEntry | IntroductionHistoryEntry;

/** Plain-text outcome of a saved attempt, with the labels feedback uses. */
export function attemptOutcome(a: Attempt): HistoryOutcome {
  if (a.assessment)
    return {
      label: mentalRatingLabels[a.assessment],
      tone:
        a.assessment === 'knew' ? 'correct' : a.assessment === 'partial' ? 'neutral' : 'incorrect',
    };
  if (a.known !== undefined || a.exercise === 'introduction')
    return { label: 'Word studied', tone: 'neutral' };
  if (a.equivalent && !a.creditedEquivalent) return { label: 'Valid equivalent', tone: 'neutral' };
  if (a.result === 'correct')
    return {
      label: manuallyAccepted(a)
        ? 'Accepted manually'
        : a.hint
          ? 'Correct with assistance'
          : a.readingAssisted
            ? 'Correct with reading assistance'
            : a.audioAssisted
              ? 'Correct with audio assistance'
              : 'Correct',
      tone: 'correct',
    };
  if (a.result === 'manual') return { label: 'Accepted by you', tone: 'correct' };
  if (a.result === 'incorrect') return { label: 'Incorrect', tone: 'incorrect' };
  if (a.result === 'skipped') return { label: 'Skipped', tone: 'neutral' };
  return { label: 'Answer revealed', tone: 'neutral' };
}

const byTime = (a: Attempt, b: Attempt) =>
  a.timestamp.localeCompare(b.timestamp) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * Completed exercises of an active session, oldest first, from its saved questions and attempts
 * only: questions before the current one, and the current one once its feedback is saved. Upcoming
 * questions never appear, and an undone attempt no longer exists, so it disappears with Undo.
 */
export function sessionHistory(session: Session, attempts: Attempt[]): SessionHistoryEntry[] {
  const current = session.questions[session.index];
  // A finished session's history is every question with a saved attempt (Review mistakes, PA-09).
  const completed =
    session.status === 'active' ? session.questions.slice(0, session.index) : session.questions;
  if (session.status === 'active' && current && session.feedback?.questionId === current.id)
    completed.push(current);
  const byQuestion = new Map<string, Attempt[]>();
  for (const a of [...attempts].filter((a) => a.sessionId === session.id).sort(byTime)) {
    const list = byQuestion.get(a.questionId);
    if (list) list.push(a);
    else byQuestion.set(a.questionId, [a]);
  }
  const entries: SessionHistoryEntry[] = [];
  for (const question of completed) {
    const saved = byQuestion.get(question.id);
    if (!saved?.length) continue;
    const words = scoredTargets(question);
    const attemptType: SessionHistoryEntry['attemptType'] =
      question.phase === 'corrective'
        ? 'Retry'
        : question.phase === 'followup'
          ? 'Follow-up'
          : undefined;
    const base = {
      kind: 'exercise' as const,
      key: question.id,
      number: entries.length + 1,
      question,
      attempts: saved,
      words: words.length ? words : question.targets,
      exercise: registry[question.exercise].name,
      attemptType,
    };
    if (question.exercise === 'matching') {
      const pairs = question.targets.map((word) => ({
        word,
        first: saved.find((a) => a.vocabularyId === word.id),
        support: !!question.matchingSupportIds?.includes(word.id),
      }));
      const scored = pairs.filter((pair) => !pair.support);
      const matched = scored.filter((pair) => pair.first?.result === 'correct').length;
      entries.push({
        ...base,
        pairs,
        outcome:
          matched === scored.length
            ? { label: 'All pairs matched', tone: 'correct' }
            : {
                label: `${matched} of ${scored.length} pairs matched`,
                tone: matched ? 'neutral' : 'incorrect',
              },
      });
    } else entries.push({ ...base, outcome: attemptOutcome(saved[0]) });
  }
  return entries;
}

/** Words introduced in the current group so far with their recorded familiarity, oldest first. */
export function introductionHistory(
  learning: PackLearning | undefined,
  groupId: string,
  words: Word[],
): IntroductionHistoryEntry[] {
  const group = learning?.groups.find((item) => item.id === groupId);
  if (!group) return [];
  const byId = new Map(words.map((word) => [word.id, word]));
  const entries: IntroductionHistoryEntry[] = [];
  for (const id of group.wordIds) {
    const record = group.introduced[id];
    const word = byId.get(id);
    // Shared words were introduced in an earlier activity, not in this one.
    if (record?.source !== 'discovered' || !word) continue;
    entries.push({
      kind: 'introduction',
      key: id,
      number: entries.length + 1,
      word,
      exercise: 'Vocabulary introduction',
      outcome: {
        label: record.familiarity ? familiarityLabels[record.familiarity] : 'Introduced',
        tone: 'neutral',
      },
    });
  }
  return entries;
}

/**
 * Review mistakes (PA-09): completed exercises whose first saved answer was not a clean success:
 * incorrect, skipped, revealed, a partial or failed self-rating, or a board with unmatched pairs.
 * Introductions and valid equivalents are not mistakes. Read-only, like Session history.
 */
export function sessionMistakes(entries: SessionHistoryEntry[]) {
  return entries.filter((entry) => {
    const first = entry.attempts[0];
    if (entry.question.exercise === 'introduction' || first.known !== undefined) return false;
    if (entry.pairs) return entry.outcome.tone !== 'correct';
    return !first.equivalent && entry.outcome.tone !== 'correct';
  });
}
