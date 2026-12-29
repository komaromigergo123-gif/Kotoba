import { Back } from '../components/Back';
import { timingSummary } from './examTiming';
import { readExamDrafts, draftOutcome } from './examDrafts';
import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ArrowLeft,
  CircleCheck,
  Flag,
  ListChecks,
  RotateCcw,
  Target,
  TriangleAlert,
} from 'lucide-react';
import { useApp, useAttemptHistory } from '../app/context';
import { effectiveDifficulty, objectiveEvidence } from '../analytics/metrics';
import { DifficultWordsList } from '../progression/DifficultWords';
import { ActionDialog, Button, ButtonLink } from '../components/ui';
import { db } from '../db/database';
import type { Pack, Session } from '../domain/models';
import { sessionHref } from '../guided/activity';
import { usePackLaunch } from '../guided/PackLaunch';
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
import { practiceExamMistakes } from './engine';
import { AnswerCards, ExamBreakdown, answerRows, examBreakdown, mistakeRows } from './ExamAnswers';
import { examMistakePlan } from './examMistakes';
import { ShortcutKey } from './ShortcutKey';
import { useShortcuts } from './shortcuts';

export function ExamResults({
  session,
  pack,
  historical = false,
  fromOverview = false,
}: {
  session: Session;
  pack?: Pack;
  historical?: boolean;
  /** Read-only history opened from Overview returns there (v0.16.0, PD-09). */
  fromOverview?: boolean;
}) {
  const { examples, sessions, settings, words, credits } = useApp();
  const attempts = useAttemptHistory();
  const { attemptsBySession, metrics } = attempts;
  const { busy, conflictDialog, switchActivity } = usePackLaunch();
  const [offset, setOffset] = useState(0);
  const savedAnswers = attemptsBySession.get(session.id) ?? [];
  const official = session.officialExam;
  // A second tab may have had a divergent unsaved edit when submission won.
  const [conflicts] = useState(() =>
    !historical && session.exam?.timing?.state === 'finished'
      ? readExamDrafts(session.id).filter(
          (d) => draftOutcome(d, session.exam?.responses[d.questionId]) !== 'same',
        )
      : [],
  );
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
  const inProgress = session.status === 'active';
  const label = official
    ? officialExamStatus(status, inProgress)
    : inProgress
      ? 'Exam in progress'
      : status.complete
        ? 'Exam completed'
        : 'Submitted incomplete';
  const passed = !!official && examPassed(status);
  const answers = useMemo(() => answerRows(session, savedAnswers), [session, savedAnswers]);
  // Saved responses without an attempt: only an outdated client finishing the exam leaves these.
  const unscored = Object.keys(session.exam?.responses ?? {}).filter(
    (id) => session.status === 'completed' && !savedAnswers.some((a) => a.questionId === id),
  ).length;
  const mistakes = mistakeRows(answers);
  const missed = historical
    ? undefined
    : examMistakePlan(session, savedAnswers, words, examples, settings.config, offset);
  const tested = new Set(answers.filter(({ attempt }) => attempt).map(({ word }) => word.id)).size;
  const timing = useLiveQuery(
    () => db.studyTime.where('sessionId').equals(session.id).toArray(),
    [session.id],
  );
  const time = timing?.length ? formatStudyTime(sumStudyTime(timing)) : 'Not recorded';
  // Only the official Final exam can be retaken; the unofficial Practice exam was removed in
  // v0.15.0 (PA-17) and its earlier results stay readable here.
  const stage =
    !historical && official && pack
      ? packProgression(
          pack.id,
          members,
          learning,
          sessions,
          attempts,
          examples,
          attemptsBySession,
          credits,
        )
      : undefined;
  const canRetake = !!stage?.unlocked;
  // After a pass the words still worth work are offered, never required (14A).
  const weak =
    passed && !historical
      ? members.filter((word) => effectiveDifficulty(word, metrics.get(word.id)))
      : [];
  const date = session.endedAt ?? session.startedAt;
  // A new final exam opens its entrance first, which shows the generated plan (D14).
  const retake = () => {
    if (official && stage)
      switchActivity('exam', async () => examEntranceHref(official.packId), official.packId);
  };
  useShortcuts({ repeat: canRetake && !busy ? retake : undefined });
  return (
    <div className="exam-results stack">
      <Back parent={pack ? `/packs/${pack.id}/overview?tab=exams` : '/practice'} />
      <header className="page-heading">
        <h1>{official ? 'Final exam results' : 'Practice exam results'}</h1>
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
              <span
                className="exam-grade"
                data-grade={status.grade}
                aria-label={`Grade ${status.grade}`}
              >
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
          {official && !inProgress && <p>{timingSummary(session.exam?.timing)}</p>}
          {official && (
            <p className="exam-pack-name">
              {pack?.name ?? 'Removed pack'} ·{' '}
              <time dateTime={date}>{new Date(date).toLocaleDateString()}</time>
            </p>
          )}
          {history?.best?.session.id === session.id && <p className="exam-best">Personal best</p>}
          {history?.earlierBest?.session.id === session.id && (
            <p className="exam-best" data-earlier>
              Earlier best
            </p>
          )}
          {passed && currentContents && (
            <p className="exam-pack-learned result-correct">Pack learned</p>
          )}
          {official && pack && !currentContents && (
            <p className="muted">Pack vocabulary has changed</p>
          )}
          {official && !currentOfficialExam(session) && (
            <p className="muted">Earlier exam format</p>
          )}
          {conflicts.map((d) => (
            <p key={d.key} role="alert">
              A different draft for question{' '}
              {session.questions.findIndex((q) => q.id === d.questionId) + 1} was not scored:{' '}
              {d.response?.answer || 'cleared answer'}.
            </p>
          ))}
          {unscored > 0 && (
            <p className="muted">
              An earlier version of Kotoba finished this exam; {unscored} saved{' '}
              {unscored === 1 ? 'answer was' : 'answers were'} not scored.
            </p>
          )}
        </div>
        <dl className="exam-metrics">
          {!selfAssessed && (
            <>
              <Metric label="Correct" value={status.correct} tone="correct" />
              <Metric label="Incorrect" value={status.incorrect} tone="incorrect" />
            </>
          )}
          {/* Each Final exam question is one word, so Words tested repeats the total (PA-27). */}
          {!official && <Metric label="Words tested" value={tested} />}
          <Metric label="Study time" value={time} />
          {status.skipped > 0 && <Metric label="Skipped" value={status.skipped} />}
          {status.unanswered > 0 && <Metric label="Unanswered" value={status.unanswered} />}
        </dl>
        <div className="exam-result-actions">
          {pack && fromOverview ? (
            <ButtonLink to={`/packs/${pack.id}/overview?tab=exams`}>
              <ArrowLeft size={17} /> Return to Overview
            </ButtonLink>
          ) : (
            <ButtonLink to={pack ? `/packs/${pack.id}` : official ? '/packs' : '/practice'}>
              <ArrowLeft size={17} />{' '}
              {pack ? 'Return to pack' : official ? 'Return to Packs' : 'Return to Practice'}
            </ButtonLink>
          )}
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
          {weak.length > 0 && (
            <ActionDialog
              title="Weak words"
              label={
                <>
                  <Flag size={17} aria-hidden="true" /> Weak words ({weak.length})
                </>
              }
              className="difficult-list-dialog"
            >
              {() => <DifficultWordsList words={weak} metrics={metrics} />}
            </ActionDialog>
          )}
          {!!missed?.total && (
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() =>
                switchActivity('mistakes', async () =>
                  sessionHref(await practiceExamMistakes(session.id, offset)),
                )
              }
            >
              <Target size={17} /> Practice mistakes
            </Button>
          )}
          {canRetake && (
            <Button variant="secondary" data-practice-primary disabled={busy} onClick={retake}>
              <RotateCcw size={17} /> Retake exam <ShortcutKey action="repeat" active={!busy} />
            </Button>
          )}
        </div>
        {!mistakes.length && (
          <p className="muted exam-no-mistakes">
            {tested ? 'No mistakes recorded.' : 'No answers recorded.'}
          </p>
        )}
        {missed && missed.total > missed.size && (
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
          {() => (
            <ExamHistory
              history={previous}
              best={history?.best?.session.id}
              earlierBest={history?.earlierBest?.session.id}
              from={fromOverview ? 'overview' : undefined}
            />
          )}
        </ActionDialog>
      )}
      {conflictDialog}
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
