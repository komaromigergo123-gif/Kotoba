import { timingSummary } from '../practice/examTiming';
import { PronunciationButton } from '../pronunciation/Pronunciation';
import { vocabularySpeech } from '../pronunciation/policy';
import { preparationPercent } from '../guided/progression';
import { formatScore, type packPreparation } from './policy';
import { officialExamStatus, type packExamHistory } from './examHistory';
import { useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { Button } from '../components/ui';
import {
  AnswerCards,
  ExamBreakdown,
  answerRows,
  examBreakdown,
  mistakeRows,
} from '../practice/ExamAnswers';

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

type Bests = {
  /** The personal best among exams comparable with the current pack and exam format. */
  best?: string;
  /** The best of the other (earlier-format or changed-vocabulary) exams. */
  earlierBest?: string;
};

/**
 * Final exam history, newest first, with the personal best and the earlier best marked. Each exam
 * opens a read-only review (D14): its results by section or exercise and its recorded answers,
 * from the question snapshots and saved attempts, never current vocabulary.
 */
export function ExamHistory({
  history,
  ...bests
}: Bests & { history: ReturnType<typeof packExamHistory>['history'] }) {
  const [open, setOpen] = useState<string>();
  const entry = history.find(({ session }) => session.id === open);
  if (entry) return <ExamReview entry={entry} bests={bests} onBack={() => setOpen(undefined)} />;
  return (
    <ul className="exam-history">
      {history.map((item) => (
        <li key={item.session.id}>
          <button
            type="button"
            className="exam-history-entry"
            onClick={() => setOpen(item.session.id)}
          >
            <ExamEntrySummary entry={item} bests={bests} />
          </button>
        </li>
      ))}
    </ul>
  );
}

type Entry = ReturnType<typeof packExamHistory>['history'][number];

function ExamEntrySummary({ entry, bests }: { entry: Entry; bests: Bests }) {
  const { session, result, currentContents, currentFormat } = entry;
  const total = result.correct + result.incorrect + result.skipped + result.unanswered;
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
          <span className="exam-history-correct">
            {result.correct} / {total} correct
          </span>
          {bests.best === session.id && <span className="exam-best">Personal best</span>}
          {bests.earlierBest === session.id && (
            <span className="exam-best" data-earlier>
              Earlier best
            </span>
          )}
        </span>
        <small>
          {[
            officialExamStatus(result),
            timingSummary(session.exam?.timing),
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

function ExamReview({ entry, bests, onBack }: { entry: Entry; bests: Bests; onBack: () => void }) {
  const rows = answerRows(entry.session, entry.attempts);
  const mistakes = mistakeRows(rows);
  const [view, setView] = useState<'mistakes' | 'all'>(mistakes.length ? 'mistakes' : 'all');
  return (
    <div className="stack exam-history-review">
      <Button variant="ghost" className="exam-history-back" onClick={onBack}>
        <ArrowLeft size={16} aria-hidden="true" /> All exams
      </Button>
      <div className="exam-history-summary">
        <ExamEntrySummary entry={entry} bests={bests} />
      </div>
      <ExamBreakdown
        official
        compact
        rows={examBreakdown(entry.session, entry.attempts)}
        title={entry.session.exam ? 'Results by section' : 'Results by exercise'}
      />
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
