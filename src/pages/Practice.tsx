import { continuePack } from '../guided/continuePack';
import { packProgression, preparationPercent } from '../guided/progression';
import { ActivityCard } from '../components/LearningSummary';
import { PracticeSetup, setupTitles, type Setup } from '../practice/PracticeSetup';
import { quickPractice } from '../practice/quickPractice';
import { ShortcutKey } from '../practice/ShortcutKey';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/database';
import { useShortcuts } from '../practice/shortcuts';
import { packPreparation } from '../progression/policy';
import { UndoButton } from '../practice/UndoButton';
import { undoScope, undoAllowed } from '../practice/undo';
import { useEffect, useState } from 'react';
import { Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { BookOpen, ClipboardCheck, Play, RotateCcw, Settings2, Target } from 'lucide-react';
import { useApp, useAttemptHistory } from '../app/context';
import { Button, ButtonLink } from '../components/ui';
import { type Config, type Session, type Attempt } from '../domain/models';
import { WordProgress } from '../progression/WordProgress';
import { formatStudyTime, sumStudyTime } from '../study/ledger';
import { registry } from '../practice/exercises';
import { startSession, selectPool } from '../practice/engine';
import { percent, summarize } from '../analytics/metrics';
import { packSessionId, sessionHref } from '../guided/activity';
import { ActiveSession } from '../practice/ActiveSession';
import { ExamResults } from '../practice/ExamResults';
import { ResultHeading, ResultMetric } from '../practice/ResultSummary';
import { NextGroupUnlock } from '../guided/NextGroupUnlock';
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
    sessions.find((s) => s.id === requestedId) ??
    (requested?.id === requestedId ? requested.session : undefined) ??
    (!requestedId && !params.has('paused') && interrupted && !packSessionId(interrupted)
      ? interrupted
      : undefined);
  const { attempts, attemptsBySession, metrics } = useAttemptHistory(session?.status !== 'active');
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
    if (session.config.mode && session.config.mode !== 'practice')
      return <ExamResults key={session.id} session={session} blocked={!!interrupted} pack={pack} />;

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
        attempts={attemptsBySession.get(session.id) ?? []}
        preparation={preparation}
        unlock={session.config.preparation ? stage?.nextGroupUnlock : undefined}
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
        onDifficult={
          !interrupted &&
          (!packId || (pack && !stage?.pending.length)) &&
          selectPool(words, attempts, difficultConfig, metrics).length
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
  unlock,
  back,
  canRestart,
  continuation,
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
      <div className="metrics-grid results-metrics">
        <ResultMetric
          label="Accuracy"
          value={m.accuracy === null ? 'Not assessed' : percent(m.accuracy)}
        />
        <ResultMetric
          label="Words practiced"
          value={
            new Set(attempts.filter((a) => !a.preparationSupport).map((a) => a.vocabularyId)).size
          }
        />
        {preparation !== undefined && !unlock && (
          <ResultMetric label="Exam preparation" value={preparationPercent(preparation.percent)}>
            <small className={sessionGain > 0 ? 'result-correct' : undefined}>
              {sessionGain > 0 ? '+' : ''}
              {sessionGain.toLocaleString(undefined, { maximumFractionDigits: 2 })}% this session
            </small>
          </ResultMetric>
        )}
        <ResultMetric label="Study time" value={studyTime} />
      </div>
      {unlock && <NextGroupUnlock {...unlock} />}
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
        <Button
          variant="secondary"
          disabled={!onDifficult || busy}
          onClick={() => onDifficult && void start(onDifficult)}
        >
          Practice difficult words
        </Button>
        <ButtonLink variant="ghost" to={back}>
          {back.startsWith('/packs') ? 'Return to pack' : 'Return to Practice'}
        </ButtonLink>
        {undoAllowed(session) && <UndoButton scope={undoScope(session)} />}
      </div>
      {!!preparation?.wordProgress.length && <WordProgress entries={preparation.wordProgress} />}
    </>
  );
}
