import { examResult } from '../progression/policy';
import { VocabularyFeedback } from '../practice/VocabularyFeedback';
import { UndoButton } from '../practice/UndoButton';
import { undoScope, undoAllowed } from '../practice/undo';
import { PronunciationButton } from '../pronunciation/Pronunciation';
import { useEffect, useState, useMemo } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { Play, RotateCcw } from 'lucide-react';
import { useApp } from '../app/context';
import { Button, Field, Empty } from '../components/ui';
import { SelfAssessmentSummary, ObjectiveBreakdown } from '../components/PracticeMetrics';
import { skillLabels, type Config, type Session, type Attempt } from '../domain/models';
import { exercises, registry } from '../practice/exercises';
import { startSession, missedPractice } from '../practice/engine';
import {
  percent,
  summarize,
  rate,
  dimension,
  objectiveEvidence,
  outcomeLabel,
} from '../analytics/metrics';
import { ActiveSession } from '../practice/ActiveSession';
import { AssessmentComparison } from '../components/AssessmentComparison';
import { assessmentPreset } from '../practice/assessmentPolicy';
export function PracticePage() {
  const { sessions, settings, packs, attempts, run } = useApp();
  const [params, setParams] = useSearchParams();
  const [config, setConfig] = useState<Config>(() =>
    params.get('pack')
      ? {
          ...settings.config,
          packIds: [params.get('pack')!],
          wordIds: undefined,
          weakSkill: undefined,
        }
      : settings.config,
  );
  const [activity, setActivity] = useState('mixed');
  const [busy, setBusy] = useState(false);
  const session =
    sessions.find((s) => s.id === params.get('session')) ??
    sessions.find((s) => s.status === 'active' && !s.guided);
  const [error, setError] = useState('');
  useEffect(() => {
    if (session?.status === 'active' && !params.get('session'))
      setParams({ session: session.id }, { replace: true });
  }, [session?.id, params, setParams]);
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
      setParams({ session: s.id });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not start session');
    } finally {
      setBusy(false);
    }
  }
  if (session?.status === 'active' && session.guided)
    return <Navigate to={`/packs/${session.guided.packId}/learn`} replace />;
  if (session?.status === 'active') return <ActiveSession key={session.id} session={session} />;
  if (session)
    return (
      <Results
        session={session}
        attempts={attempts.filter((a) => a.sessionId === session.id)}
        onRepeat={async () => {
          const next = await startSession(session.config, false, session.officialExam);
          setParams({ session: next.id });
        }}
        onMissed={() => {
          void launch({
            ...missedPractice(
              attempts.filter((a) => a.sessionId === session.id),
              settings.config,
            ),
            wordIds: session.questions.flatMap((q) =>
              q.targets
                .filter(
                  (w) =>
                    !attempts.some(
                      (a) =>
                        a.sessionId === session.id &&
                        a.questionId === q.id &&
                        a.vocabularyId === w.id &&
                        a.result === 'correct',
                    ),
                )
                .map((w) => w.id),
            ),
          });
        }}
        onConfigure={() => setParams({})}
      />
    );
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
          {error && <p role="alert">{error}</p>}
          <Button
            disabled={busy}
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
                            : ['ja-en-type', 'en-ja-type', 'ja-en-choice', 'reading'],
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
  onRepeat,
  onMissed,
  onConfigure,
}: {
  session: Session;
  attempts: Attempt[];
  onRepeat: () => void;
  onMissed: () => void;
  onConfigure: () => void;
}) {
  const navigate = useNavigate();
  const m = summarize(attempts);
  const duration = Math.max(
    0,
    Math.round(
      (Date.parse(session.endedAt ?? session.startedAt) - Date.parse(session.startedAt)) / 1000,
    ),
  );
  return (
    <>
      <div className="results-heading">
        <div className="eyebrow">
          {session.status === 'abandoned' ? 'SESSION SAVED' : 'PRACTICE COMPLETE'}
        </div>
        <h1>Session results</h1>
      </div>
      {session.config.mode &&
        session.config.mode !== 'practice' &&
        (() => {
          const result = examResult(session, attempts);
          return (
            <section className="panel">
              <h2>{session.officialExam ? 'Final pack exam' : 'Exam'}</h2>
              <strong>
                {result.score.toFixed(1)}% · Grade {result.grade}
              </strong>
              <p>
                {result.correct} correct · {result.incorrect} incorrect · {result.unanswered}{' '}
                unanswered
              </p>
              <p>
                {!result.complete
                  ? 'Incomplete submission'
                  : session.officialExam && result.score >= 90
                    ? 'Pack learned for these contents'
                    : 'Completed'}
              </p>
              <Button onClick={onMissed}>Practice missed words</Button>
              <Button onClick={onRepeat}>Retake exam</Button>
            </section>
          );
        })()}
      <div className="metrics-grid results-metrics">
        <div>
          <span>
            {!m.objectiveTotal && m.self.total ? 'Self-assessed recall' : 'Independent accuracy'}
          </span>
          <strong>
            {percent(!m.objectiveTotal && m.self.total ? m.self.fullRate : m.accuracy)}
          </strong>
          <small>
            {m.objectiveTotal
              ? `${m.correct} correct / ${m.objectiveTotal} eligible initial answers`
              : m.self.total
                ? `${m.self.known} known / ${m.self.total} self-assessments`
                : 'No eligible initial checked answers'}
          </small>
        </div>
        <div>
          <span>Words practiced</span>
          <strong>{new Set(attempts.map((a) => a.vocabularyId)).size}</strong>
          <small>
            {m.incorrect} incorrect · {m.skipped} skipped · {m.assisted} assisted
          </small>
        </div>
        <div>
          <span>Elapsed session time</span>
          <strong>
            {Math.floor(duration / 60)}m {duration % 60}s
          </strong>
          <small>Wall-clock duration, including interruptions</small>
        </div>
      </div>
      {undoAllowed(session) && <UndoButton scope={undoScope(session)} />}
      <div className="results-actions">
        <Button onClick={onRepeat}>
          <RotateCcw size={16} />
          Repeat session
        </Button>
        <Button variant="secondary" disabled={!m.missed} onClick={onMissed}>
          Practice missed words
        </Button>
        <Button variant="secondary" onClick={onConfigure}>
          Customize practice
        </Button>
        <Button variant="ghost" onClick={() => navigate('/')}>
          Return home
        </Button>
      </div>
      <SelfAssessmentSummary attempts={attempts} />
      <ObjectiveBreakdown attempts={attempts} />
      {session.config.mode === 'assessment' && (
        <AssessmentComparison session={session} attempts={attempts} />
      )}
      <details>
        <summary>How accuracy is calculated</summary>
        <p>
          Independent accuracy = unassisted initial checked successes / eligible initial checked
          answers, including genuine incorrect answers. Retries, assistance and self-assessment are
          reported separately.
        </p>
      </details>
      <div className="skill-grid">
        {(
          [
            'recognition',
            'meaning',
            'production',
            'reading',
            'understanding',
            'contextual',
          ] as const
        )
          .filter((skill) => attempts.some((a) => dimension(a) === skill))
          .map((skill) => {
            const sample = attempts.filter(
              (a) => dimension(a) === skill && a.phase !== 'introduction',
            );
            return (
              <div className="panel" key={skill}>
                <strong>{skillLabels[skill]}</strong>
                <p>
                  {percent(rate(objectiveEvidence(sample)))} · {objectiveEvidence(sample).length}{' '}
                  checked attempts · {sample.filter((a) => a.assessment).length} self-assessed
                </p>
              </div>
            );
          })}
      </div>
      <details>
        <summary>Attempt details</summary>
        <p>
          {m.initial} initial attempts · {m.corrective} corrective retries · {m.selfAssessed}{' '}
          self-assessments · {m.overrides} manual overrides. Recognition and recall are reported
          separately. Results describe this session, not long-term memory.
        </p>
      </details>
      <div className="panel">
        <h2>By exercise</h2>
        {exercises
          .filter((e) => attempts.some((a) => a.exercise === e.id))
          .map((e) => {
            const a = attempts.filter((a) => a.exercise === e.id);
            return (
              <div className="review-row" key={e.id}>
                <span>{e.name}</span>
                <span>{a.length} attempts</span>
                <strong>
                  {e.id === 'mental'
                    ? `${percent(summarize(a).self.fullRate)} self-assessed`
                    : percent(rate(a))}
                </strong>
              </div>
            );
          })}
        <h2 className="spaced">Your answers</h2>
        <AttemptReview attempts={attempts} />
      </div>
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
                  <details>
                    <summary>Question</summary>
                    <p>{a.prompt}</p>
                    <p>{registry[a.exercise].name}</p>
                  </details>
                </td>
                <td>{a.answer || '\u2014'}</td>
                <td>
                  {a.hint && <small>Assisted</small>}
                  {a.reveal && !a.assessment && a.phase !== 'introduction' && (
                    <small>Answer revealed</small>
                  )}
                  {a.assessment && <small>Self-assessed recall</small>}
                  {a.readingAssisted && <small>Reading assistance</small>}
                  {a.audioAssisted && <small>Audio assistance</small>}
                  {a.contextualVariant && <small>Context: {a.contextualVariant}</small>}
                  {a.phase === 'followup' && <small>Introduction follow-up</small>}
                  {a.phase === 'corrective' && <small>Corrective retry</small>}
                  {a.equivalent && <small>Equivalent · target untested</small>}
                  <small>{(a.durationMs / 1000).toFixed(1)}s</small>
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
