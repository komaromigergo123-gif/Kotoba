import { PronunciationButton } from '../pronunciation/Pronunciation';
import { vocabularySpeech } from '../pronunciation/policy';
import { preparationPercent } from '../guided/progression';
import { formatScore, type packPreparation } from './policy';
import { officialExamStatus, type packExamHistory } from './examHistory';
import { Link } from 'react-router-dom';
import { sessionHref } from '../guided/activity';

export function WordPreparation({
  progress,
}: {
  progress: Pick<ReturnType<typeof packPreparation>, 'entries'>;
}) {
  return (
    <ul className="preparation-list">
      {progress.entries.map(({ word, percent }) => (
        <li key={word.id}>
          <div>
            <div className="inline">
              <strong lang="ja">{word.japanese}</strong>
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

export function ExamHistory({
  history,
}: {
  history: ReturnType<typeof packExamHistory>['history'];
}) {
  return (
    <ul className="exam-history">
      {history.map(({ session, result, currentContents, currentFormat }) => (
        <li key={session.id}>
          <Link to={sessionHref(session)}>
            <strong>
              {formatScore(result.score)}% <span>Grade {result.grade}</span>
            </strong>
          </Link>
          <div>
            <time dateTime={session.endedAt ?? session.startedAt}>
              {new Date(session.endedAt ?? session.startedAt).toLocaleDateString()}
            </time>
            <small>
              {[
                officialExamStatus(result),
                !currentContents && 'Pack vocabulary has changed',
                !currentFormat && 'Earlier exam format',
              ]
                .filter(Boolean)
                .join(' · ')}
            </small>
          </div>
        </li>
      ))}
    </ul>
  );
}
