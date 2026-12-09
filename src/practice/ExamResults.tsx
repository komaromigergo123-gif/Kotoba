import { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowLeft, CircleCheck, ListChecks, RotateCcw, Target, TriangleAlert } from 'lucide-react';
import { useApp, useAttemptHistory } from '../app/context';
import { objectiveEvidence } from '../analytics/metrics';
import { ActionDialog, Button, ButtonLink } from '../components/ui';
import { db } from '../db/database';
import type { Pack, Session } from '../domain/models';
import { sessionHref } from '../guided/activity';
import { packProgression } from '../guided/progression';
import { examEntranceHref } from '../guided/continuePack';
import { officialExamStatus, packExamHistory } from '../progression/examHistory';
import { ExamHistory } from '../progression/PackProgress';
import {
  currentExamContents,
  currentOfficialExam,
  examPassed,
  examResult,
  formatScore,
} from '../progression/policy';
import { formatStudyTime, sumStudyTime } from '../study/ledger';
import { practiceExamMistakes, startSession } from './engine';
import { AnswerCards, answerRows, examBreakdown, mistakeRows } from './ExamAnswers';
import { examMistakePlan } from './examMistakes';
import { ShortcutKey } from './ShortcutKey';
import { useShortcuts } from './shortcuts';

export function ExamResults({
  session,
  blocked,
  pack,
}: {
  session: Session;
  blocked: boolean;
  pack?: Pack;
}) {
  const { examples, run, sessions, settings, words } = useApp();
  const { attempts, attemptsBySession } = useAttemptHistory();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const launching = useRef(false);
  const [offset, setOffset] = useState(0);
  const savedAnswers = attemptsBySession.get(session.id) ?? [];
  const official = session.officialExam;
  const members = useMemo(
    () => (pack ? words.filter((word) => !word.archived && word.packIds.includes(pack.id)) : []),
    [pack, words],
  );
  const learning = useLiveQuery(() => pack && db.packLearning.get(pack.id), [pack?.id]);
  const history =
    official && packExamHistory(official.packId, members, examples, sessions, attemptsBySession);
  const currentContents =
    !!pack && !!official && currentExamContents(official.contents, members, examples);
  const previous = history
    ? history.history.filter((entry) => entry.session.id !== session.id)
    : [];
  const status = examResult(session, savedAnswers);
  const total = status.correct + status.incorrect + status.skipped + status.unanswered;
  const selfAssessed =
    session.config.assessmentKind === 'self-assessed' ||
    session.questions.every(
      (question) => question.exercise === 'mental' || question.exercise === 'introduction',
    );
  const checked = objectiveEvidence(savedAnswers);
  const showScore = !selfAssessed && (!!official || checked.length > 0);
  const label = official
    ? officialExamStatus(status)
    : status.complete
      ? 'Exam completed'
      : 'Exam unfinished';
  const passed = !!official && examPassed(status);
  const answers = useMemo(() => answerRows(session, savedAnswers), [session, savedAnswers]);
  const mistakes = mistakeRows(answers);
  const missed = examMistakePlan(session, savedAnswers, words, examples, settings.config, offset);
  const tested = new Set(answers.filter(({ attempt }) => attempt).map(({ word }) => word.id)).size;
  const timing = useLiveQuery(
    () => db.studyTime.where('sessionId').equals(session.id).toArray(),
    [session.id],
  );
  const time = timing?.length ? formatStudyTime(sumStudyTime(timing)) : 'Not recorded';
  const canRetake =
    !blocked &&
    (!official ||
      (!!pack &&
        packProgression(pack.id, members, learning, sessions, attempts, examples, attemptsBySession)
          .unlocked));
  const launch = async (action: () => Promise<Session>) => {
    if (launching.current) return false;
    launching.current = true;
    setBusy(true);
    try {
      const next = await run(action);
      if (next) navigate(sessionHref(next));
      return !!next;
    } finally {
      launching.current = false;
      setBusy(false);
    }
  };
  // A new final exam opens its entrance first, which shows the generated plan (D14).
  const retake = () =>
    official
      ? navigate(examEntranceHref(official.packId))
      : launch(() => startSession(session.config));
  useShortcuts({ repeat: canRetake && !busy ? () => void retake() : undefined });
  return (
    <div className="exam-results stack">
      <header className="page-heading">
        <h1>{official ? 'Final exam results' : 'Exam results'}</h1>
      </header>
      <section className="exam-summary panel" aria-label="Exam summary">
        <div className="exam-summary-score">
          <h2
            className={
              passed
                ? 'result-correct'
                : official && status.complete
                  ? 'result-incorrect'
                  : undefined
            }
          >
            {passed && <CircleCheck size={23} aria-hidden="true" />} {label}
          </h2>
          {showScore && (
            <div className="exam-score-line">
              <span className="exam-grade" aria-label={`Grade ${status.grade}`}>
                {status.grade}
              </span>
              <div>
                <strong>
                  {formatScore(status.score)}
                  <span>%</span>
                </strong>
                <span className="exam-score-total">
                  {status.correct} / {total} correct
                </span>
              </div>
            </div>
          )}
          {official && <p className="exam-pack-name">{pack?.name ?? 'Removed pack'}</p>}
          {passed && currentContents && (
            <p className="exam-pack-learned result-correct">Pack learned</p>
          )}
          {official && pack && !currentContents && (
            <p className="muted">Pack vocabulary has changed</p>
          )}
          {official && !currentOfficialExam(session) && (
            <p className="muted">Earlier exam format</p>
          )}
        </div>
        <dl className="exam-metrics">
          {!selfAssessed && (
            <>
              <Metric label="Correct" value={status.correct} tone="correct" />
              <Metric label="Incorrect" value={status.incorrect} tone="incorrect" />
            </>
          )}
          <Metric label="Words tested" value={tested} />
          <Metric label="Study time" value={time} />
          {status.skipped > 0 && <Metric label="Skipped" value={status.skipped} />}
          {status.unanswered > 0 && <Metric label="Unanswered" value={status.unanswered} />}
        </dl>
        <div className="exam-result-actions">
          <ButtonLink to={pack ? `/packs/${pack.id}` : official ? '/packs' : '/practice'}>
            <ArrowLeft size={17} />{' '}
            {pack ? 'Return to pack' : official ? 'Return to Packs' : 'Return to Practice'}
          </ButtonLink>
          {mistakes.length > 0 && (
            <ActionDialog
              title="Mistakes"
              label={
                <>
                  <TriangleAlert size={17} aria-hidden="true" /> Review mistakes
                </>
              }
            >
              {() => <AnswerCards rows={mistakes} />}
            </ActionDialog>
          )}
          <ActionDialog
            title="All answers"
            label={
              <>
                <ListChecks size={17} aria-hidden="true" /> Review all answers
              </>
            }
          >
            {() => <AnswerCards rows={answers} />}
          </ActionDialog>
          {!blocked && !!missed.total && (
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => void launch(() => practiceExamMistakes(session.id, offset))}
            >
              <Target size={17} /> Practice mistakes
            </Button>
          )}
          {canRetake && (
            <Button
              variant="secondary"
              data-practice-primary
              disabled={busy}
              onClick={() => void retake()}
            >
              <RotateCcw size={17} /> Retake exam <ShortcutKey action="repeat" active={!busy} />
            </Button>
          )}
        </div>
        {!mistakes.length && (
          <p className="muted exam-no-mistakes">
            {tested ? 'No mistakes recorded.' : 'No answers recorded.'}
          </p>
        )}
        {!blocked && missed.total > missed.size && (
          <nav className="exam-batches inline" aria-label="Mistake practice batches">
            <span>
              Mistakes {Math.min(offset + 1, missed.total)}–
              {Math.min(offset + missed.size, missed.total)} of {missed.total}
            </span>
            <Button
              variant="ghost"
              disabled={busy || offset === 0}
              onClick={() => setOffset(offset - missed.size)}
            >
              Previous batch
            </Button>
            <Button
              variant="ghost"
              disabled={busy || offset + missed.size >= missed.total}
              onClick={() => setOffset(offset + missed.size)}
            >
              Next batch
            </Button>
          </nav>
        )}
      </section>
      {!selfAssessed && (
        <ExamBreakdown
          official={!!official}
          rows={examBreakdown(session, savedAnswers)}
          title={session.exam ? 'Results by section' : 'Performance by exercise'}
        />
      )}
      {!!previous.length && (
        <ActionDialog title="Previous exam results">
          {() => <ExamHistory history={previous} best={history?.best?.session.id} />}
        </ActionDialog>
      )}
    </div>
  );
}

function Metric({ label, value, tone }: { label: string; value: string | number; tone?: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd className={tone ? `result-${tone}` : undefined}>{value}</dd>
    </div>
  );
}

/** One bar per section (or exercise, for earlier exams): correct of total with its percentage. */
export function ExamBreakdown({
  rows,
  title,
  official,
}: {
  rows: ReturnType<typeof examBreakdown>;
  title: string;
  /** Custom exams leave a group with no checked answer unassessed, as their score does. */
  official: boolean;
}) {
  return (
    <section className="panel exam-performance stack">
      <h2>{title}</h2>
      {rows.map((row) => {
        const assessed = official || row.correct + row.incorrect > 0;
        return (
          <div className="exam-performance-row" key={row.key}>
            <div className="exam-performance-label">
              <strong>{row.name}</strong>
              <span className="exam-performance-metric">
                {assessed && (
                  <small>
                    {row.correct}/{row.total} correct
                  </small>
                )}{' '}
                <b>{assessed ? `${formatScore(row.score)}%` : 'Not assessed'}</b>
              </span>
            </div>
            {assessed && <progress aria-label={row.name} value={row.correct} max={row.total} />}
            {(row.skipped > 0 || row.unanswered > 0) && (
              <small className="muted">
                {[
                  row.skipped > 0 && `${row.skipped} skipped`,
                  row.unanswered > 0 && `${row.unanswered} unanswered`,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </small>
            )}
          </div>
        );
      })}
    </section>
  );
}
