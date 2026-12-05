import { examResult, packContents, currentOfficialExam } from './policy';
import type { Attempt, Session, Word } from '../domain/models';

export function packExamHistory(
  packId: string,
  words: Word[],
  sessions: Session[],
  attemptsBySession: Map<string, Attempt[]>,
) {
  const contents = packContents(words);
  const history = sessions
    .filter((session) => session.officialExam?.packId === packId && session.status !== 'active')
    .sort((a, b) => (b.endedAt ?? b.startedAt).localeCompare(a.endedAt ?? a.startedAt))
    .map((session) => ({
      session,
      result: examResult(session, attemptsBySession.get(session.id) ?? []),
      currentContents: session.officialExam?.contents === contents,
      currentFormat: currentOfficialExam(session),
    }));
  const completed = history.filter((entry) => entry.currentContents && entry.result.complete);
  const learned = completed.some((entry) => entry.result.score >= 90);
  const learnedResult = completed.find((entry) => entry.result.score >= 90);
  return { contents, history, completed, learned, learnedResult };
}

export function officialExamStatus(result: ReturnType<typeof examResult>) {
  return !result.complete
    ? 'Exam unfinished'
    : result.score >= 90
      ? 'Exam passed'
      : 'Exam not passed';
}
