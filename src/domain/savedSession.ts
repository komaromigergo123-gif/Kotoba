import type { Question, Session } from './models';

/** What the history asks of a finished exam's question: which answer belongs to which word. */
export type QuestionOutline = Pick<Question, 'id'> & { targets: { id: string }[] };

/**
 * A session as the pages keep every session (v0.17.7). An ongoing one is complete. An ended one
 * leaves out what only its own results and history show, which read it whole: the words, choices
 * and sentences of its questions are by far the largest part of a library. Only an ended exam
 * lists its questions, as outlines; `questionCount` is always right.
 */
export type SavedSession = Omit<Session, 'questions' | 'difficultyChanges' | 'feedback'> & {
  questions: QuestionOutline[];
  questionCount?: number;
};

/** How many questions a session has, whether or not its outline lists them. */
export const questionCount = (session: SavedSession) =>
  session.questionCount ?? session.questions.length;

/** The complete rows among saved sessions: only ongoing sessions are kept whole. */
export const activeSessions = (sessions: readonly SavedSession[]) =>
  sessions.filter((session): session is Session => session.status === 'active');

export function outline(session: Session): SavedSession {
  if (session.status === 'active') return session;
  // An incomplete row, such as one from an old test build, must not keep the application closed.
  const {
    questions = [],
    difficultyChanges: _changes,
    feedback: _feedback,
    exam,
    ...rest
  } = session;
  return {
    ...rest,
    // Saved exam responses became attempts when the exam was submitted.
    ...(exam ? { exam: { ...exam, responses: {} } } : {}),
    questions:
      exam || session.officialExam || (session.config?.mode && session.config.mode !== 'practice')
        ? questions.map(({ id, targets }) => ({ id, targets: targets.map(({ id }) => ({ id })) }))
        : [],
    questionCount: questions.length,
  };
}
