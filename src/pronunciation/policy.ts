import type { Question, Session, Word } from '../domain/models';
import { protectedAnswers } from '../practice/readings';

export type AudioKind = 'word' | 'sentence' | 'option';
export const vocabularySpeech = (word: Pick<Word, 'reading' | 'japanese'>) =>
  word.reading.trim() || word.japanese;

/** All playback paths, including shortcuts and autoplay, use this policy. */
export function audioEligibility(s: Session, q: Question, targetId: string, kind: AudioKind) {
  if (!q.targets.some((word) => word.id === targetId)) return false;
  if (s.status !== 'active' || s.questions[s.index]?.id !== q.id) return false;
  // Deferred exams stay neutral even after a particular answer is submitted.
  if (s.config.mode && s.config.mode !== 'practice' && s.config.feedbackMode === 'deferred')
    return false;
  const answered =
    !!s.feedback || !!s.mentalRevealedIds?.includes(q.id) || s.resolved.includes(targetId);
  if (answered) return true;
  if (protectedAnswers(s.config)) return false;
  if (q.exercise === 'introduction') return kind !== 'option';
  if (kind === 'option') return q.exercise === 'en-ja-choice';
  if (kind === 'sentence') return q.exercise === 'context-meaning';
  return (
    ['matching', 'ja-en-choice', 'ja-en-type', 'context-meaning'].includes(q.exercise) ||
    (q.exercise === 'mental' && q.recallDirection === 'meaning')
  );
}
/**
 * Whether the exercise asks only for a meaning. Pre-answer audio speaks Japanese, so for these
 * exercises it reveals the reading of the visible Japanese prompt but not the tested answer.
 */
const testsMeaningOnly = (q: Question) =>
  ['matching', 'ja-en-choice', 'ja-en-type', 'context-meaning'].includes(q.exercise) ||
  (q.exercise === 'mental' && q.recallDirection === 'meaning');

/**
 * Classify pre-answer playback by the tested skill (F02). Playback is assistance only when the
 * spoken Japanese can reveal what is tested: a Japanese form, reading or completion, such as
 * English → Japanese option audio. Hearing the visible Japanese prompt of a meaning exercise keeps
 * independent credit. Post-answer playback is never assistance, and protected exams and checks
 * never allow pre-answer playback at all (`audioEligibility`).
 */
export function audioIsAssistance(s: Session, q: Question, targetId: string) {
  return (
    q.exercise !== 'introduction' &&
    !testsMeaningOnly(q) &&
    !s.feedback &&
    !s.mentalRevealedIds?.includes(q.id) &&
    !s.resolved.includes(targetId)
  );
}
