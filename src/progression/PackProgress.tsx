import { examResult, packContents, packPreparation, WORD_BUILDING_EXAM } from './policy';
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

export function WordPreparation({ progress }: { progress: ReturnType<typeof packPreparation> }) {
  return (
    <div className="stack">
      {progress.entries.map((entry) => (
        <div key={entry.word.id} className="stack">
          <span>
            <span lang="ja">{entry.word.japanese}</span> · {Math.round(entry.percent)}%
          </span>
          <progress
            aria-label={`${entry.word.japanese} preparation`}
            max={100}
            value={entry.percent}
          />
        </div>
      ))}
    </div>
  );
}

export function ExamHistory({
  history,
}: {
  history: ReturnType<typeof packExamHistory>['history'];
}) {
  return (
    <div className="stack">
      {history.map(({ session, result, currentContents, currentFormat }) => (
        <p key={session.id}>
          {result.score.toFixed(1)}% · {result.grade} ·{' '}
          {result.complete ? 'Completed' : 'Incomplete'} ·{' '}
          {new Date(session.endedAt ?? session.startedAt).toLocaleDateString()}
          {!currentContents && ' · Previous contents'}
          {currentFormat ? ' · Word building exam' : ' · Earlier exam format'}
        </p>
      ))}
    </div>
  );
}
