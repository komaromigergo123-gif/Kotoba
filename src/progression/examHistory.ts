import {
  currentExamContents,
  currentOfficialExam,
  examPassed,
  examResult,
  packContents,
} from './policy';
import { timingPolicy } from '../practice/examTiming';
import type { Attempt, Example, Word } from '../domain/models';
import type { SavedSession } from '../domain/savedSession';

export function packExamHistory(
  packId: string,
  words: Word[],
  examples: Example[],
  sessions: SavedSession[],
  attemptsBySession: Map<string, Attempt[]>,
) {
  const contents = packContents(words, examples);
  const history = sessions
    .filter((session) => session.officialExam?.packId === packId && session.status !== 'active')
    .sort((a, b) => (b.endedAt ?? b.startedAt).localeCompare(a.endedAt ?? a.startedAt))
    .map((session) => ({
      session,
      attempts: attemptsBySession.get(session.id) ?? [],
      result: examResult(session, attemptsBySession.get(session.id) ?? []),
      currentContents: currentExamContents(session.officialExam?.contents, words, examples),
      currentFormat: currentOfficialExam(session),
    }));
  const completed = history.filter((entry) => entry.currentContents && entry.result.complete);
  const learnedResult = completed.find((entry) => examPassed(entry.result));
  const learned = !!learnedResult;
  // Only exams over the current vocabulary in the current format are directly comparable: the
  // personal best is the highest complete score among them. The highest complete score of the
  // other exams stays visible as the earlier best. In each, the earliest exam holds a tie, so a
  // later equal score does not move it.
  const top = (entries: typeof history) =>
    entries
      .filter((entry) => entry.result.complete)
      .reduce<(typeof history)[number] | undefined>(
        (held, entry) => (!held || entry.result.score >= held.result.score ? entry : held),
        undefined,
      );
  const comparable = (entry: (typeof history)[number]) =>
    entry.currentContents &&
    entry.currentFormat &&
    entry.session.exam?.timing?.policy === timingPolicy;
  const best = top(history.filter(comparable));
  const earlierBest = top(history.filter((entry) => !comparable(entry)));
  return { contents, history, completed, learned, learnedResult, best, earlierBest };
}

/**
 * The status of an official exam. Grading is unchanged: an incomplete exam cannot pass. An ended
 * exam was submitted, so an incomplete one reads as submitted incomplete rather than unfinished.
 */
export function officialExamStatus(result: ReturnType<typeof examResult>, inProgress = false) {
  return inProgress
    ? 'Exam in progress'
    : !result.complete
      ? 'Submitted incomplete'
      : examPassed(result)
        ? 'Exam passed'
        : 'Exam not passed';
}
