import { PronunciationButton } from '../pronunciation/Pronunciation';
import { vocabularySpeech } from '../pronunciation/policy';
import { preparationPercent } from '../guided/progression';
import { formatScore, type packPreparation } from './policy';
import { officialExamStatus, type packExamHistory } from './examHistory';
import { useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { Button } from '../components/ui';
import { AnswerCards, answerRows, mistakeRows } from '../practice/ExamAnswers';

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

/**
 * Final exam history, newest first, with the personal best marked. Each exam opens a read-only
 * review of its recorded answers (D14): the question snapshots and saved attempts, never current
 * vocabulary.
 */
export function ExamHistory({
  history,
  best,
}: {
  history: ReturnType<typeof packExamHistory>['history'];
  /** The session that holds the personal best, from the whole history. */
  best?: string;
}) {
  const [open, setOpen] = useState<string>();
  const entry = history.find(({ session }) => session.id === open);
  if (entry) return <ExamReview entry={entry} best={best} onBack={() => setOpen(undefined)} />;
  return (
    <ul className="exam-history">
      {history.map((item) => (
        <li key={item.session.id}>
          <button
            type="button"
            className="exam-history-entry"
            onClick={() => setOpen(item.session.id)}
          >
            <ExamEntrySummary entry={item} best={best} />
          </button>
        </li>
      ))}
    </ul>
  );
}

type Entry = ReturnType<typeof packExamHistory>['history'][number];

function ExamEntrySummary({ entry, best }: { entry: Entry; best?: string }) {
  const { session, result, currentContents, currentFormat } = entry;
  return (
    <>
      <strong>
        {formatScore(result.score)}% <span>Grade {result.grade}</span>
      </strong>
      <div>
        <span className="exam-history-date">
          <time dateTime={session.endedAt ?? session.startedAt}>
            {new Date(session.endedAt ?? session.startedAt).toLocaleDateString()}
          </time>
          {best === session.id && <span className="exam-best">Personal best</span>}
        </span>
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
    </>
  );
}

function ExamReview({ entry, best, onBack }: { entry: Entry; best?: string; onBack: () => void }) {
  const rows = answerRows(entry.session, entry.attempts);
  const mistakes = mistakeRows(rows);
  const [view, setView] = useState<'mistakes' | 'all'>(mistakes.length ? 'mistakes' : 'all');
  return (
    <div className="stack exam-history-review">
      <Button variant="ghost" className="exam-history-back" onClick={onBack}>
        <ArrowLeft size={16} aria-hidden="true" /> All exams
      </Button>
      <div className="exam-history-summary">
        <ExamEntrySummary entry={entry} best={best} />
      </div>
      <div className="segmented" role="group" aria-label="Answers to review">
        <Button
          variant={view === 'mistakes' ? 'default' : 'secondary'}
          aria-pressed={view === 'mistakes'}
          onClick={() => setView('mistakes')}
        >
          Mistakes ({mistakes.length})
        </Button>
        <Button
          variant={view === 'all' ? 'default' : 'secondary'}
          aria-pressed={view === 'all'}
          onClick={() => setView('all')}
        >
          All answers ({rows.length})
        </Button>
      </div>
      {view === 'mistakes' && !mistakes.length ? (
        <p className="muted">No mistakes recorded.</p>
      ) : (
        <AnswerCards key={view} rows={view === 'mistakes' ? mistakes : rows} />
      )}
    </div>
  );
}
