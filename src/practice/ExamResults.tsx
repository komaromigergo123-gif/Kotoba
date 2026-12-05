import { useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowLeft, CircleCheck, RotateCcw, Target } from 'lucide-react';
import { useApp } from '../app/context';
import {
  groupAttempts,
  objectiveEvidence,
  outcomeLabel,
  percent,
  rate,
} from '../analytics/metrics';
import { ActionDialog, Button } from '../components/ui';
import { db } from '../db/database';
import type { Attempt, Pack, Question, Session } from '../domain/models';
import { sessionHref } from '../guided/activity';
import { packProgression } from '../guided/progression';
import { officialExamStatus, packExamHistory } from '../progression/examHistory';
import { ExamHistory } from '../progression/PackProgress';
import {
  currentOfficialExam,
  examResult,
  finalExamConfig,
  OFFICIAL_EXAM_MIX,
} from '../progression/policy';
import { PronunciationButton } from '../pronunciation/Pronunciation';
import { formatStudyTime, sumStudyTime } from '../study/ledger';
import { practiceExamMistakes, startSession } from './engine';
import { examMistake, examMistakePlan } from './examMistakes';
import { registry } from './exercises';
import { ShortcutKey } from './ShortcutKey';
import { useShortcuts } from './shortcuts';

type AnswerRow = { question: Question; word: Question['targets'][number]; attempt?: Attempt };
const pageSize = 8;

export function ExamResults({
  session,
  blocked,
  pack,
}: {
  session: Session;
  blocked: boolean;
  pack?: Pack;
}) {
  const { attempts, attemptsBySession, examples, run, sessions, settings, words } = useApp();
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
    official && packExamHistory(official.packId, members, sessions, attemptsBySession);
  const currentContents = !!history && !!pack && history.contents === official?.contents;
  const previous = history
    ? history.history.filter((entry) => entry.session.id !== session.id)
    : [];
  const status = examResult(session, savedAnswers);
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
  const passed = !!official && status.complete && status.score >= 90;
  const answers = useMemo(() => {
    const byTarget = new Map(
      savedAnswers.map((attempt) => [
        JSON.stringify([attempt.questionId, attempt.vocabularyId]),
        attempt,
      ]),
    );
    return session.questions.flatMap((question) =>
      question.targets.map((word) => ({
        question,
        word,
        attempt: byTarget.get(JSON.stringify([question.id, word.id])),
      })),
    );
  }, [session.questions, savedAnswers]);
  const mistakes = answers.filter(({ attempt }) => attempt && examMistake(attempt));
  const missed = examMistakePlan(session, savedAnswers, words, examples, settings.config, offset);
  const tested = new Set(answers.filter(({ attempt }) => attempt).map(({ word }) => word.id)).size;
  const skipped = answers.filter(({ attempt }) => attempt?.result === 'skipped').length;
  const unanswered = answers.filter(
    ({ attempt }) => !attempt || attempt.result === 'revealed',
  ).length;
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
  const retake = () =>
    launch(() =>
      official
        ? startSession(finalExamConfig(settings.config, official.packId, members), false, {
            packId: official.packId,
            contents: history!.contents,
          })
        : startSession(session.config),
    );
  useShortcuts({ repeat: canRetake && !busy ? () => void retake() : undefined });
  return (
    <div className="exam-results stack">
      <header className="page-heading">
        <h1>Exam results</h1>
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
              <strong>
                {status.score.toFixed(1)}
                <span>%</span>
              </strong>
              <span className="exam-grade">Grade {status.grade}</span>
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
          {skipped > 0 && <Metric label="Skipped" value={skipped} />}
          {unanswered > 0 && <Metric label="Unanswered" value={unanswered} />}
        </dl>
        <div className="exam-result-actions">
          <Link
            className="btn btn-primary"
            to={pack ? `/packs/${pack.id}` : official ? '/packs' : '/practice'}
          >
            <ArrowLeft size={17} />{' '}
            {pack ? 'Return to pack' : official ? 'Return to Packs' : 'Return to Practice'}
          </Link>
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
      {!selfAssessed && <ExercisePerformance answers={answers} attempts={savedAnswers} />}
      <section className="exam-review stack">
        <div className="exam-section-heading">
          <h2>Review mistakes</h2>
          <ActionDialog title="All answers" label="View all answers">
            {() => <AnswerCards rows={answers} />}
          </ActionDialog>
        </div>
        {mistakes.length ? (
          <AnswerCards rows={mistakes} />
        ) : (
          <p className="panel">{tested ? 'No mistakes recorded.' : 'No answers recorded.'}</p>
        )}
      </section>
      {!!previous.length && (
        <ActionDialog title="Previous exam results">
          {() => <ExamHistory history={previous} />}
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

function ExercisePerformance({ answers, attempts }: { answers: AnswerRow[]; attempts: Attempt[] }) {
  const byExercise = groupAttempts(attempts, 'exercise');
  const present = new Map<Question['exercise'], number>();
  for (const { question } of answers)
    present.set(question.exercise, (present.get(question.exercise) ?? 0) + 1);
  return (
    <section className="panel exam-performance stack">
      <h2>Performance by exercise</h2>
      {[...present]
        .filter(([id]) => id !== 'mental' && id !== 'introduction')
        .sort(([a], [b]) => {
          const order = OFFICIAL_EXAM_MIX.map(([exercise]) => exercise as string);
          return (
            (order.includes(a) ? order.indexOf(a) : order.length) -
            (order.includes(b) ? order.indexOf(b) : order.length)
          );
        })
        .map(([id, count]) => {
          const samples = byExercise.get(id) ?? [];
          const accuracy = rate(samples);
          const checked = objectiveEvidence(samples).length;
          const skipped = samples.filter((attempt) => attempt.result === 'skipped').length;
          const missing = count - samples.length;
          return (
            <div className="exam-performance-row" key={id}>
              <div className="exam-performance-label">
                <strong>{registry[id].name}</strong>
                <span className="exam-performance-metric">
                  {accuracy !== null && (
                    <small>
                      {Math.round(accuracy * checked)}/{checked} correct
                    </small>
                  )}{' '}
                  <b>{percent(accuracy)}</b>
                </span>
              </div>
              {accuracy !== null && (
                <progress aria-label={registry[id].name} value={accuracy} max={1} />
              )}
              {(skipped > 0 || missing > 0) && (
                <small className="muted">
                  {[skipped > 0 && `${skipped} skipped`, missing > 0 && `${missing} unanswered`]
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

function AnswerCards({ rows }: { rows: AnswerRow[] }) {
  const [page, setPage] = useState(0);
  const pages = Math.ceil(rows.length / pageSize);
  const current = Math.min(page, Math.max(0, pages - 1));
  if (!rows.length) return <p>No answers recorded.</p>;
  return (
    <div className="stack exam-answers">
      {rows
        .slice(current * pageSize, (current + 1) * pageSize)
        .map(({ question, word, attempt }) => {
          const type = question.exercise;
          const contextual = ['context-meaning', 'sentence-completion', 'sentence-choice'].includes(
            type,
          );
          const example = question.example;
          const outcome = attempt ? outcomeLabel(attempt) : 'Unanswered';
          const expected =
            attempt?.expected ?? (type === 'matching' ? word.meanings : question.expected);
          return (
            <article className="panel exam-answer" key={JSON.stringify([question.id, word.id])}>
              <div className="exam-answer-heading">
                <div className="inline">
                  <strong lang="ja">{word.japanese}</strong>
                  <PronunciationButton
                    text={attempt?.targetReading || word.reading || word.japanese}
                    source={{
                      text: word.japanese,
                      reading: attempt?.targetReading ?? word.reading,
                    }}
                  />
                </div>
                <div className="exam-answer-type">
                  <span>{registry[type].name}</span>
                  <span className={attempt ? `result-${attempt.result}` : 'muted'}>
                    {outcome.charAt(0).toUpperCase() + outcome.slice(1)}
                  </span>
                </div>
              </div>
              <p>{word.meanings.join(' / ')}</p>
              {contextual && (
                <div className="exam-answer-context">
                  {(!example || question.prompt !== example.japanese) && (
                    <p lang="ja">{question.prompt}</p>
                  )}
                  {example && (
                    <>
                      <div className="inline">
                        <span lang="ja">{example.japanese}</span>
                        <PronunciationButton text={example.japanese} label="Pronounce sentence" />
                      </div>
                      <p>{example.translation}</p>
                    </>
                  )}
                </div>
              )}
              {type !== 'mental' && type !== 'introduction' && (
                <dl className="exam-answer-details">
                  <div>
                    <dt>Your answer</dt>
                    <dd>{attempt?.answer || (attempt?.result === 'skipped' ? 'Skipped' : '—')}</dd>
                  </div>
                  <div>
                    <dt>Correct answer</dt>
                    <dd>{expected.join(' / ')}</dd>
                  </div>
                </dl>
              )}
            </article>
          );
        })}
      {pages > 1 && (
        <nav className="pagination" aria-label="Answer pages">
          <Button variant="secondary" disabled={!current} onClick={() => setPage(current - 1)}>
            Previous
          </Button>
          <span>
            {current + 1} / {pages}
          </span>
          <Button
            variant="secondary"
            disabled={current + 1 >= pages}
            onClick={() => setPage(current + 1)}
          >
            Next
          </Button>
        </nav>
      )}
    </div>
  );
}
