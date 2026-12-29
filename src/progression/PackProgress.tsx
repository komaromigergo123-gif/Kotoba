import { useGrowingList } from '../components/useGrowingList';
import { Link } from 'react-router-dom';
import { PronunciationButton } from '../pronunciation/Pronunciation';
import { vocabularySpeech } from '../pronunciation/policy';
import { preparationPercent } from '../guided/progression';
import { sessionHref } from '../guided/activity';
import { formatScore, type examResult, type packPreparation } from './policy';
import { officialExamStatus, type packExamHistory } from './examHistory';
import type { Word } from '../domain/models';

/**
 * Per-word readiness. With `onEdit` each row opens the shared Edit word window (v0.16.6): the
 * Japanese is the row's one button, stretched over the row, and the speaker stays its own
 * button above it, so nothing is nested.
 */
export function WordPreparation({
  progress,
  listKey,
  onEdit,
}: {
  progress: Pick<ReturnType<typeof packPreparation>, 'entries'>;
  /** Names the listed words, so another search starts at its first word. */
  listKey?: string;
  onEdit?: (word: Word) => void;
}) {
  const { shown, end, more } = useGrowingList(progress.entries, listKey);
  return (
    <>
      <ul className="preparation-list" data-editable={onEdit ? '' : undefined}>
        {shown.map(({ word, percent }) => (
          <li key={word.id}>
            <div>
              <div className="inline">
                {onEdit ? (
                  <button
                    type="button"
                    className="preparation-edit"
                    aria-label={`Edit ${word.japanese}`}
                    onClick={() => onEdit(word)}
                  >
                    <strong lang="ja">{word.japanese}</strong>
                  </button>
                ) : (
                  <strong lang="ja">{word.japanese}</strong>
                )}
                <PronunciationButton
                  text={vocabularySpeech(word)}
                  source={{ text: word.japanese, reading: word.reading }}
                />
              </div>
              <span>{word.meanings.join(' / ')}</span>
            </div>
            <div>
              <b>{preparationPercent(percent)}</b>
              <progress aria-label={`${word.japanese} preparation`} max={100} value={percent} />
            </div>
          </li>
        ))}
      </ul>
      {more && <div ref={end} />}
    </>
  );
}

/** Newest first, linked to the shared read-only results page. */
export function ExamHistory({
  history,
  best,
  earlierBest,
  from,
}: {
  history: ReturnType<typeof packExamHistory>['history'];
  best?: string;
  earlierBest?: string;
  /** The page that lists the history, where the read-only results return (PD-09). */
  from?: 'overview';
}) {
  return (
    <ul className="exam-history">
      {history.map(({ session, result, currentFormat }) => {
        const date = session.endedAt ?? session.startedAt;
        return (
          <li key={session.id}>
            <Link
              className="exam-history-entry"
              to={`${sessionHref(session)}&review=history${from ? `&from=${from}` : ''}`}
            >
              <strong>{examSummary(result)}</strong>
              <span className="exam-history-date">
                <time dateTime={date}>{new Date(date).toLocaleDateString()}</time>
                {best === session.id && <span className="exam-best">Personal best</span>}
                {earlierBest === session.id && (
                  <span className="exam-best" data-earlier>
                    Earlier best
                  </span>
                )}
                {!currentFormat && <small>Earlier exam format</small>}
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * A passed pack (v0.17.0, 23A): the pass keeps its own score, and a later attempt that is not it
 * is named separately, so a failed retake never reads as the pack's result.
 */
export function PassedExam({ exams }: { exams: ReturnType<typeof packExamHistory> }) {
  const latest = exams.history[0];
  return (
    <>
      <div className="pack-stage-heading">
        <strong className="exam-status result-correct">Exam passed</strong>
        {exams.learnedResult && <span>{examSummary(exams.learnedResult.result)}</span>}
      </div>
      {latest && latest.session.id !== exams.learnedResult?.session.id && (
        <p className="muted">
          Latest attempt · {examSummary(latest.result)} ·{' '}
          <span className="exam-status" data-status={officialExamStatus(latest.result)}>
            {officialExamStatus(latest.result)}
          </span>
        </p>
      )}
    </>
  );
}

/** One exam's score and grade, as every summary writes it. */
export const examSummary = (result: Pick<ReturnType<typeof examResult>, 'score' | 'grade'>) => (
  <>
    <strong className="exam-percent">{formatScore(result.score)}%</strong> ·{' '}
    <span data-grade={result.grade}>Grade {result.grade}</span>
  </>
);
