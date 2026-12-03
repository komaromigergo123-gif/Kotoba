import { examResult, packContents, WORD_BUILDING_EXAM } from './policy';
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
      currentFormat: session.officialExam?.configuration === WORD_BUILDING_EXAM,
    }));
  const completed = history.filter((entry) => entry.currentContents && entry.result.complete);
  const learned = completed.some((entry) => entry.result.score >= 90);
  const best = [...completed]
    .filter((entry) => entry.currentFormat)
    .sort((a, b) => b.result.score - a.result.score)[0];
  const learnedResult =
    best && best.result.score >= 90 ? best : completed.find((entry) => entry.result.score >= 90);
  return { contents, history, completed, learned, learnedResult };
}
