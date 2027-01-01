import { ReviewedAnswer } from './ExerciseView';
import { RetryStatus } from './ExerciseHeader';
import { useState } from 'react';
import { ChevronLeft, History, RotateCcw } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/database';
import type { Word } from '../domain/models';
import { Button, Dialog, IconButton } from '../components/ui';
import { speech } from '../pronunciation/speech';
import { useShownQuestion } from './useShownQuestion';
import { exampleCaption, exampleFor } from './wordExample';
import { VocabularyFeedback } from './VocabularyFeedback';
import {
  attemptOutcome,
  introductionHistory,
  sessionHistory,
  sessionMistakes,
  type HistoryEntry,
  type HistoryOutcome,
  type SessionHistoryEntry,
} from './sessionHistory';

export type HistorySource =
  | { kind: 'session'; sessionId: string }
  | { kind: 'introduction'; packId: string; groupId: string };

/**
 * Read-only Session history: completed exercises of the current ordinary activity, newest first.
 * It reads saved records only and never writes; while it is open the session's shortcuts are
 * blocked by the dialog, and closing it returns to the exercise exactly as it was.
 */
export function SessionHistory({
  source,
  disabled,
  finalFocus,
}: {
  source: HistorySource;
  disabled?: boolean;
  finalFocus?: () => HTMLElement | null | undefined;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <IconButton
        tooltip="Session history"
        aria-label="Session history"
        aria-haspopup="dialog"
        disabled={disabled}
        onClick={() => {
          // History plays no audio; stop the exercise's playback rather than talk over the list.
          speech.cancel();
          setOpen(true);
        }}
      >
        <History size={21} />
      </IconButton>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title="Session history"
        className="session-history-dialog"
        finalFocus={finalFocus}
      >
        {open && <HistoryContent source={source} />}
      </Dialog>
    </>
  );
}

/**
 * Review mistakes on Session results (PA-09): the read-only history of a finished session limited
 * to its mistakes. It reads saved attempts and question snapshots only and changes nothing.
 */
/** Review mistakes, shown only when the session has a reviewable mistake (v0.16.5). */
export function ResultHistory({ sessionId }: { sessionId: string }) {
  const [history, show] = useState(false);
  return (
    <>
      <Button variant="secondary" aria-haspopup="dialog" onClick={() => show(true)}>
        Exercise history
      </Button>
      <Dialog
        open={history}
        onOpenChange={show}
        title="Exercise history"
        className="session-history-dialog"
      >
        {history && <HistoryContent source={{ kind: 'session', sessionId }} chronological />}
      </Dialog>
      <ReviewMistakes sessionId={sessionId} />
    </>
  );
}
function ReviewMistakes({ sessionId }: { sessionId: string }) {
  const [open, setOpen] = useState(false);
  const reviewable = useLiveQuery(async () => {
    const [session, attempts] = await Promise.all([
      db.sessions.get(sessionId),
      db.attempts.where('sessionId').equals(sessionId).toArray(),
    ]);
    return !!session && sessionMistakes(sessionHistory(session, attempts)).length > 0;
  }, [sessionId]);
  if (!reviewable && !open) return null;
  return (
    <>
      <Button variant="secondary" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        Review mistakes
      </Button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title="Review mistakes"
        className="session-history-dialog"
      >
        {open && <HistoryContent source={{ kind: 'session', sessionId }} mistakes />}
      </Dialog>
    </>
  );
}

function HistoryContent({
  source,
  mistakes,
  chronological,
}: {
  source: HistorySource;
  mistakes?: boolean;
  chronological?: boolean;
}) {
  const sessionId = source.kind === 'session' ? source.sessionId : '';
  const packId = source.kind === 'introduction' ? source.packId : '';
  const groupId = source.kind === 'introduction' ? source.groupId : '';
  const entries = useLiveQuery(async (): Promise<HistoryEntry[]> => {
    if (sessionId) {
      const [session, attempts] = await Promise.all([
        db.sessions.get(sessionId),
        db.attempts.where('sessionId').equals(sessionId).toArray(),
      ]);
      if (!session) return [];
      const entries = sessionHistory(session, attempts);
      return mistakes ? sessionMistakes(entries) : entries;
    }
    const learning = await db.packLearning.get(packId);
    const ids = learning?.groups.find((group) => group.id === groupId)?.wordIds ?? [];
    const words = (await db.words.bulkGet(ids)).filter((word) => word !== undefined);
    return introductionHistory(learning, groupId, words);
  }, [sessionId, packId, groupId, mistakes]);
  const [selected, setSelected] = useState<string>();
  if (!entries) return <p role="status">Opening history…</p>;
  const entry = entries.find((item) => item.key === selected);
  if (entry)
    return (
      <HistoryDetail
        entry={entry}
        back={mistakes ? 'All mistakes' : 'All exercises'}
        onBack={() => setSelected(undefined)}
      />
    );
  if (!entries.length)
    return (
      <p className="muted session-history-empty">
        {source.kind === 'introduction'
          ? 'No words introduced yet'
          : mistakes
            ? 'No mistakes in this session'
            : 'No completed exercises yet'}
      </p>
    );
  const retries = entries.filter(
    (item) => item.kind === 'exercise' && item.attemptType === 'Retry',
  ).length;
  return (
    <>
      {chronological && (
        <p className="history-count">
          {entries.length} {entries.length === 1 ? 'exercise' : 'exercises'}{' '}
          {retries > 0 && (
            <>
              {' '}
              |{' '}
              <span className="retry-status">
                <RotateCcw size={16} aria-hidden="true" />
                {retries} {retries === 1 ? 'retry' : 'retries'} included
              </span>
            </>
          )}
        </p>
      )}
      <ol
        className="session-history-list"
        aria-label={
          chronological
            ? 'Completed exercises, oldest first'
            : mistakes
              ? 'Mistakes, newest first'
              : 'Completed exercises, newest first'
        }
      >
        {(chronological ? entries : [...entries].reverse()).map((item) => (
          <li key={item.key} value={item.number}>
            <button
              type="button"
              className="session-history-row"
              data-retry={(item.kind === 'exercise' && item.attemptType === 'Retry') || undefined}
              onClick={() => setSelected(item.key)}
            >
              <span className="session-history-number">{item.number}.</span>
              <span className="session-history-word" lang="ja">
                {item.kind === 'introduction'
                  ? item.word.japanese
                  : item.words.map((word) => word.japanese).join('・')}
              </span>
              <span className="session-history-meta">
                <span>{item.exercise}</span>
                <Outcome outcome={item.outcome} />
                {item.kind === 'exercise' &&
                  item.attemptType &&
                  (item.attemptType === 'Retry' ? (
                    <RetryStatus />
                  ) : (
                    <span className="session-history-tag">{item.attemptType}</span>
                  ))}
              </span>
            </button>
          </li>
        ))}
      </ol>
    </>
  );
}

function Outcome({ outcome }: { outcome: HistoryOutcome }) {
  return <span className={`session-history-outcome tone-${outcome.tone}`}>{outcome.label}</span>;
}

function HistoryDetail({
  entry,
  back,
  onBack,
}: {
  entry: HistoryEntry;
  back: string;
  onBack: () => void;
}) {
  return (
    <div className="session-history-detail stack">
      <Button variant="ghost" className="session-history-back" onClick={onBack} autoFocus>
        <ChevronLeft size={17} aria-hidden="true" /> {back}
      </Button>
      <div className="session-history-heading">
        <h3>
          {entry.number}. {entry.exercise}
        </h3>
        <Outcome outcome={entry.outcome} />
        {entry.kind === 'exercise' &&
          entry.attemptType &&
          (entry.attemptType === 'Retry' ? (
            <RetryStatus />
          ) : (
            <span className="session-history-tag">{entry.attemptType}</span>
          ))}
      </div>
      {entry.kind === 'introduction' ? (
        <IntroductionDetail word={entry.word} />
      ) : entry.pairs ? (
        <MatchingDetail entry={entry} />
      ) : (
        <ExerciseDetail entry={entry} />
      )}
    </div>
  );
}

function IntroductionDetail({ word }: { word: Word }) {
  const example = useLiveQuery(
    async () =>
      exampleFor(word, await db.examples.where('vocabularyIds').equals(word.id).toArray()),
    [word.id],
  );
  return (
    <div className="session-history-feedback">
      <p className="session-history-prompt" lang="ja">
        {word.japanese}
      </p>
      <VocabularyFeedback word={word} example={example} prompt={word.japanese} readOnly />
    </div>
  );
}

const englishAnswer = ['ja-en-type', 'ja-en-choice', 'context-meaning', 'matching'];

function ExerciseDetail({ entry }: { entry: SessionHistoryEntry }) {
  const attempt = entry.attempts[0];
  const word =
    entry.question.targets.find((target) => target.id === attempt.vocabularyId) ?? entry.words[0];
  const question = useShownQuestion(entry.question, word);
  const contextual = ['context-meaning', 'sentence-completion', 'sentence-choice'].includes(
    question.exercise,
  );
  const english =
    question.exercise === 'word-building' ||
    question.exercise.startsWith('en-') ||
    (question.exercise === 'mental' && question.recallDirection === 'production');
  const answered =
    attempt.result !== 'revealed' &&
    attempt.result !== 'skipped' &&
    !attempt.assessment &&
    attempt.known === undefined;
  const translation =
    contextual && question.contextualVariant !== 'japanese-only'
      ? question.example?.translation
      : undefined;
  return (
    <>
      <dl className="session-history-facts">
        <div>
          <dt>Question</dt>
          <dd>
            <span className="session-history-prompt" lang={english ? 'en' : 'ja'}>
              {question.prompt}
            </span>
            {translation && <span className="muted">{translation}</span>}
          </dd>
        </div>
        {answered && (
          <div>
            <dt>Your answer</dt>
            <dd lang={englishAnswer.includes(question.exercise) ? 'en' : 'ja'}>
              <ReviewedAnswer question={question} attempt={attempt} />
            </dd>
          </div>
        )}
        {attempt.assessment && (
          <div>
            <dt>Your rating</dt>
            <dd>{attemptOutcome(attempt).label}</dd>
          </div>
        )}
        {attempt.known === undefined && attempt.exercise !== 'introduction' && (
          <div>
            <dt>Expected answer</dt>
            <dd>{attempt.expected.join(' / ')}</dd>
          </div>
        )}
      </dl>
      <div
        className={`feedback session-history-feedback feedback-${attempt.assessment ? 'self-assessed' : attempt.result}`}
      >
        <strong>{entry.outcome.label}</strong>
        <VocabularyFeedback
          word={word}
          example={question.example}
          exampleCaption={exampleCaption(question, word, question.example)}
          otherMeanings={question.otherMeanings}
          contextual={contextual}
          prompt={question.prompt}
          expected={attempt.expected}
          readOnly
        />
      </div>
    </>
  );
}

function MatchingDetail({ entry }: { entry: SessionHistoryEntry }) {
  return (
    <ul className="session-history-pairs">
      {entry.pairs!.map(({ word, first, support }) => (
        <li key={word.id}>
          <span lang="ja">{word.japanese}</span>
          <span>{word.meanings.join(' / ')}</span>
          {support ? (
            <span className="muted">Not scored</span>
          ) : first ? (
            <span className={`session-history-outcome tone-${attemptOutcome(first).tone}`}>
              {first.result === 'incorrect'
                ? `Incorrect: ${first.answer}`
                : attemptOutcome(first).label}
            </span>
          ) : (
            <span className="muted">Not answered</span>
          )}
        </li>
      ))}
    </ul>
  );
}
