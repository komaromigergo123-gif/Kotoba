import {
  eligibleIndependent,
  manuallyAccepted,
  type Attempt,
  type Session,
} from '../domain/models';
import { dimension } from './metrics';

// Compare only the same word, skill, interaction, prompt, answers and kana policy.
// Context edits, different renderers and recognition/recall never share a score.
export function compareAssessments(
  previous: Session,
  current: Session,
  before: Attempt[],
  after: Attempt[],
) {
  function samples(session: Session, attempts: Attempt[]) {
    const questions = new Map(session.questions.map((q) => [q.id, q]));
    const result = new Map<string, Attempt>();
    for (const a of attempts) {
      if (a.sessionId !== session.id || !eligibleIndependent(a) || manuallyAccepted(a)) continue;
      const q = questions.get(a.questionId);
      if (!q) continue;
      const key = JSON.stringify([
        a.vocabularyId,
        dimension(a),
        a.exercise,
        a.prompt,
        [...a.expected].sort(),
        q.acceptKana,
        q.contextualVariant ?? 'translation',
        q.tiles ? [...q.tiles].sort() : undefined,
      ]);
      result.set(key, a);
    }
    return result;
  }
  const earlier = samples(previous, before),
    later = samples(current, after);
  const pairs = [...later].flatMap(([key, current]) => {
    const previous = earlier.get(key);
    return previous ? [{ previous, current }] : [];
  });
  return {
    matched: pairs.length,
    improved: pairs.filter(
      (p) => p.previous.result === 'incorrect' && p.current.result === 'correct',
    ).length,
    regressed: pairs.filter(
      (p) => p.previous.result === 'correct' && p.current.result === 'incorrect',
    ).length,
    previousCorrect: pairs.filter((p) => p.previous.result === 'correct').length,
    currentCorrect: pairs.filter((p) => p.current.result === 'correct').length,
    pairs,
  };
}
