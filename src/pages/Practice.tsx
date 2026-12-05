import { continuePack } from '../guided/continuePack';
import { packProgression, preparationPercent } from '../guided/progression';
import { ActivityCard } from '../components/LearningSummary';
import { PracticeSetup, setupTitles, type Setup } from '../practice/PracticeSetup';
import { quickPractice } from '../practice/quickPractice';
import { ShortcutKey } from '../practice/ShortcutKey';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/database';
import { useShortcuts } from '../practice/shortcuts';
import { examResult, packPreparation, WORD_BUILDING_EXAM } from '../progression/policy';
import { VocabularyFeedback } from '../practice/VocabularyFeedback';
import { UndoButton } from '../practice/UndoButton';
import { undoScope, undoAllowed } from '../practice/undo';
import { PronunciationButton } from '../pronunciation/Pronunciation';
import { useEffect, useState, useMemo } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { BookOpen, ClipboardCheck, Play, RotateCcw, Settings2, Target } from 'lucide-react';
import { useApp } from '../app/context';
import { Button, Empty, ActionDialog } from '../components/ui';
import { type Config, type Session, type Attempt } from '../domain/models';
import { WordProgress } from '../progression/WordProgress';
import { formatStudyTime, sumStudyTime } from '../study/ledger';
import { registry } from '../practice/exercises';
import { startSession, selectPool } from '../practice/engine';
import { percent, summarize, outcomeLabel } from '../analytics/metrics';
import { packSessionId, sessionHref } from '../guided/activity';
import { ActiveSession } from '../practice/ActiveSession';
import { AssessmentComparison } from '../components/AssessmentComparison';
export function PracticePage() {
  const { sessions, settings, packs, attempts, words, examples, run } = useApp();
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  const initialPack = params.get('pack') ?? undefined;
  const requestedSetup = params.get('activity');
  const [setup, setSetup] = useState<Setup | undefined>(() =>
    requestedSetup && Object.hasOwn(setupTitles, requestedSetup)
      ? (requestedSetup as Setup)
      : initialPack
        ? 'custom'
        : undefined,
  );
  const [busy, setBusy] = useState(false);
  const requestedId = params.get('session');
  // Navigation can precede the app-wide session subscription's next update.
  const requested = useLiveQuery(
    async () => ({
      id: requestedId,
      session: requestedId ? await db.sessions.get(requestedId) : undefined,
    }),
    [requestedId],
  );
  const interrupted = sessions.find((s) => s.status === 'active' && !s.guided);
  const session =
    sessions.find((s) => s.id === requestedId) ??
    (requested?.id === requestedId ? requested.session : undefined) ??
    (!requestedId && !params.has('paused') && interrupted && !packSessionId(interrupted)
      ? interrupted
      : undefined);
  const [error, setError] = useState('');
  const sessionPackId = session && packSessionId(session);
  const journey = useLiveQuery(
    () => (sessionPackId ? db.packLearning.get(sessionPackId) : undefined),
    [sessionPackId],
  );
  const activeId = session?.status === 'active' && !session.guided ? session.id : undefined;
  useEffect(() => {
    if (!activeId) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [activeId]);
  async function launch(next: Config) {
    setBusy(true);
    setError('');
    try {
      const s = await startSession(next);
      navigate(sessionHref(s));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not start session');
    } finally {
      setBusy(false);
    }
  }
  if (requestedId && !session && requested?.id !== requestedId) return <p>Opening session…</p>;
  if (session) {
    const href = sessionHref(session);
    if (location.pathname + location.search !== href) return <Navigate to={href} replace />;
    if (session.status === 'active') return <ActiveSession key={session.id} session={session} />;

    const packId = packSessionId(session);
    const pack = packs.find((p) => p.id === packId);
    const members = pack ? words.filter((w) => !w.archived && w.packIds.includes(pack.id)) : [];
    const packPractice =
      members.length && (!session.config.mode || session.config.mode === 'practice');
    const preparation = packPractice
      ? packPreparation(members, attempts, examples, session.id)
      : undefined;
    const stage = pack && packProgression(pack.id, members, journey, sessions, attempts, examples);
    const difficultConfig: Config = {
      ...quickPractice(settings.config),
      packIds: pack ? [pack.id] : session.config.packIds,
      wordIds: pack ? undefined : session.config.wordIds,
      packActivity: pack ? 'difficult' : undefined,
      introducedOnly: !!pack || undefined,
      mode: 'practice',
      selection: 'weak',
      unlimited: false,
    };
    const back = pack ? `/packs/${pack.id}` : packId ? '/packs' : '/practice';
    async function restart() {
      if (pack) navigate(await continuePack(pack.id));
      else navigate(sessionHref(await startSession(session!.config)));
    }
    return (
      <Results
        key={session.id}
        session={session}
        attempts={attempts.filter((a) => a.sessionId === session.id)}
        preparation={preparation}
        back={back}
        canRestart={
          !interrupted &&
          (!packId || !!pack) &&
          stage?.next !== 'empty' &&
          (pack ||
            session.config.selection !== 'weak' ||
            selectPool(words, attempts, session.config).length > 0)
            ? true
            : false
        }
        continuation={stage?.action}
        onNew={() => run(restart)}
        onDifficult={
          !interrupted &&
          (!packId || (pack && !stage?.pending.length)) &&
          selectPool(words, attempts, difficultConfig).length
            ? () => run(async () => navigate(sessionHref(await startSession(difficultConfig))))
            : undefined
        }
      />
    );
  }
  if (location.pathname.startsWith('/packs/'))
    return <Navigate to={location.pathname.replace(/\/session$/, '')} replace />;
  const quick = quickPractice(settings.config);
  const scope = quick.packIds.length
    ? packs
        .filter((pack) => quick.packIds.includes(pack.id))
        .map(({ name }) => name)
        .join(', ') || 'Unavailable packs'
    : 'All vocabulary';
  const exerciseDescription =
    quick.exercises.length === 1 ? registry[quick.exercises[0]].name : 'Mixed exercises';
  const activeWords = words.filter((word) => !word.archived);
  function open(activity?: Setup) {
    setError('');
    setSetup(activity);
  }
  return (
    <div className="dashboard stack">
      <div className="page-heading">
        <h1>Practice</h1>
      </div>
      <section className="learning-hero stack">
        <h2>Quick practice</h2>
        <p>
          {' '}
          {exerciseDescription} · {scope} ·{' '}
          {quick.unlimited ? 'Unlimited' : `${quick.count} questions`}
        </p>
        <div className="inline">
          {interrupted ? (
            <Link className="btn btn-primary" to={sessionHref(interrupted)}>
              {packSessionId(interrupted) ? 'Resume interrupted pack' : 'Resume practice'}
            </Link>
          ) : (
            <Button
              disabled={busy || !selectPool(words, attempts, quick).length}
              onClick={() => void launch(quick)}
            >
              <Play size={17} /> Start practice
            </Button>
          )}
          <Button variant="ghost" onClick={() => open('preferences')}>
            <Settings2 size={17} /> Preferences
          </Button>
        </div>
        {!setup && error && <p role="alert">{error}</p>}
      </section>
      <section className="stack">
        <h2>Activities</h2>
        <div className="activity-grid">
          {(
            [
              ['difficult', Target, 'Practice words that need more work'],
              ['custom', Settings2, 'Choose vocabulary and exercises'],
              ['exam', ClipboardCheck, 'Check your recall'],
              ['review', BookOpen, 'Review meanings and mark familiarity'],
            ] as const
          ).map(([id, Icon, description]) => (
            <ActivityCard
              key={id}
              title={setupTitles[id]}
              summary={description}
              icon={<Icon size={20} />}
            >
              <Button variant="secondary" disabled={!activeWords.length} onClick={() => open(id)}>
                {id === 'review' ? 'Choose words' : 'Set up'}
              </Button>
            </ActivityCard>
          ))}
        </div>
      </section>
      {setup && (
        <PracticeSetup
          key={setup}
          activity={setup}
          initialPack={setup === 'preferences' ? undefined : initialPack}
          interrupted={!!interrupted}
          busy={busy}
          error={error}
          onClose={() => open()}
          onLaunch={(config) => void launch(config)}
          onSave={(config) =>
            void run(async () => {
              await db.settings.update('user', { config });
              open();
            })
          }
        />
      )}
    </div>
  );
}
function Results({
  session,
  attempts,
  preparation,
  back,
  canRestart,
  continuation,
  onNew,
  onDifficult,
}: {
  session: Session;
  attempts: Attempt[];
  preparation?: ReturnType<typeof packPreparation>;
  back: string;
  canRestart: boolean;
  continuation?: string;
  onNew: () => Promise<unknown>;
  onDifficult?: () => Promise<unknown>;
}) {
  const m = summarize(attempts);
  const sessionGain = preparation?.sessionGain ?? 0;
  const time = useLiveQuery(
    () => db.studyTime.where('sessionId').equals(session.id).toArray(),
    [session.id],
  );
  const studyTime = time?.length ? formatStudyTime(sumStudyTime(time)) : 'Not recorded';
  const exam = session.config.mode && session.config.mode !== 'practice';
  const result = exam ? examResult(session, attempts) : undefined;
  const [busy, setBusy] = useState(false);
  const start = async (action: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    try {
      await action();
    } finally {
      setBusy(false);
    }
  };
  useShortcuts({ repeat: canRestart && !busy ? () => void start(onNew) : undefined });
  return (
    <>
      <div className="results-heading">
        <h1>Session results</h1>
      </div>
      {result ? (
        <section className="panel">
          <h2>{session.officialExam ? 'Final pack exam' : 'Exam'}</h2>
          {session.officialExam && session.officialExam.configuration !== WORD_BUILDING_EXAM && (
            <p className="muted">Earlier exam format</p>
          )}
          <strong>
            {m.objectiveTotal || session.officialExam
              ? `${result.score.toFixed(1)}% · Grade ${result.grade}`
              : 'Not assessed'}
          </strong>
          {(m.objectiveTotal > 0 || session.officialExam) && (
            <p>
              {result.correct} correct · {result.incorrect} incorrect · {result.unanswered}{' '}
              unanswered
            </p>
          )}
          <p>
            {!result.complete
              ? 'Incomplete submission'
              : session.officialExam && result.score >= 90
                ? 'Pack learned for these contents'
                : 'Completed'}
          </p>
          <p>
            <strong>Study time</strong> · {studyTime}
          </p>
        </section>
      ) : (
        <div className="metrics-grid results-metrics">
          <div>
            <span>Accuracy</span>
            <strong>{m.accuracy === null ? 'Not assessed' : percent(m.accuracy)}</strong>
          </div>
          <div>
            <span>Words practiced</span>
            <strong>
              {
                new Set(attempts.filter((a) => !a.preparationSupport).map((a) => a.vocabularyId))
                  .size
              }
            </strong>
          </div>
          {preparation !== undefined && (
            <div>
              <span>Exam preparation</span>
              <strong>{preparationPercent(preparation.percent)}</strong>
              <small className={sessionGain > 0 ? 'result-correct' : undefined}>
                {sessionGain > 0 ? '+' : ''}
                {sessionGain.toLocaleString(undefined, { maximumFractionDigits: 2 })}% this session
              </small>
            </div>
          )}
          <div>
            <span>Study time</span>
            <strong>{studyTime}</strong>
          </div>
        </div>
      )}
      <div className="results-actions">
        <Button
          data-practice-primary
          disabled={!canRestart || busy}
          onClick={() => void start(onNew)}
        >
          <RotateCcw size={16} />
          {continuation ?? (exam ? 'Retake exam' : 'New session')}{' '}
          <ShortcutKey action="repeat" active={canRestart && !busy} />
        </Button>
        <Button
          variant="secondary"
          disabled={!onDifficult || busy}
          onClick={() => onDifficult && void start(onDifficult)}
        >
          Practice difficult words
        </Button>
        <Link className="btn btn-ghost" to={back}>
          {back.startsWith('/packs') ? 'Return to pack' : 'Return to Practice'}
        </Link>
        {undoAllowed(session) && <UndoButton scope={undoScope(session)} />}
      </div>
      {!!preparation?.wordProgress.length && <WordProgress entries={preparation.wordProgress} />}
      {session.config.mode === 'assessment' && (
        <AssessmentComparison session={session} attempts={attempts} />
      )}
    </>
  );
}
export function AttemptReview({ attempts }: { attempts: Attempt[] }) {
  const { sessions } = useApp();
  const questionSnapshots = useMemo(
    () => new Map(sessions.flatMap((s) => s.questions.map((q) => [q.id, q] as const))),
    [sessions],
  );
  const [page, setPage] = useState(0);
  const currentPage = Math.min(page, Math.max(0, Math.ceil(attempts.length / 50) - 1));
  return attempts.length ? (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            <th>Outcome & vocabulary</th>
            <th>Your answer</th>
            <th>Evidence</th>
          </tr>
        </thead>
        <tbody>
          {attempts.slice(currentPage * 50, (currentPage + 1) * 50).map((a) => {
            const snapshot = questionSnapshots.get(a.questionId);
            const word = snapshot?.targets.find((word) => word.id === a.vocabularyId);
            return (
              <tr key={a.id}>
                <td>
                  <strong className={`result-${a.assessment ? 'self-assessed' : a.result}`}>
                    {outcomeLabel(a)}
                  </strong>
                  {word ? (
                    <VocabularyFeedback
                      word={word}
                      wordAudio={
                        <PronunciationButton
                          text={a.targetReading ?? (word.reading || word.japanese)}
                          source={{ text: word.japanese, reading: a.targetReading ?? word.reading }}
                        />
                      }
                      example={snapshot?.example}
                      contextual={[
                        'context-meaning',
                        'sentence-completion',
                        'sentence-choice',
                      ].includes(a.exercise)}
                      expected={a.expected}
                      sentenceAudio={
                        snapshot?.example && (
                          <PronunciationButton
                            text={snapshot.example.japanese}
                            label="Pronounce sentence"
                          />
                        )
                      }
                    />
                  ) : (
                    <p>{a.expected.join(' / ')}</p>
                  )}
                  <ActionDialog title="Question">
                    <p>{a.prompt}</p>
                    <p>{registry[a.exercise].name}</p>
                  </ActionDialog>
                </td>
                <td>{a.answer || '\u2014'}</td>
                <td>
                  {a.hint && <small>Assisted</small>}
                  {a.reveal && !a.assessment && a.phase !== 'introduction' && (
                    <small>Answer revealed</small>
                  )}
                  {a.assessment && <small>Mental recall</small>}
                  {a.readingAssisted && <small>Reading assistance</small>}
                  {a.audioAssisted && <small>Audio assistance</small>}
                  {a.contextualVariant && <small>Context: {a.contextualVariant}</small>}
                  {a.phase === 'followup' && <small>Introduction follow-up</small>}
                  {a.phase === 'corrective' && <small>Corrective retry</small>}
                  {a.equivalent && <small>Equivalent · target untested</small>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {attempts.length > 50 && (
        <div className="pagination">
          <Button disabled={!currentPage} onClick={() => setPage(currentPage - 1)}>
            Previous answers
          </Button>
          <span>
            {currentPage + 1} / {Math.ceil(attempts.length / 50)}
          </span>
          <Button
            disabled={(currentPage + 1) * 50 >= attempts.length}
            onClick={() => setPage(currentPage + 1)}
          >
            Next answers
          </Button>
        </div>
      )}
    </div>
  ) : (
    <Empty title="No answers recorded" />
  );
}
