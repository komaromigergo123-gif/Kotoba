import type { Session, Word } from '../domain/models';
import type { PackLearning } from './models';

/** Read-only compatibility projection. Persist repairs only when learning resumes. */
export function recoverLearning(
  learning: PackLearning | undefined,
  words: Word[],
  sessions: Session[],
) {
  if (!learning) return undefined;
  const live = new Set(words.map((w) => w.id));
  const introducedElsewhere = new Set(learning.groups.flatMap((g) => Object.keys(g.introduced)));
  const bySession = new Map(sessions.map((s) => [s.id, s]));
  let changed = false;
  const groups = learning.groups.map((g) => {
    if (g.phase !== 'complete' || !g.finishedEarly) return g;
    const missing = g.wordIds.some((id) => live.has(id) && !g.introduced[id]);
    const interrupted = [...g.sessionIds]
      .reverse()
      .map((id) => bySession.get(id))
      .find(
        (s) =>
          s?.status === 'abandoned' &&
          s.guided?.phase !== 'difficult' &&
          s.index < s.questions.length,
      );
    if (!missing && !interrupted) return g;
    changed = true;
    const introduced = { ...g.introduced };
    for (const id of g.wordIds)
      if (!introduced[id] && introducedElsewhere.has(id)) introduced[id] = { source: 'shared' };
    return {
      ...g,
      introduced,
      revealedWordId:
        g.revealedWordId && !introduced[g.revealedWordId] ? g.revealedWordId : undefined,
      phase: missing ? ('discover' as const) : (interrupted!.guided!.phase as 'practice' | 'check'),
      checkSkipped: false,
      resumeSessionId: missing ? undefined : interrupted?.id,
    };
  });
  return changed ? { ...learning, completedCollection: false, groups } : learning;
}

export function currentGroup(learning?: PackLearning) {
  return learning?.groups.find((g) => g.phase !== 'complete') ?? learning?.groups.at(-1);
}
