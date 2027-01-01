import {
  EXAM_READINESS_LABEL,
  difficultScope,
  introducedInPacks,
  packProgression,
  preparationPercent,
  remainingWords,
} from '../guided/progression';
import { PracticeSetup, setupTitles, type Setup } from '../practice/PracticeSetup';
import {
  automaticExercises,
  difficultPracticeConfig,
  globalDifficultConfig,
  quickPractice,
} from '../practice/quickPractice';
import { ShortcutKey } from '../practice/ShortcutKey';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/database';
import { useShortcuts } from '../practice/shortcuts';
import { packDifficultConfig, packPreparation } from '../progression/policy';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Navigate, useLocation, useSearchParams } from 'react-router-dom';
import {
  ArrowRight,
  ChevronRight,
  Play,
  RotateCcw,
  Settings2,
  SlidersHorizontal,
} from 'lucide-react';
import { useApp, useAttemptHistory } from '../app/context';
import { Button, ButtonLink, IconButton } from '../components/ui';
import {
  isolatedSessionId,
  ownSessionView,
  type Config,
  type Session,
  type Attempt,
} from '../domain/models';
import { WordProgress } from '../progression/WordProgress';
import {
  DifficultCount,
  RecoveryChanges,
  libraryDifficultPool,
} from '../progression/DifficultWords';
import { sessionRecoveryChanges } from '../progression/sessionRecovery';
import { formatStudyTime, sumStudyTime } from '../study/ledger';
import { registry } from '../practice/exercises';
import { startSession, selectPool } from '../practice/engine';
import { percent, summarize } from '../analytics/metrics';
import { packSessionId, sessionActivityName, sessionHref } from '../guided/activity';
import { ActiveSession } from '../practice/ActiveSession';
import { ResultHistory } from '../practice/SessionHistory';
import { ExamResults } from '../practice/ExamResults';
import { ExamSession } from '../practice/ExamSession';
import { activeSessions } from '../domain/savedSession';
import { sectionedExam } from '../practice/examSession';
import { ResultHeading, ResultMetric } from '../practice/ResultSummary';
import { MixedPreparationNote, NextGroupUnlock } from '../guided/NextGroupUnlock';
import { RecentAccuracy } from '../progression/RecentAccuracy';
import { usePackLaunch } from '../guided/PackLaunch';

const practiceOriginKey = (id: string) => `kotoba.practiceOrigin.${id}`;

export function PracticePage() {
  const {
    sessions,
    settings,
    packs,
    practiceWords: words,
    examples,
    run,
    notify,
    credits,
    dismissals,
  } = useApp();
  const location = useLocation();
  const [params] = useSearchParams();
  const initialPack = params.get('pack') ?? undefined;
  const requestedSetup = params.get('activity');
  const from = params.get('from');
  const [preferences, setPreferences] = useState(requestedSetup === 'preferences');
  const [setup, setSetup] = useState<Setup | undefined>(() =>
    requestedSetup && Object.hasOwn(setupTitles, requestedSetup)
      ? (requestedSetup as Setup)
      : // Quick practice preferences are part of the one setup screen (v0.17.0, 11A).
        initialPack || requestedSetup === 'preferences'
        ? 'custom'
        : undefined,
  );
  const requestedId = params.get('session');
  let storedOrigin: string | null = null;
  if (requestedId) {
    try {
      storedOrigin = sessionStorage.getItem(practiceOriginKey(requestedId));
    } catch {
      // Private contexts can still use the origin carried by the current link.
    }
  }
  const knownOrigin = from ?? storedOrigin;
  const origin = knownOrigin === 'home' || knownOrigin === 'statistics' ? knownOrigin : undefined;
  useEffect(() => {
    if (!requestedId || !isolatedSessionId(requestedId) || !origin || from !== origin) return;
    try {
      sessionStorage.setItem(practiceOriginKey(requestedId), origin);
    } catch {
      // The current link still carries the return route.
    }
  }, [from, origin, requestedId]);
  const ongoing = activeSessions(sessions);
  const subscribed = ongoing.find((s) => s.id === requestedId);
  // Results need the whole session, which the app keeps only while it is ongoing (v0.17.7).
  // Navigation can also precede the app-wide session subscription's next update.
  const requested = useLiveQuery(
    async () => ({
      id: requestedId,
      read: !subscribed,
      session: requestedId && !subscribed ? await db.sessions.get(requestedId) : undefined,
    }),
    [requestedId, !!subscribed],
  );
  // The exercise stays until the finished session is read, so its results follow at once.
  const lastSubscribed = useRef(subscribed);
  if (subscribed) lastSubscribed.current = subscribed;
  const ended =
    requested?.id === requestedId && requested.read
      ? requested.session
      : lastSubscribed.current?.id === requestedId
        ? lastSubscribed.current
        : undefined;
  const interrupted = ongoing.find((s) => !s.guided);
  const session =
    // The Practice navigation always opens the hub; a paused session is resumed from its hero
    // (PA-01). Direct session links keep opening the session.
    subscribed ?? ended;
  const attempts = useAttemptHistory(session?.status !== 'active');
  const { attemptsBySession, attemptsByWord, metrics } = attempts;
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
  const { busy, conflictDialog, launchPack, switchActivity } = usePackLaunch();
  const isHistorical = (item: Session) =>
    params.get('review') === 'history' && !!item.officialExam && item.status !== 'active';
  const hrefFor = (item: Session) => {
    const href = sessionHref(item);
    if (isHistorical(item))
      return `${href}&review=history${from === 'overview' ? '&from=overview' : ''}`;
    return origin && isolatedSessionId(item.id) ? `${href}&from=${origin}` : href;
  };
  function launch(next: Config, activity?: Session['activity']) {
    setSetup(undefined);
    setError('');
    switchActivity(
      next.isolated ? 'difficult' : 'practice',
      async () => hrefFor(await startSession(next, false, undefined, undefined, activity)),
      undefined,
      (e) => setError(e instanceof Error ? e.message : 'Could not start session'),
    );
  }
  if (requestedId && !session && (requested?.id !== requestedId || !requested.read))
    return <p>Opening session…</p>;
  if (session) {
    const href = hrefFor(session);
    if (location.pathname + location.search !== href) return <Navigate to={href} replace />;
    if (session.status === 'active')
      return sectionedExam(session) ? (
        <ExamSession key={session.id} session={session} />
      ) : (
        <ActiveSession key={session.id} session={session} />
      );

    const packId = packSessionId(session);
    const pack = packs.find((p) => p.id === packId);
    if (session.officialExam || (session.config.mode && session.config.mode !== 'practice'))
      return (
        <ExamResults
          key={session.id}
          session={session}
          pack={pack}
          historical={isHistorical(session)}
          fromOverview={isHistorical(session) && from === 'overview'}
        />
      );

    const members = pack ? words.filter((w) => !w.archived && w.packIds.includes(pack.id)) : [];
    const isolated = isolatedSessionId(session.id);
    const packPractice =
      members.length && !isolated && (!session.config.mode || session.config.mode === 'practice');
    const preparation = packPractice
      ? packPreparation(members, attempts, examples, session.id, credits)
      : undefined;
    // A previous result's next action is a new activity. The pack's hub owns ordinary Resume.
    const stage =
      pack &&
      packProgression(
        pack.id,
        members,
        journey,
        sessions.filter((s) => s !== interrupted),
        attempts,
        examples,
        undefined,
        credits,
      );
    // Pack difficult-word practice is limited to introduced vocabulary at every stage (D10).
    const groupId = isolated ? session.config.preparationGroupId : stage?.group?.id;
    const scope = pack ? difficultScope(journey, groupId) : undefined;
    const difficultConfig: Config = pack
      ? packDifficultConfig(settings.config, pack.id, scope?.groupId)
      : difficultPracticeConfig(
          isolated ? session.config : automaticExercises(settings.config),
          session.config.packIds,
          session.config.wordIds,
        );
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
    // Words this session answered, for its own difficulty recovery (v0.16.0).
    const answered = new Set((attemptsBySession.get(session.id) ?? []).map((a) => a.vocabularyId));
    const recovery =
      session.difficultyChanges ??
      sessionRecoveryChanges(
        session.id,
        [
          ...new Map(
            [...words, ...session.questions.flatMap((q) => q.targets)]
              .filter((word) => answered.has(word.id))
              .map((word) => [word.id, word]),
          ).values(),
        ],
        attemptsByWord,
        dismissals,
      );
    const back = pack
      ? `/packs/${pack.id}`
      : packId
        ? '/packs'
        : isolated && origin === 'home'
          ? '/'
          : isolated && origin === 'statistics'
            ? '/statistics'
            : '/practice';
    return (
      <>
        <Results
          key={session.id}
          session={session}
          attempts={attemptsBySession.get(session.id) ?? []}
          preparation={preparation}
          recent={packPractice ? stage?.recent : undefined}
          unlock={session.config.preparation && !isolated ? stage?.nextGroupUnlock : undefined}
          back={back}
          busy={busy}
          canRestart={
            (!packId || !!pack) &&
            stage?.next !== 'empty' &&
            (!!pack ||
              session.config.selection !== 'weak' ||
              selectPool(words, attempts, session.config, metrics).length > 0)
          }
          continuation={stage?.action}
          mixedNext={!!session.config.preparationGroupId && !isolated && stage?.next === 'prepare'}
          onNew={() => {
            if (pack && stage) launchPack(pack.id, stage.next, stage.active);
            else launch(session.config, session.activity);
          }}
          difficultWords={
            (!packId || pack) && (!selectedPacks.length || selectedLearning)
              ? difficultPool.length
              : 0
          }
          recovery={<RecoveryChanges changes={recovery} />}
          onDifficult={() =>
            switchActivity('difficult', async () => hrefFor(await startSession(difficultConfig)))
          }
        />
        {error && <p role="alert">{error}</p>}
        {conflictDialog}
      </>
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
  // Library-wide, the same pool Difficult words practice uses over All vocabulary.
  const difficultCount = libraryDifficultPool(words, attempts, settings.config, metrics).length;
  function open(activity?: Setup, editQuick = false) {
    setPreferences(editQuick);
    setError('');
    setSetup(activity);
  }
  return (
    <div className="dashboard stack">
      <div className="page-heading">
        <h1>Practice</h1>
      </div>
      <div className="practice-overview">
        <section className="learning-hero stack">
          <h2>Quick practice</h2>
          <p>
            {exerciseDescription} · {scope} ·{' '}
            {quick.unlimited ? 'Unlimited' : `${quick.count} questions`}
          </p>
          <div className="inline">
            <Button
              disabled={busy || !selectPool(words, attempts, quick, metrics).length}
              onClick={() => launch(quick, 'quick')}
            >
              <Play size={17} /> Start practice
            </Button>
            <Button variant="ghost" onClick={() => open('custom', true)}>
              <Settings2 size={17} /> Preferences
            </Button>
            {interrupted && (
              <ButtonLink variant="secondary" to={sessionHref(interrupted)}>
                Resume {sessionActivityName(interrupted)}
              </ButtonLink>
            )}
          </div>
          {!setup && error && <p role="alert">{error}</p>}
        </section>
        <section className="activity-list" aria-labelledby="practice-activities">
          <h2 id="practice-activities">Activities</h2>
          {/* Each row opens its setup directly (v0.16.0, PD-02); Difficult words starts at once
              over the whole library and its options button opens the setup (v0.16.1). */}
          <ul>
            {(
              [
                ['difficult', 'Start 10 questions on words that need more work'],
                [
                  'custom',
                  'Choose vocabulary, learning focus and length, or change Quick practice',
                ],
                ['review', 'Review meanings and mark familiarity'],
              ] as const
            ).map(([id, description]) => {
              const label =
                id === 'difficult' ? `${setupTitles[id]} (${difficultCount})` : setupTitles[id];
              return (
                <li key={id} className={id === 'difficult' ? 'activity-split' : undefined}>
                  <button
                    type="button"
                    className="activity-card activity-row"
                    aria-label={label}
                    aria-describedby={`activity-${id}-description`}
                    disabled={
                      !activeWords.length || (id === 'difficult' && (busy || !difficultCount))
                    }
                    onClick={() =>
                      id === 'difficult' ? launch(globalDifficultConfig(settings.config)) : open(id)
                    }
                  >
                    <span className="activity-row-text">
                      <strong>
                        {setupTitles[id]}
                        {id === 'difficult' && <DifficultCount count={difficultCount} />}
                      </strong>
                      <span id={`activity-${id}-description`}>{description}</span>
                    </span>
                    {id === 'difficult' ? (
                      <Play size={18} aria-hidden="true" />
                    ) : (
                      <ChevronRight size={18} aria-hidden="true" />
                    )}
                  </button>
                  {id === 'difficult' && (
                    <IconButton
                      variant="secondary"
                      className="activity-options"
                      tooltip="Difficult words options"
                      aria-label="Difficult words options"
                      disabled={!activeWords.length}
                      onClick={() => open('difficult')}
                    >
                      <SlidersHorizontal size={18} aria-hidden="true" />
                    </IconButton>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      </div>
      {conflictDialog}
      {setup && (
        <PracticeSetup
          key={setup}
          activity={setup}
          preferences={preferences}
          initialPack={initialPack}
          busy={busy}
          error={error}
          onClose={() => open()}
          onLaunch={(config) => void launch(config, setup === 'custom' ? 'custom' : undefined)}
          onSave={(config) =>
            void run(async () => {
              await db.settings.update('user', { config });
              open();
              notify('Quick practice updated.');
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
  recent,
  unlock,
  back,
  canRestart,
  busy,
  continuation,
  mixedNext,
  difficultWords,
  recovery,
  onNew,
  onDifficult,
}: {
  session: Session;
  attempts: Attempt[];
  preparation?: ReturnType<typeof packPreparation>;
  /** The pack's recent accuracy, beside its preparation (15A). */
  recent?: ReturnType<typeof packProgression>['recent'];
  unlock?: ReturnType<typeof packProgression>['nextGroupUnlock'];
  back: string;
  canRestart: boolean;
  busy: boolean;
  continuation?: string;
  /** The pack's groups are done: its next practice is mixed exam preparation (10A). */
  mixedNext: boolean;
  difficultWords: number;
  recovery?: ReactNode;
  onNew: () => void;
  onDifficult: () => void;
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
  const primaryShortcut = !isolated && continuation ? 'next' : 'repeat';
  const hasContinuation = isolated ? difficultWords > 0 : canRestart;
  const primaryEnabled = !busy && hasContinuation;
  const primaryAction = isolated ? onDifficult : onNew;
  const forward = !isolated && !!continuation;
  useShortcuts({ [primaryShortcut]: primaryEnabled ? primaryAction : undefined });
  return (
    <div className="session-results">
      <ResultHeading />
      {/* Accuracy, Preparation progress and Study time (v0.14.12, renamed v0.17.0): one row of
          equal cards on wider screens; on phones Accuracy and Study time side by side,
          Preparation progress below. */}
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
            <div className="preparation-detail">
              <small className={sessionGain > 0 ? 'result-correct' : undefined}>
                {sessionGain > 0 ? '+' : ''}
                {sessionGain.toLocaleString(undefined, { maximumFractionDigits: 2 })}% this session
              </small>
              <small>{remainingWords(preparation)}</small>
            </div>
          </ResultMetric>
        )}
        <ResultMetric label="Study time" value={studyTime} />
        {/* The words left in this session's scope and the change since it began (v0.17.1). */}
        {(isolated || difficultWords > 0 || !!session.difficultAtStart) && (
          <ResultMetric
            label={isolated ? 'Difficult words remaining' : 'Difficult words'}
            value={session.difficultAtEnd ?? difficultWords}
          />
        )}
      </div>
      <div className="results-actions results-footer">
        {hasContinuation && (
          <Button data-practice-primary disabled={!primaryEnabled} onClick={primaryAction}>
            {/* A pack continues forward (a trailing arrow, like other forward actions); circular
              arrows mean the same Difficult words or Custom practice again (v0.16.3). */}
            {!forward && <RotateCcw size={16} aria-hidden="true" />}
            {isolated ? 'Practice difficult words again' : (continuation ?? 'New session')}
            {forward && <ArrowRight size={16} aria-hidden="true" />}{' '}
            <ShortcutKey action={primaryShortcut} active={primaryEnabled} />
          </Button>
        )}
        <ButtonLink variant="secondary" to={back}>
          {back === '/packs'
            ? 'Return to Packs'
            : back.startsWith('/packs/')
              ? 'Return to pack'
              : back === '/'
                ? 'Return to Home'
                : back === '/statistics'
                  ? 'Return to Statistics'
                  : 'Return to Practice'}
        </ButtonLink>
      </div>
      <div className="results-secondary">
        <ResultHistory sessionId={session.id} />
        {/* Only when relevant (v0.16.5): a session with difficult words to practice. */}
        {!isolated && difficultWords > 0 && (
          <Button variant="secondary" disabled={busy} onClick={onDifficult}>
            Practice difficult words
          </Button>
        )}
      </div>
      {isolated && !difficultWords && (
        <p className="muted results-note">No difficult words to practice</p>
      )}
      {unlock && <NextGroupUnlock {...unlock} />}
      {unlock && preparation && <p className="muted">{remainingWords(preparation)}</p>}
      {mixedNext && <MixedPreparationNote />}
      {recent && <RecentAccuracy recent={recent} />}
      {isolated && session.recovery === 'practice' && (
        <p className="muted results-note">
          Practice only: correct answers cannot clear these words. A mark without automatic removal
          stays until you remove it; other skills need an exercise that tests them
        </p>
      )}
      {recovery}
      {!!preparation?.wordProgress.length && <WordProgress entries={preparation.wordProgress} />}
    </div>
  );
}
