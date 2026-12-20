import { Link } from 'react-router-dom';
import { PronunciationButton } from '../pronunciation/Pronunciation';
import { vocabularySpeech } from '../pronunciation/policy';
import { preparationPercent } from '../guided/progression';
import { sessionHref } from '../guided/activity';
import { formatScore, type examResult, type packPreparation } from './policy';
import type { packExamHistory } from './examHistory';
import type { Word } from '../domain/models';

/**
 * Per-word readiness. With `onEdit` each row opens the shared Edit word window (v0.16.6): the
 * Japanese is the row's one button, stretched over the row, and the speaker stays its own
 * button above it, so nothing is nested.
 */
export function WordPreparation({
  progress,
  onEdit,
}: {
  progress: Pick<ReturnType<typeof packPreparation>, 'entries'>;
  onEdit?: (word: Word) => void;
}) {
  return (
    <ul className="preparation-list" data-editable={onEdit ? '' : undefined}>
      {progress.entries.map(({ word, percent }) => (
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
              <strong>
                {formatScore(result.score)}% · Grade {result.grade}
              </strong>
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

/** One exam's score and grade, as every summary writes it. */
export const examSummary = (result: Pick<ReturnType<typeof examResult>, 'score' | 'grade'>) =>
  `${formatScore(result.score)}% · Grade ${result.grade}`;
