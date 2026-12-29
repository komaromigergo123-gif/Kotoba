import type { Session, Word } from '../domain/models';
import { questionCount, type SavedSession } from '../domain/savedSession';
import type { LearningGroup, PackLearning } from './models';

/** Read-only compatibility projection. Persist repairs only when learning resumes. */
export function recoverLearning(
  learning: PackLearning | undefined,
  words: Word[],
  sessions: SavedSession[],
) {
  if (!learning) return undefined;
  const live = new Set(words.map((w) => w.id));
  const introducedElsewhere = new Set(learning.groups.flatMap((g) => Object.keys(g.introduced)));
  const bySession = new Map(sessions.map((s) => [s.id, s]));
  let changed = false;
  let recovered = false;
  const groups = learning.groups.map((saved): LearningGroup => {
    let g = saved;
    const obsoleteResume = bySession.get(g.resumeSessionId ?? '')?.guided?.phase === 'check';
    if (g.phase === 'check' || obsoleteResume) {
      changed = true;
      g = {
        ...g,
        phase: g.phase === 'check' ? 'complete' : g.phase,
        finishedEarly: false,
        resumeSessionId: undefined,
      };
    }
    if (g.phase !== 'complete' && !g.finishedEarly) return g;
    const session = bySession.get(g.resumeSessionId ?? '');
    const completed = g.sessionIds
      .map((id) => bySession.get(id))
      .some((s) => s?.status === 'completed' && s.guided?.phase === g.phase);
    // A stale pause marker cannot take precedence over a completed phase.
    if (g.finishedEarly && (session?.status === 'completed' || (completed && !session))) {
      recovered = true;
      return { ...g, finishedEarly: false, resumeSessionId: undefined };
    }
    if (g.phase !== 'complete') return g;
    const missing = g.wordIds.some((id) => live.has(id) && !g.introduced[id]);
    const interrupted = g.finishedEarly
      ? [...g.sessionIds]
          .reverse()
          .map((id) => bySession.get(id))
          .find(
            (s) =>
              s?.status === 'abandoned' &&
              s.guided?.phase !== 'difficult' &&
              s.index < questionCount(s),
          )
      : undefined;
    if (!missing && !interrupted) return g;
    recovered = true;
    const introduced = { ...g.introduced };
    for (const id of g.wordIds)
      if (!introduced[id] && introducedElsewhere.has(id)) introduced[id] = { source: 'shared' };
    const stillMissing = g.wordIds.some((id) => live.has(id) && !introduced[id]);
    return {
      ...g,
      introduced,
      revealedWordId:
        g.revealedWordId && !introduced[g.revealedWordId] ? g.revealedWordId : undefined,
      phase: stillMissing
        ? 'discover'
        : interrupted?.guided?.phase === 'practice'
          ? 'practice'
          : 'complete',
      finishedEarly:
        interrupted?.guided?.phase === 'check' && !stillMissing ? false : g.finishedEarly,
      checkSkipped: stillMissing || interrupted ? false : g.checkSkipped,
      resumeSessionId:
        !stillMissing && interrupted?.guided?.phase === 'practice' ? interrupted.id : undefined,
    };
  });
  return changed || recovered
    ? { ...learning, completedCollection: !recovered && learning.completedCollection, groups }
    : learning;
}

export function guidedQuestionsWithin(session: Session, allowed: ReadonlySet<string>) {
  return (
    session.index < session.questions.length &&
    session.questions
      .slice(session.index)
      .every(
        (question) =>
          question.targets.every((word) => allowed.has(word.id)) &&
          question.choices.every((choice) => allowed.has(choice.id)),
      )
  );
}

export function currentGroup(learning?: PackLearning) {
  return learning?.groups.find((g) => g.phase !== 'complete') ?? learning?.groups.at(-1);
}
