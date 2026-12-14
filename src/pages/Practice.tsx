import { continuePack } from '../guided/continuePack';
import {
  EXAM_READINESS_LABEL,
  difficultScope,
  introducedInPacks,
  packProgression,
  preparationPercent,
} from '../guided/progression';
import { ActivityCard } from '../components/LearningSummary';
import { PracticeSetup, setupTitles, type Setup } from '../practice/PracticeSetup';
import { difficultPracticeConfig, quickPractice } from '../practice/quickPractice';
import { ShortcutKey } from '../practice/ShortcutKey';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/database';
import { useShortcuts } from '../practice/shortcuts';
import { packDifficultConfig, packPreparation } from '../progression/policy';
import { UndoButton } from '../practice/UndoButton';
import { undoScope, undoAllowed } from '../practice/undo';
import { useEffect, useState } from 'react';
import { Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { BookOpen, Play, RotateCcw, Settings2, Target } from 'lucide-react';
import { useApp, useAttemptHistory } from '../app/context';
import { Button, ButtonLink } from '../components/ui';
import {
  isolatedSessionId,
  ownSessionView,
  type Config,
  type Session,
  type Attempt,
} from '../domain/models';
import { WordProgress } from '../progression/WordProgress';
import { formatStudyTime, sumStudyTime } from '../study/ledger';
import { registry } from '../practice/exercises';
import { startSession, selectPool } from '../practice/engine';
import { percent, summarize } from '../analytics/metrics';
import { packSessionId, sessionHref } from '../guided/activity';
import { ActiveSession } from '../practice/ActiveSession';
import { ReviewMistakes } from '../practice/SessionHistory';
import { ExamResults } from '../practice/ExamResults';
import { ExamSession } from '../practice/ExamSession';
import { sectionedExam } from '../practice/examSession';
import { ResultHeading, ResultMetric } from '../practice/ResultSummary';
import { NextGroupUnlock } from '../guided/NextGroupUnlock';
import { usePackLaunch } from '../guided/PackLaunch';
export function PracticePage() {
  const { sessions, settings, packs, words, examples, run } = useApp();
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
    // The Practice navigation always opens the hub; a paused session is resumed from its hero
    // (PA-01). Direct session links keep opening the session.
    sessions.find((s) => s.id === requestedId) ??
    (requested?.id === requestedId ? requested.session : undefined);
  const { attempts, attemptsBySession, metrics } = useAttemptHistory(session?.status !== 'active');
  const [error, setError] = useState('');
  const sessionPackId = session && packSessionId(session);
  const journey = useLiveQuery(
    () => (sessionPackId ? db.packLearning.get(sessionPackId) : undefined),
    [sessionPackId],
  );
  // Difficult-word practice after a session over selected packs keeps to their introductions (D10).
  const selectedPacks = session && !sessionPackId ? session.config.packIds : [];
  const selectedLearning = useLiveQuery(
    () => db.packLearning.bulkGet(selectedPacks),
    [selectedPacks.join()],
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
  const { conflictDialog, switchActivity } = usePackLaunch();
  async function launch(next: Config) {
    // A paused practice or exam is never overwritten: the interrupted-activity dialog offers
    // resume, keep paused or finish it first (PA-03); Start practice is never silently disabled.
    if (interrupted) {
      setSetup(undefined);
      switchActivity('practice', async () => sessionHref(await startSession(next)));
      return;
    }
    setBusy(true);
    setError('');
    try {
      const s = await startSession(next);
      // The setup dialog closes with the launch, so returning to the hub never reopens it.
      setSetup(undefined);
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
    if (session.status === 'active')
      return sectionedExam(session) ? (
        <ExamSession key={session.id} session={session} />
      ) : (
        <ActiveSession key={session.id} session={session} />
      );

    const packId = packSessionId(session);
    const pack = packs.find((p) => p.id === packId);
    if (session.config.mode && session.config.mode !== 'practice')
      return <ExamResults key={session.id} session={session} blocked={!!interrupted} pack={pack} />;

    const members = pack ? words.filter((w) => !w.archived && w.packIds.includes(pack.id)) : [];
    const isolated = isolatedSessionId(session.id);
    const packPractice =
      members.length && !isolated && (!session.config.mode || session.config.mode === 'practice');
    const preparation = packPractice
      ? packPreparation(members, attempts, examples, session.id)
      : undefined;
    const stage = pack && packProgression(pack.id, members, journey, sessions, attempts, examples);
    // Pack difficult-word practice is limited to introduced vocabulary at every stage (D10).
    const scope = pack ? difficultScope(journey, stage?.group?.id) : undefined;
    const difficultConfig: Config = pack
      ? packDifficultConfig(settings.config, pack.id, scope?.groupId)
      : difficultPracticeConfig(settings.config, session.config.packIds, session.config.wordIds);
    const allowed = scope
      ? scope.introduced
      : selectedPacks.length
        ? introducedInPacks(words, selectedLearning ?? [], selectedPacks)
        : undefined;
    const difficultPool = selectPool(
      allowed ? words.filter((word) => allowed.has(word.id)) : words,
      attempts,
      difficultConfig,
      metrics,
    );
    const back = pack ? `/packs/${pack.id}` : packId ? '/packs' : '/practice';
    async function restart() {
      if (pack) navigate(await continuePack(pack.id));
      else navigate(sessionHref(await startSession(session!.config)));
    }
    return (
      <Results
        key={session.id}
        session={session}
        attempts={attemptsBySession.get(session.id) ?? []}
        preparation={preparation}
        unlock={session.config.preparation && !isolated ? stage?.nextGroupUnlock : undefined}
        back={back}
        canRestart={
          !interrupted &&
          (!packId || !!pack) &&
          stage?.next !== 'empty' &&
          (pack ||
            session.config.selection !== 'weak' ||
            selectPool(words, attempts, session.config, metrics).length > 0)
            ? true
            : false
        }
        continuation={stage?.action}
        onNew={() => run(restart)}
        difficultWords={!packId || pack ? difficultPool.length : 0}
        onDifficult={
          !interrupted && (!packId || pack) && difficultPool.length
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
            <ButtonLink to={sessionHref(interrupted)}>
              {packSessionId(interrupted) ? 'Resume interrupted pack' : 'Resume practice'}
            </ButtonLink>
          ) : (
            <Button
              disabled={busy || !selectPool(words, attempts, quick, metrics).length}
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
      {conflictDialog}
      {setup && (
        <PracticeSetup
          key={setup}
          activity={setup}
          initialPack={setup === 'preferences' ? undefined : initialPack}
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
  unlock,
  back,
  canRestart,
  continuation,
  difficultWords,
  onNew,
  onDifficult,
}: {
  session: Session;
  attempts: Attempt[];
  preparation?: ReturnType<typeof packPreparation>;
  unlock?: ReturnType<typeof packProgression>['nextGroupUnlock'];
  back: string;
  canRestart: boolean;
  continuation?: string;
  difficultWords: number;
  onNew: () => Promise<unknown>;
  onDifficult?: () => Promise<unknown>;
}) {
  const isolated = isolatedSessionId(session.id);
  // Isolated attempts are this session's own accuracy, never progression evidence (D10).
  const m = summarize(isolated ? attempts.map(ownSessionView) : attempts);
  const sessionGain = preparation?.sessionGain ?? 0;
  const time = useLiveQuery(
    () => db.studyTime.where('sessionId').equals(session.id).toArray(),
    [session.id],
  );
  const studyTime = time?.length ? formatStudyTime(sumStudyTime(time)) : 'Not recorded';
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
  const primaryShortcut = continuation ? 'next' : 'repeat';
  useShortcuts({ [primaryShortcut]: canRestart && !busy ? () => void start(onNew) : undefined });
  return (
    <>
      <ResultHeading />
      {/* Accuracy, Exam readiness and Study time (v0.14.12, renamed v0.15.0): one row of equal
          cards on wider screens; on phones Accuracy and Study time side by side, Exam readiness
          below. */}
      <div className="metrics-grid results-metrics session-metrics">
        <ResultMetric
          label="Accuracy"
          value={m.accuracy === null ? 'Not assessed' : percent(m.accuracy)}
        />
        {preparation !== undefined && !unlock && (
          <ResultMetric
            className="session-preparation"
            label={EXAM_READINESS_LABEL}
            value={preparationPercent(preparation.percent)}
          >
            <small className={sessionGain > 0 ? 'result-correct' : undefined}>
              {sessionGain > 0 ? '+' : ''}
              {sessionGain.toLocaleString(undefined, { maximumFractionDigits: 2 })}% this session
            </small>
          </ResultMetric>
        )}
        <ResultMetric label="Study time" value={studyTime} />
      </div>
      {unlock && <NextGroupUnlock {...unlock} />}
      {isolated && (
        <p className="muted results-note">Difficult-word practice does not change progress</p>
      )}
      <div className="results-actions">
        <Button
          data-practice-primary
          disabled={!canRestart || busy}
          onClick={() => void start(onNew)}
        >
          <RotateCcw size={16} />
          {continuation ?? 'New session'}{' '}
          <ShortcutKey action={primaryShortcut} active={canRestart && !busy} />
        </Button>
        {difficultWords > 0 ? (
          <Button
            variant="secondary"
            disabled={!onDifficult || busy}
            onClick={() => onDifficult && void start(onDifficult)}
          >
            Practice difficult words
          </Button>
        ) : (
          <p className="muted results-note">No difficult words to practice</p>
        )}
        <ButtonLink variant="ghost" to={back}>
          {back.startsWith('/packs') ? 'Return to pack' : 'Return to Practice'}
        </ButtonLink>
        <ReviewMistakes sessionId={session.id} />
        {undoAllowed(session) && <UndoButton scope={undoScope(session)} />}
      </div>
      {!!preparation?.wordProgress.length && <WordProgress entries={preparation.wordProgress} />}
    </>
  );
}
