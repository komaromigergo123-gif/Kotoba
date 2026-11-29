import { VocabularyFeedback } from '../practice/VocabularyFeedback';
import { UndoButton } from '../practice/UndoButton';
import { undoScope, undoAllowed } from '../practice/undo';
import { PronunciationButton } from '../pronunciation/Pronunciation';
import { useEffect, useRef, useState, useMemo } from 'react';
import { Navigate, useNavigate, useSearchParams, useBlocker } from 'react-router-dom';
import { Play, Shuffle, RotateCcw } from 'lucide-react';
import { useApp } from '../app/context';
import { Button, Field, Empty } from '../components/ui';
import { SelfAssessmentSummary, ObjectiveBreakdown } from '../components/PracticeMetrics';
import { db } from '../db/database';
import { skillLabels, type Config, type Session, type Attempt } from '../domain/models';
import { exercises, registry } from '../practice/exercises';
import { startSession, finishSession, missedPractice } from '../practice/engine';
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
import { PracticePoolSummary } from '../components/PracticePoolSummary';
export function PracticePage() {
  const { sessions, settings, packs, attempts, run, notify } = useApp();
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
  const leaving = useRef(false);
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      !!activeId && currentLocation.pathname !== nextLocation.pathname,
  );
  useEffect(() => {
    if (blocker.state !== 'blocked' || leaving.current || !activeId) return;
    if (
      !confirm('Leave this session? Your answers are saved. The session will be marked abandoned.')
    ) {
      blocker.reset();
      return;
    }
    leaving.current = true;
    void run(async () => {
      try {
        await finishSession(activeId, 'abandoned');
        blocker.proceed();
      } finally {
        leaving.current = false;
      }
    });
  }, [blocker, activeId]);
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
        onRepeat={() => launch(session.config)}
        onMissed={() => {
          void launch(
            missedPractice(
              attempts.filter((a) => a.sessionId === session.id),
              settings.config,
            ),
          );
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
          <h2>Practice preferences</h2>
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
          <Field label="Learning objective">
            <select
              value={config.objective ?? 'balanced'}
              onChange={(e) =>
                setConfig({ ...config, objective: e.target.value as Config['objective'] })
              }
            >
              <option value="balanced">Balanced</option>
              <option value="comprehension">Comprehension</option>
              <option value="production">Production</option>
            </select>
          </Field>
          <Field label="Question count">
            <input
              type="number"
              min={1}
              max={500}
              disabled={config.unlimited}
              value={config.count}
              onChange={(e) =>
                setConfig({
                  ...config,
                  count: Math.max(1, Math.min(500, Number(e.target.value) || 1)),
                })
              }
            />
          </Field>
          <Button
            className="wide"
            disabled={busy || !config.exercises.length}
            onClick={() => run(() => launch(config))}
          >
            <Play size={17} />
            {busy ? 'Preparing…' : 'Start practice'}
          </Button>
          <PracticePoolSummary config={config} />
          <details className="advanced-options">
            <summary>Advanced practice settings</summary>

            <Field label="Knowledge assessment focus">
              <select
                value=""
                onChange={(e) => {
                  if (e.target.value)
                    setConfig(
                      assessmentPreset(
                        config,
                        e.target.value.replace('self-', ''),
                        e.target.value.startsWith('self-'),
                      ),
                    );
                }}
              >
                <option value="">Choose an optional assessment…</option>
                <option value="meaning">Meaning recall</option>
                <option value="reading">Reading recall</option>
                <option value="production">Japanese production</option>
                <option value="receptive">Mixed receptive knowledge</option>
                <option value="balanced">Balanced knowledge</option>
                <option value="self-meaning">Self-assessed meaning recall</option>
                <option value="self-production">Self-assessed Japanese recall</option>
                <option value="self-reading">Self-assessed reading recall</option>
              </select>
            </Field>
            <Field label="Session type">
              <select
                value={config.mode ?? 'practice'}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    mode: e.target.value as Config['mode'],
                    unlimited: false,
                    feedbackMode: e.target.value === 'assessment' ? 'deferred' : 'immediate',
                  })
                }
              >
                <option value="practice">Practice</option>
                <option value="exam">Custom exam</option>
                <option value="assessment">Knowledge assessment</option>
              </select>
            </Field>

            <Field label="Retrieval interaction">
              <select
                value={config.retrieval ?? 'mixed'}
                onChange={(e) =>
                  setConfig({ ...config, retrieval: e.target.value as Config['retrieval'] })
                }
              >
                <option value="mixed">Typed and mental recall</option>
                <option value="typed">Typed recall</option>
                <option value="mental">Mental or spoken recall · self-assessed</option>
              </select>
            </Field>
            <Field label="Mental recall direction (manual sessions)">
              <select
                value={config.mentalDirection ?? 'meaning'}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    mentalDirection: e.target.value as Config['mentalDirection'],
                  })
                }
              >
                <option value="meaning">Japanese → meaning</option>
                <option value="production">English → Japanese</option>
                <option value="reading">Written Japanese → reading</option>
              </select>
            </Field>
            <label className="check-line">
              <input
                type="checkbox"
                checked={!!config.adaptive}
                disabled={config.mode === 'assessment'}
                onChange={(e) => setConfig({ ...config, adaptive: e.target.checked })}
              />
              Choose exercises adaptively
            </label>
            <p className="muted">
              Adaptive practice introduces unfamiliar words, then targets weak skills. Manual
              checkboxes give direct control. These are configurable engineering heuristics.
            </p>
            <Button
              variant="secondary"
              onClick={() =>
                setConfig(
                  assessmentPreset(
                    config,
                    config.objective === 'production'
                      ? 'production'
                      : config.objective === 'comprehension'
                        ? 'receptive'
                        : 'balanced',
                  ),
                )
              }
            >
              Recall assessment preset
            </Button>
            {config.mode !== 'practice' && (
              <>
                <Field label="Feedback timing">
                  <select
                    value={config.feedbackMode ?? 'immediate'}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        feedbackMode: e.target.value as Config['feedbackMode'],
                      })
                    }
                  >
                    <option value="immediate">Immediate feedback</option>
                    <option value="deferred">After finishing</option>
                  </select>
                </Field>
                <p className="muted">
                  Assessments sample distinct words and disable hints, reveals, retries and
                  furigana. The selected exercises define the measured skills.
                </p>
              </>
            )}
            <Field label="Word selection">
              <select
                value={config.selection}
                onChange={(e) =>
                  setConfig({ ...config, selection: e.target.value as Config['selection'] })
                }
              >
                <option value="mixed">Mixed</option>
                <option value="random">Random</option>
                <option value="unpracticed">Unpracticed words</option>
                <option value="weak">Weak words · repeated difficulties</option>
                <option value="familiar">Familiar vocabulary</option>
                <option value="unfamiliar">New or marked unfamiliar</option>
              </select>
            </Field>
            <Field label="New vocabulary in mixed practice">
              <select
                value={config.mixedNew ?? 'balanced'}
                onChange={(e) =>
                  setConfig({ ...config, mixedNew: e.target.value as Config['mixedNew'] })
                }
              >
                <option value="balanced">Balanced</option>
                <option value="less">More practiced vocabulary first</option>
                <option value="more">More new vocabulary first</option>
              </select>
            </Field>

            <label className="check-line">
              <input
                type="checkbox"
                checked={config.unlimited}
                disabled={config.mode === 'assessment'}
                onChange={(e) => setConfig({ ...config, unlimited: e.target.checked })}
              />
              Unlimited · finish whenever you like
            </label>
            <Field label="Reading display">
              <select
                value={config.readingDisplay ?? 'introductions'}
                disabled={config.mode === 'assessment'}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    readingDisplay: e.target.value as Config['readingDisplay'],
                  })
                }
              >
                <option value="hidden">Hidden until requested</option>
                <option value="introductions">Show during new-word introductions only</option>
                <option value="always">Always show where appropriate</option>
              </select>
            </Field>
            <Field label="Sentence completion context">
              <select
                value={config.contextualVariant ?? 'translation'}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    contextualVariant: e.target.value as Config['contextualVariant'],
                  })
                }
              >
                <option value="translation">Japanese with authored English translation</option>
                <option value="japanese-only">Japanese only · use disambiguated sentences</option>
              </select>
            </Field>
            <label className="check-line">
              <input
                type="checkbox"
                checked={config.acceptKana}
                onChange={(e) => setConfig({ ...config, acceptKana: e.target.checked })}
              />
              Accept kana in Japanese recall
            </label>
            <label className="check-line">
              <input
                type="checkbox"
                checked={config.timer}
                onChange={(e) => setConfig({ ...config, timer: e.target.checked })}
              />
              Show elapsed timer
            </label>
            <Field label="Automatic advance after correct answers">
              <select
                value={config.autoAdvanceMs ?? 0}
                onChange={(e) => setConfig({ ...config, autoAdvanceMs: Number(e.target.value) })}
              >
                <option value={0}>Off · Enter or Space to continue</option>
                <option value={1000}>After 1 second</option>
                <option value={2000}>After 2 seconds</option>
                <option value={4000}>After 4 seconds</option>
              </select>
            </Field>
            <Field label="Intervening questions before a retry">
              <input
                type="number"
                min={2}
                max={20}
                value={config.retryGap ?? 3}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    retryGap: Math.max(2, Math.min(20, Number(e.target.value) || 3)),
                  })
                }
              />
            </Field>
            <Field label="Maximum corrective retries per word">
              <input
                type="number"
                min={0}
                max={3}
                value={config.maxRetries ?? 1}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    maxRetries: Math.max(0, Math.min(3, Number(e.target.value) || 0)),
                  })
                }
              />
            </Field>
          </details>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}

          <Button
            variant="secondary"
            disabled={busy || !config.exercises.length || config.mode !== 'practice'}
            onClick={() =>
              run(async () => {
                await db.settings.update('user', {
                  config: {
                    ...config,
                    wordIds: undefined,
                    weakSkill: undefined,
                    preferredExercises: undefined,
                    preferredRecallDirections: undefined,
                  },
                });
                notify('Quick Practice preferences saved.');
              })
            }
          >
            Save as Quick Practice preferences
          </Button>
          <small>
            A matching target counts as one question. Delayed follow-ups increase the displayed
            question total; pair retries add attempts.
          </small>
        </section>
        <details className="panel exercise-options">
          <summary>Choose exercises manually</summary>
          <div className="section-heading">
            <h2>Your exercises</h2>
            <Button
              variant="ghost"
              onClick={() =>
                setConfig({
                  ...config,
                  adaptive: false,
                  assessmentKind: 'objective',
                  exercises: exercises.filter((e) => e.id !== 'introduction').map((e) => e.id),
                })
              }
            >
              <Shuffle size={16} />
              Select all
            </Button>
          </div>
          <div className="config-exercises">
            {exercises
              .filter((e) => e.id !== 'introduction')
              .map((e) => (
                <label
                  className={`config-exercise ${config.exercises.includes(e.id) ? 'chosen' : ''}`}
                  key={e.id}
                >
                  <input
                    type="checkbox"
                    checked={config.exercises.includes(e.id)}
                    onChange={(event) => {
                      const selected = event.target.checked
                        ? [...config.exercises, e.id]
                        : config.exercises.filter((id) => id !== e.id);
                      setConfig({
                        ...config,
                        adaptive: false,
                        assessmentKind:
                          selected.length === 1 && selected[0] === 'mental'
                            ? 'self-assessed'
                            : 'objective',
                        exercises: selected,
                      });
                    }}
                  />
                  <span className="exercise-symbol">{e.symbol}</span>
                  <div>
                    <h3>{e.name}</h3>
                    <p>{e.description}</p>
                    <small>{e.skill}</small>
                  </div>
                </label>
              ))}
          </div>
        </details>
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
                  {a.hint && <small>Hint used</small>}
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
