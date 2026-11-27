import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams, useBlocker } from 'react-router-dom';
import {
  Play,
  Shuffle,
  Check,
  Eye,
  Lightbulb,
  SkipForward,
  LogOut,
  RotateCcw,
  Clock,
} from 'lucide-react';
import { useApp } from '../app/context';
import { Button, Field, Empty } from '../components/ui';
import { db } from '../db/database';
import { skillLabels, type Config, type Session, type Attempt } from '../domain/models';
import { exercises, registry } from '../practice/exercises';
import {
  startSession,
  submitAnswer,
  advance,
  finishSession,
  acceptManually,
} from '../practice/engine';
import { percent, summarize, rate, dimension, objectiveEvidence } from '../analytics/metrics';
export function PracticePage() {
  const { sessions, settings, packs, attempts, run } = useApp();
  const [params, setParams] = useSearchParams();
  const [config, setConfig] = useState<Config>(settings.config);
  const [busy, setBusy] = useState(false);
  const session =
    sessions.find((s) => s.id === params.get('session')) ??
    sessions.find((s) => s.status === 'active');
  const [error, setError] = useState('');
  useEffect(() => {
    if (session?.status === 'active' && !params.get('session'))
      setParams({ session: session.id }, { replace: true });
  }, [session?.id, params, setParams]);
  const activeId = session?.status === 'active' ? session.id : undefined;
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
  async function launch(next = config) {
    setBusy(true);
    setError('');
    try {
      const s = await startSession(next);
      setParams({ session: s.id });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not start session');
    } finally {
      setBusy(false);
    }
  }
  if (session?.status === 'active') return <ActiveSession key={session.id} session={session} />;
  if (session)
    return (
      <Results
        session={session}
        attempts={attempts.filter((a) => a.sessionId === session.id)}
        onRepeat={() => launch(session.config)}
        onMissed={() => {
          const ids = [
            ...new Set(
              attempts
                .filter((a) => a.sessionId === session.id && a.result === 'incorrect')
                .map((a) => a.vocabularyId),
            ),
          ];
          void launch({
            ...session.config,
            selection: 'random',
            adaptive: false,
            mode: 'practice',
            weakSkill: undefined,
            packIds: [],
            wordIds: ids,
            exercises: ['ja-en-type'],
            unlimited: false,
            count: Math.max(1, ids.length),
          });
        }}
        onConfigure={() => setParams({})}
      />
    );
  return (
    <>
      <div className="page-heading">
        <div className="eyebrow">VOLUNTARY, FOCUSED PRACTICE</div>
        <h1>Make it your practice.</h1>
        <p>Choose your objective or select exercises directly. Finish whenever you like.</p>
      </div>
      <div className="practice-config">
        <section className="panel">
          <div className="section-heading">
            <h2>Your exercises</h2>
            <Button
              variant="ghost"
              onClick={() =>
                setConfig({
                  ...config,
                  adaptive: false,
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
                    onChange={(event) =>
                      setConfig({
                        ...config,
                        adaptive: false,
                        exercises: event.target.checked
                          ? [...config.exercises, e.id]
                          : config.exercises.filter((id) => id !== e.id),
                      })
                    }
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
        </section>
        <section className="panel config-options">
          <h2>Practice preferences</h2>
          <Field label="Session type">
            <select
              value={config.mode ?? 'practice'}
              onChange={(e) =>
                setConfig({ ...config, mode: e.target.value as Config['mode'], unlimited: false })
              }
            >
              <option value="practice">Practice</option>
              <option value="exam">Custom exam</option>
              <option value="assessment">Knowledge assessment</option>
            </select>
          </Field>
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
              setConfig({
                ...config,
                mode: 'assessment',
                adaptive: false,
                unlimited: false,
                exercises:
                  config.objective === 'production'
                    ? ['en-ja-type']
                    : config.objective === 'comprehension'
                      ? ['ja-en-type', 'reading']
                      : ['ja-en-type', 'en-ja-type', 'reading'],
                maxRetries: 0,
                furigana: false,
                feedbackMode: 'deferred',
              })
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
                    setConfig({ ...config, feedbackMode: e.target.value as Config['feedbackMode'] })
                  }
                >
                  <option value="immediate">Immediate feedback</option>
                  <option value="deferred">After finishing</option>
                </select>
              </Field>
              <p className="muted">
                Assessments sample distinct words and disable hints, reveals, retries and furigana.
                The selected exercises define the measured skills.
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
              <option value="mixed">Mixed · explore & strengthen</option>
              <option value="random">Random</option>
              <option value="unpracticed">Unpracticed words</option>
              <option value="weak">Weak words · repeated errors</option>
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
          <label className="check-line">
            <input
              type="checkbox"
              checked={config.unlimited}
              disabled={config.mode === 'assessment'}
              onChange={(e) => setConfig({ ...config, unlimited: e.target.checked })}
            />
            Unlimited · finish whenever you like
          </label>
          <label className="check-line">
            <input
              type="checkbox"
              checked={config.furigana}
              disabled={config.mode === 'assessment'}
              onChange={(e) => setConfig({ ...config, furigana: e.target.checked })}
            />
            Show furigana where applicable
          </label>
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
              <option value={0}>Off · Enter to continue</option>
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
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <Button
            className="wide"
            disabled={busy || !config.exercises.length}
            onClick={() => run(() => launch())}
          >
            <Play size={17} />
            {busy ? 'Preparing…' : 'Start practice'}
          </Button>
          <small>
            A matching target counts as one question. Retries add attempts, not questions.
          </small>
        </section>
      </div>
    </>
  );
}
function ActiveSession({ session: s }: { session: Session }) {
  const { run } = useApp();
  const q = s.questions[s.index];
  const exercise = registry[q.exercise];
  const [answer, setAnswer] = useState('');
  const [left, setLeft] = useState('');
  const [hint, setHint] = useState(s.hintedQuestionIds.includes(q.id));
  const [busy, setBusy] = useState(false);
  const started = useRef(performance.now());
  const composing = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const [elapsed, setElapsed] = useState(0);
  const lock = useRef(false);
  const feedback = s.feedback;
  const deferred =
    s.config.mode !== 'practice' && !!s.config.mode && s.config.feedbackMode === 'deferred';
  const assessment = s.config.mode === 'assessment';
  const mentalRevealed = !!s.mentalRevealedIds?.includes(q.id);
  const completed =
    s.questions.slice(0, s.index).reduce((n, q) => n + q.targets.length, 0) + s.resolved.length;
  const target = q.targets[0];
  useEffect(() => {
    setAnswer('');
    setLeft('');
    setHint(s.hintedQuestionIds.includes(q.id));
    started.current = performance.now();
    input.current?.focus();
  }, [q.id]);
  useEffect(() => {
    if (!s.config.timer) return;
    const timer = setInterval(
      () => setElapsed(Math.floor((Date.now() - Date.parse(s.startedAt)) / 1000)),
      1000,
    );
    return () => clearInterval(timer);
  }, [s.config.timer, s.startedAt]);
  async function submit(
    value: string,
    id = target.id,
    result?: 'skipped' | 'revealed',
    selfAssessment?: Attempt['assessment'],
    known?: boolean,
  ) {
    if (lock.current || feedback) return;
    lock.current = true;
    setBusy(true);
    await run(() =>
      submitAnswer(s.id, id, value, {
        hint,
        durationMs: performance.now() - started.current,
        result,
        assessment: selfAssessment,
        known,
      }),
    );
    setBusy(false);
    lock.current = false;
  }
  async function next() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    await run(() => advance(s.id));
    setLeft('');
    setBusy(false);
    lock.current = false;
    input.current?.focus();
  }
  useEffect(() => {
    if (!feedback || feedback.result !== 'correct' || feedback.hint || !s.config.autoAdvanceMs)
      return;
    const timer = setTimeout(() => void next(), s.config.autoAdvanceMs);
    return () => clearTimeout(timer);
  }, [feedback?.id, s.config.autoAdvanceMs]);
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (
        e.isComposing ||
        e.keyCode === 229 ||
        composing.current ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey
      )
        return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (e.key === 'Enter' && feedback) {
        e.preventDefault();
        void next();
        return;
      }
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (feedback || busy) return;
      if (exercise.render === 'introduction' && (e.key === '1' || e.key === '2')) {
        e.preventDefault();
        void submit('', target.id, undefined, undefined, e.key === '2');
      }
      if (exercise.render === 'mental') {
        if (e.code === 'Space' && !mentalRevealed) {
          e.preventDefault();
          void run(() =>
            db.sessions.update(s.id, { mentalRevealedIds: [...(s.mentalRevealedIds ?? []), q.id] }),
          );
        }
        if (mentalRevealed && /^[1-3]$/.test(e.key)) {
          e.preventDefault();
          void submit(
            '',
            target.id,
            undefined,
            (['did-not-know', 'partial', 'knew'] as const)[Number(e.key) - 1],
          );
        }
      }
      if (exercise.render === 'choice' && /^[1-4]$/.test(e.key)) {
        const c = q.choices[Number(e.key) - 1];
        if (c) {
          e.preventDefault();
          void submit(c.id);
        }
      }
      if (exercise.render === 'matching') {
        if (/^[1-6]$/.test(e.key)) {
          const t = q.targets[Number(e.key) - 1];
          if (t && !s.resolved.includes(t.id)) setLeft(t.id);
        }
        const idx = 'abcdef'.indexOf(e.key.toLowerCase());
        if (idx >= 0 && left) {
          const c = q.choices[idx];
          if (c && !s.resolved.includes(c.id)) void submit(c.id, left);
        }
      }
    }
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  });
  function leave(completed = false) {
    if (completed) {
      void run(() => finishSession(s.id));
      return;
    }
    if (
      confirm(
        completed
          ? 'Finish this session and see your results?'
          : 'Leave this session? Your answers will be saved and the session marked abandoned.',
      )
    )
      void run(() => finishSession(s.id, completed ? 'completed' : 'abandoned'));
  }
  const nextTarget = q.targets.find((w) => !s.resolved.includes(w.id));
  return (
    <div className="practice-active">
      <div className="practice-top">
        <div>
          <span className="eyebrow">{skillLabels[exercise.skill].toUpperCase()} PRACTICE</span>
          <h2>{exercise.name}</h2>
        </div>
        <div className="inline">
          {s.config.timer && (
            <span>
              <Clock size={15} />
              {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')}
            </span>
          )}
          <Button variant="ghost" onClick={() => leave(false)}>
            <LogOut size={17} />
            Exit
          </Button>
          {
            <Button variant="secondary" onClick={() => leave(true)}>
              Finish session
            </Button>
          }
        </div>
      </div>
      <div className="progress-caption">
        <span>
          {completed} {s.config.unlimited ? 'words explored' : `of ${s.planned} questions`}
        </span>
        <span>
          {s.config.unlimited
            ? 'Unlimited · your pace'
            : `${Math.round((completed / s.planned) * 100)}%`}
        </span>
      </div>
      <div className="progress-track">
        <div style={{ width: `${(completed / s.planned) * 100}%` }} />
      </div>
      <section className="question-area" key={q.id}>
        <div className="eyebrow">
          {exercise.render === 'matching'
            ? 'FIND THE CONNECTIONS'
            : q.exercise === 'reading'
              ? 'TYPE THE KANA READING'
              : exercise.render === 'choice'
                ? 'CHOOSE THE CORRECT ANSWER'
                : 'BRING THE ANSWER TO MIND'}
        </div>
        {q.phase === 'corrective' && (
          <p className="muted">Corrective retry · counted separately from initial recall</p>
        )}
        {exercise.render === 'introduction' ? (
          <div className="word-detail">
            <h1 lang="ja">{target.japanese}</h1>
            <p lang="ja">{target.reading}</p>
            <h2>{target.meanings.join(' / ')}</h2>
            {q.example && (
              <blockquote>
                <p lang="ja">{q.example.japanese}</p>
                <p>{q.example.translation}</p>
              </blockquote>
            )}
            {!feedback && (
              <div className="inline">
                <Button
                  disabled={busy}
                  onClick={() => submit('', target.id, undefined, undefined, false)}
                >
                  Study this word
                </Button>
                <Button
                  disabled={busy}
                  variant="secondary"
                  onClick={() => submit('', target.id, undefined, undefined, true)}
                >
                  I already know this word
                </Button>
              </div>
            )}
          </div>
        ) : exercise.render === 'matching' ? (
          <>
            <h1 className="matching-title">A perfect pair.</h1>
            <p className="muted">Select a Japanese word, then its English meaning.</p>
            <div className="matching-board">
              <div>
                {q.targets.map((w, i) => (
                  <button
                    key={w.id}
                    className={`match-card japanese-card ${left === w.id ? 'selected' : ''} ${s.resolved.includes(w.id) ? 'matched' : ''} ${!deferred && feedback?.result === 'incorrect' && feedback.vocabularyId === w.id ? 'incorrect-choice' : ''}`}
                    disabled={busy || !!feedback || s.resolved.includes(w.id)}
                    onClick={() => setLeft(left === w.id ? '' : w.id)}
                  >
                    <kbd>{i + 1}</kbd>
                    <span lang="ja">
                      {w.japanese}
                      {s.config.furigana && <small>{w.reading}</small>}
                    </span>
                    {s.resolved.includes(w.id) && <Check size={18} />}
                  </button>
                ))}
              </div>
              <div>
                {q.choices.map((c, i) => (
                  <button
                    key={c.id}
                    className={`match-card ${!deferred && s.resolved.includes(c.id) ? 'matched' : ''} ${!deferred && feedback?.result === 'incorrect' && feedback.distractorId === c.id ? 'incorrect-choice' : ''}`}
                    disabled={
                      busy || !!feedback || !left || (!deferred && s.resolved.includes(c.id))
                    }
                    onClick={() => submit(c.id, left)}
                  >
                    <kbd>{'ABCDEF'[i]}</kbd>
                    {c.label}
                    {!deferred && s.resolved.includes(c.id) && <Check size={18} />}
                  </button>
                ))}
              </div>
            </div>
          </>
        ) : (
          <>
            <div
              className={`question-prompt ${q.exercise.startsWith('en-') ? 'english-prompt' : ''}`}
              lang={q.exercise.startsWith('en-') ? 'en' : 'ja'}
            >
              {s.config.furigana &&
              !q.example?.targetVocabularyId &&
              q.exercise !== 'reading' &&
              !q.exercise.startsWith('en-') ? (
                <ruby>
                  {q.prompt}
                  <rt>{target.reading}</rt>
                </ruby>
              ) : (
                q.prompt
              )}
            </div>
            {q.exercise === 'context-meaning' && (
              <p className="muted">
                Target expression: <strong lang="ja">{q.example?.targetSurface}</strong>
              </p>
            )}
            <p className="muted">
              {q.exercise === 'en-ja-type'
                ? s.config.acceptKana
                  ? 'Written form, kana, or a stored variant is accepted.'
                  : 'Use the written form or an explicitly accepted variant.'
                : q.exercise === 'ja-en-type'
                  ? 'Type any accepted English meaning.'
                  : q.exercise === 'reading'
                    ? 'Hiragana and katakana readings are accepted.'
                    : 'Choose one answer below.'}
            </p>
            {exercise.render === 'mental' ? (
              <div className="panel">
                <p>Recall the meaning mentally or aloud before revealing.</p>
                {!mentalRevealed ? (
                  <Button
                    disabled={busy || !!feedback}
                    onClick={() =>
                      run(() =>
                        db.sessions.update(s.id, {
                          mentalRevealedIds: [...(s.mentalRevealedIds ?? []), q.id],
                        }),
                      )
                    }
                  >
                    Reveal for self-assessment <kbd>Space</kbd>
                  </Button>
                ) : (
                  <>
                    <h2>{q.expected.join(' / ')}</h2>
                    <div className="inline">
                      {(['did-not-know', 'partial', 'knew'] as const).map((value, i) => (
                        <Button
                          key={value}
                          variant="secondary"
                          disabled={busy || !!feedback}
                          onClick={() => submit('', target.id, undefined, value)}
                        >
                          <kbd>{i + 1}</kbd>
                          {['Did not know', 'Partially knew', 'Knew it'][i]}
                        </Button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            ) : exercise.render === 'choice' ? (
              <div className="answer-options">
                {q.choices.map((c, i) => (
                  <button
                    key={c.id}
                    className={`answer-card ${!deferred && feedback && c.id === target.id ? 'correct-choice' : ''} ${!deferred && feedback?.distractorId === c.id ? 'incorrect-choice' : ''}`}
                    disabled={busy || !!feedback}
                    onClick={() => submit(c.id)}
                  >
                    <kbd>{i + 1}</kbd>
                    <span lang={q.exercise === 'en-ja-choice' ? 'ja' : 'en'}>{c.label}</span>
                  </button>
                ))}
              </div>
            ) : (
              <form
                className="answer-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!composing.current && answer.trim() && !feedback) void submit(answer);
                }}
              >
                <input
                  ref={input}
                  aria-label="Your answer"
                  autoComplete="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  lang={q.exercise === 'ja-en-type' ? 'en' : 'ja'}
                  placeholder={
                    q.exercise === 'ja-en-type' ? 'Type the English meaning…' : 'ここに入力…'
                  }
                  value={answer}
                  disabled={busy || !!feedback}
                  onChange={(e) => setAnswer(e.target.value)}
                  onCompositionStart={() => {
                    composing.current = true;
                  }}
                  onCompositionEnd={() => {
                    composing.current = false;
                  }}
                  onKeyDown={(e) => {
                    if (
                      e.key === 'Enter' &&
                      (e.nativeEvent.isComposing ||
                        e.nativeEvent.keyCode === 229 ||
                        composing.current)
                    )
                      e.preventDefault();
                  }}
                />
                <Button type="submit" disabled={busy || !!feedback || !answer.trim()}>
                  Check answer
                </Button>
              </form>
            )}
          </>
        )}
        {hint && !feedback && (
          <p className="hint">
            Hint:{' '}
            {q.example?.targetVocabularyId && q.exercise !== 'en-ja-type'
              ? q.example.translation
              : ''}
            {exercise.render === 'matching'
              ? 'Start with a word you recognize.'
              : q.exercise === 'ja-en-type'
                ? `Starts with “${q.expected[0].slice(0, 2)}”.`
                : q.exercise === 'en-ja-type'
                  ? `Starts with “${target.japanese[0]}”.`
                  : q.exercise === 'reading'
                    ? `Starts with “${target.reading[0]}”.`
                    : `Part of speech: ${target.partOfSpeech || 'unspecified'}`}
          </p>
        )}
        {feedback ? (
          <div
            className={`feedback feedback-${deferred ? 'saved' : feedback.result}`}
            role="status"
          >
            {deferred ? (
              <p>Answer saved. Feedback will appear in your results.</p>
            ) : (
              <div>
                <strong>
                  {feedback.assessment
                    ? `Self-assessment: ${feedback.assessment}`
                    : feedback.known !== undefined
                      ? 'Word studied. Self-reported familiarity is not an objectively correct answer.'
                      : feedback.result === 'correct'
                        ? feedback.hint
                          ? 'Correct with a hint'
                          : 'Nicely done.'
                        : feedback.result === 'incorrect'
                          ? 'A word to come back to.'
                          : feedback.result === 'manual'
                            ? 'Accepted by you.'
                            : feedback.result === 'skipped'
                              ? 'Skipped. Keep exploring.'
                              : 'Answer revealed.'}
                </strong>
                <p>
                  {feedback.result !== 'correct' && `Answer: ${feedback.expected.join(' / ')}`}
                  {feedback.result === 'correct' &&
                    `${feedback.prompt} · ${feedback.expected.join(' / ')}`}
                </p>
                <p lang="ja">
                  {(q.targets.find((w) => w.id === feedback.vocabularyId) ?? target).japanese} ·{' '}
                  {(q.targets.find((w) => w.id === feedback.vocabularyId) ?? target).reading}
                </p>
                {q.example && (
                  <p>
                    <span lang="ja">{q.example.japanese}</span> · {q.example.translation}
                    {q.example.explanation && <> · {q.example.explanation}</>}
                  </p>
                )}
                {feedback.equivalent && (
                  <p>
                    A valid equivalent answer. No independent success is credited to the target
                    word.
                  </p>
                )}
                {feedback.result === 'incorrect' && q.exercise === 'ja-en-type' && (
                  <div className="inline">
                    <Button variant="ghost" onClick={() => run(() => acceptManually(s.id))}>
                      Accept my answer manually
                    </Button>
                    <Button
                      variant="ghost"
                      onClick={() => {
                        if (
                          confirm(
                            `Add “${feedback.answer}” as an accepted English meaning? This attempt will remain marked as a manual override.`,
                          )
                        )
                          void run(() => acceptManually(s.id, feedback.answer));
                      }}
                    >
                      Accept & add alternative meaning
                    </Button>
                  </div>
                )}
              </div>
            )}
            <Button disabled={busy} onClick={() => next()}>
              {s.index === s.questions.length - 1 &&
              s.resolved.length === q.targets.length &&
              !s.config.unlimited
                ? 'See results'
                : exercise.render === 'matching' && s.resolved.length < q.targets.length
                  ? 'Continue matching'
                  : 'Next question'}
              <span className="key-hint">Enter</span>
            </Button>
          </div>
        ) : exercise.render === 'introduction' || exercise.render === 'mental' ? null : (
          <div className="question-actions">
            <Button
              variant="ghost"
              onClick={() => {
                setHint(true);
                void run(() =>
                  db.sessions.update(s.id, {
                    hintedQuestionIds: [...new Set([...s.hintedQuestionIds, q.id])],
                  }),
                );
              }}
              disabled={busy || hint || assessment || deferred}
            >
              <Lightbulb size={16} />
              Hint
            </Button>
            <Button
              variant="ghost"
              disabled={busy || !nextTarget}
              onClick={() => submit('', nextTarget?.id, 'skipped')}
            >
              <SkipForward size={16} />
              Skip{exercise.render === 'matching' ? ' a pair' : ''}
            </Button>
            <Button
              variant="ghost"
              disabled={busy || !nextTarget}
              onClick={() => submit('', nextTarget?.id, 'revealed')}
              hidden={assessment || deferred}
            >
              <Eye size={16} />
              Reveal answer
            </Button>
          </div>
        )}
      </section>
      <p className="keyboard-note">
        {exercise.render === 'matching'
          ? '1–6 selects a Japanese word · A–F selects its meaning · Enter continues'
          : exercise.render === 'choice'
            ? '1–4 selects an answer · Enter continues'
            : 'Enter checks your answer · Enter continues after feedback'}
      </p>
    </div>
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
        <div className="results-seal">葉</div>
        <div className="eyebrow">
          {session.status === 'abandoned' ? 'SESSION SAVED' : 'PRACTICE COMPLETE'}
        </div>
        <h1>A little more Japanese. All yours.</h1>
        <p>Every connection starts somewhere. Thanks for showing up for your curiosity.</p>
      </div>
      <div className="metrics-grid results-metrics">
        <div>
          <span>Independent accuracy</span>
          <strong>{percent(m.accuracy)}</strong>
          <small>
            {m.correct} correct / {m.total} total attempts
          </small>
        </div>
        <div>
          <span>Words explored</span>
          <strong>{new Set(attempts.map((a) => a.vocabularyId)).size}</strong>
          <small>
            {m.incorrect} incorrect · {m.skipped} skipped · {m.assisted} assisted
          </small>
        </div>
        <div>
          <span>Time well spent</span>
          <strong>
            {Math.floor(duration / 60)}m {duration % 60}s
          </strong>
          <small>At your own pace</small>
        </div>
      </div>
      <p className="muted">
        Accuracy counts independently correct answers over all attempts, including retries, hints,
        skips, reveals, and manual overrides.
      </p>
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
        ).map((skill) => {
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
      <p className="muted">
        {m.initial} initial attempts · {m.corrective} corrective retries · {m.selfAssessed}{' '}
        self-assessments · {m.overrides} manual overrides. Recognition and recall are reported
        separately. Results describe this session, not long-term memory.
      </p>
      <div className="results-actions">
        <Button onClick={onRepeat}>
          <RotateCcw size={16} />
          Repeat session
        </Button>
        <Button variant="secondary" disabled={!m.incorrect} onClick={onMissed}>
          Practice missed words
        </Button>
        <Button variant="secondary" onClick={onConfigure}>
          Customize practice
        </Button>
        <Button variant="ghost" onClick={() => navigate('/')}>
          Return home
        </Button>
      </div>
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
                <strong>{percent(rate(a))}</strong>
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
  const [page, setPage] = useState(0);
  const currentPage = Math.min(page, Math.max(0, Math.ceil(attempts.length / 50) - 1));
  return attempts.length ? (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            <th>Prompt</th>
            <th>Your answer</th>
            <th>Accepted answer</th>
            <th>Result</th>
          </tr>
        </thead>
        <tbody>
          {attempts.slice(currentPage * 50, (currentPage + 1) * 50).map((a) => (
            <tr key={a.id}>
              <td>
                {a.prompt}
                <small>{registry[a.exercise].name}</small>
              </td>
              <td>{a.answer || '—'}</td>
              <td>{a.expected.join(' / ')}</td>
              <td>
                <span className={`result-${a.result}`}>{a.result}</span>
                {a.hint && <small>Hint used</small>}
                {a.reveal && <small>Answer revealed</small>}
                {a.assessment && <small>Self-assessed: {a.assessment}</small>}
                {a.phase === 'corrective' && <small>Corrective retry</small>}
                {a.equivalent && <small>Equivalent · target untested</small>}
                <small>{(a.durationMs / 1000).toFixed(1)}s</small>
              </td>
            </tr>
          ))}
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
