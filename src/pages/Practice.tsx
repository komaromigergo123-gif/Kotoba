import { ShortcutKey } from '../practice/ShortcutKey';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/database';
import { introducedIds } from '../guided/policy';
import { useShortcuts } from '../practice/shortcuts';
import {
  examResult,
  packExamUnlocked,
  packPracticeConfig,
  packPreparation,
  preparationConfig,
  WORD_BUILDING_EXAM,
} from '../progression/policy';
import { VocabularyFeedback } from '../practice/VocabularyFeedback';
import { UndoButton } from '../practice/UndoButton';
import { undoScope, undoAllowed } from '../practice/undo';
import { PronunciationButton } from '../pronunciation/Pronunciation';
import { useEffect, useState, useMemo } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Play, RotateCcw } from 'lucide-react';
import { useApp } from '../app/context';
import { Button, Field, Empty, ActionDialog } from '../components/ui';
import { type Config, type Session, type Attempt } from '../domain/models';
import { WordProgress } from '../progression/WordProgress';
import { formatStudyTime, sumStudyTime } from '../study/ledger';
import { currentExercises, exercises, registry } from '../practice/exercises';
import { startSession, selectPool } from '../practice/engine';
import { percent, summarize, outcomeLabel } from '../analytics/metrics';
import { packSessionId, sessionHref } from '../guided/activity';
import { ActiveSession } from '../practice/ActiveSession';
import { AssessmentComparison } from '../components/AssessmentComparison';
import { assessmentPreset } from '../practice/assessmentPolicy';
export function PracticePage() {
  const { sessions, settings, packs, attempts, words, examples, run } = useApp();
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  const [config, setConfig] = useState<Config>(() =>
    currentExercises(
      params.get('pack')
        ? {
            ...settings.config,
            packIds: [params.get('pack')!],
            wordIds: undefined,
            weakSkill: undefined,
          }
        : settings.config,
    ),
  );
  const [activity, setActivity] = useState('mixed');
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
  const activeId = session?.status === 'active' && !session.guided ? session.id : undefined;
  useEffect(() => {
    if (!activeId) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [activeId]);
  async function launch(next = config, savePreferences = false) {
    setBusy(true);
    setError('');
    try {
      const s = await startSession(next, savePreferences);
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
    const difficultConfig: Config = pack
      ? packPracticeConfig(settings.config, pack.id, true)
      : {
          ...settings.config,
          packIds: session.config.packIds,
          wordIds: session.config.wordIds,
          mode: 'practice',
          selection: 'weak',
          weakSkill: undefined,
          preferredExercises: undefined,
          preferredRecallDirections: undefined,
          unlimited: false,
        };
    const next =
      pack && (session.config.preparation || session.config.packActivity === 'practice')
        ? packExamUnlocked(pack.id, members, attempts, sessions, true, preparation?.ready ?? 0)
          ? packPracticeConfig(settings.config, pack.id, false)
          : preparationConfig(settings.config, pack.id, members, attempts, examples)
        : session.config;
    const back = pack ? `/packs/${pack.id}` : packId ? '/packs' : '/practice';
    async function restart(config: Config, exam?: Session['officialExam']) {
      if (pack && !exam) {
        const introduced = introducedIds(await db.packLearning.get(pack.id));
        if (members.some((word) => !introduced.has(word.id))) {
          navigate(back);
          return;
        }
      }
      navigate(sessionHref(await startSession(config, false, exam)));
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
          (next.selection !== 'weak' || selectPool(words, attempts, next).length > 0)
        }
        onNew={() => run(() => restart(next, session.officialExam))}
        onDifficult={
          !interrupted && (!packId || pack) && selectPool(words, attempts, difficultConfig).length
            ? () => run(() => restart(difficultConfig))
            : undefined
        }
      />
    );
  }
  if (location.pathname.startsWith('/packs/'))
    return <Navigate to={location.pathname.replace(/\/session$/, '')} replace />;
  return (
    <>
      <div className="page-heading">
        <h1>Practice</h1>
      </div>
      <div className="practice-config">
        <section className="panel config-options">
          <Field label="Activity">
            <select value={activity} onChange={(e) => setActivity(e.target.value)}>
              <option value="mixed">Mixed practice</option>
              <option value="difficult">Difficult words</option>
              <option value="exam">Exam</option>
              <option value="specific">Specific exercise</option>
            </select>
          </Field>
          <fieldset>
            <legend>Vocabulary packs</legend>
            <p className="muted">Leave all unchecked to use your whole collection.</p>
            {packs.map((p) => (
              <label className="check-line" key={p.id}>
                <input
                  type="checkbox"
                  checked={config.packIds.includes(p.id)}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      packIds: e.target.checked
                        ? [...config.packIds, p.id]
                        : config.packIds.filter((id) => id !== p.id),
                    })
                  }
                />
                {p.name}
              </label>
            ))}
          </fieldset>
          {activity === 'specific' && (
            <Field label="Exercise">
              <select
                value={config.exercises[0]}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    exercises: [e.target.value as Config['exercises'][number]],
                  })
                }
              >
                {exercises
                  .filter((e) => e.id !== 'introduction')
                  .map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
              </select>
            </Field>
          )}
          {interrupted && (
            <Link to={sessionHref(interrupted)}>
              {packSessionId(interrupted) ? 'Resume interrupted pack' : 'Resume practice'}
            </Link>
          )}
          {error && <p role="alert">{error}</p>}
          <Button
            disabled={busy || !!interrupted}
            onClick={() =>
              run(() =>
                launch(
                  activity === 'exam'
                    ? { ...assessmentPreset(config, 'balanced'), count: 20, wordIds: undefined }
                    : {
                        ...config,
                        mode: 'practice',
                        count: settings.config.count,
                        unlimited: false,
                        wordIds: undefined,
                        weakSkill: undefined,
                        preferredExercises: undefined,
                        retrieval: 'typed',
                        selection: activity === 'difficult' ? 'weak' : 'mixed',
                        adaptive: activity !== 'specific',
                        exercises:
                          activity === 'specific'
                            ? [config.exercises[0]]
                            : ['ja-en-type', 'word-building', 'ja-en-choice', 'reading'],
                      },
                ),
              )
            }
          >
            <Play size={17} />
            {busy ? 'Preparing…' : 'Start'}
          </Button>
        </section>
      </div>
    </>
  );
}
function Results({
  session,
  attempts,
  preparation,
  back,
  canRestart,
  onNew,
  onDifficult,
}: {
  session: Session;
  attempts: Attempt[];
  preparation?: ReturnType<typeof packPreparation>;
  back: string;
  canRestart: boolean;
  onNew: () => Promise<unknown>;
  onDifficult?: () => Promise<unknown>;
}) {
  const m = summarize(attempts);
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
              <strong>{Math.round(preparation.percent)}%</strong>
            </div>
          )}
          <div>
            <span>Study time</span>
            <strong>{studyTime}</strong>
          </div>
        </div>
      )}
      <div className="results-actions">
        <Button disabled={!canRestart || busy} onClick={() => void start(onNew)}>
          <RotateCcw size={16} />
          {exam ? 'Retake exam' : 'New session'}{' '}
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
