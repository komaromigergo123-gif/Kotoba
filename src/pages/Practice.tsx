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
import { type Config, type Session, type Attempt } from '../domain/models';
import { exercises, registry } from '../practice/exercises';
import {
  startSession,
  submitAnswer,
  advance,
  finishSession,
  acceptManually,
} from '../practice/engine';
import { percent, summarize, rate } from '../analytics/metrics';
export function PracticePage() {
  const { sessions, settings, packs, attempts, run } = useApp();
  const [params, setParams] = useSearchParams();
  const [config, setConfig] = useState<Config>(settings.config);
  const [busy, setBusy] = useState(false);
  const session =
    sessions.find((s) => s.id === params.get('session')) ??
    sessions.find((s) => s.status === 'active');
  const [error, setError] = useState('');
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
        <div className="eyebrow">A SPACE TO EXPERIMENT</div>
        <h1>Make it your practice.</h1>
        <p>Choose a little challenge. Stay as long as you like.</p>
      </div>
      <div className="practice-config">
        <section className="panel">
          <div className="section-heading">
            <h2>Your exercises</h2>
            <Button
              variant="ghost"
              onClick={() => setConfig({ ...config, exercises: exercises.map((e) => e.id) })}
            >
              <Shuffle size={16} />
              Select all
            </Button>
          </div>
          <div className="config-exercises">
            {exercises.map((e) => (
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
          <h2>Set the mood</h2>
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
              onChange={(e) => setConfig({ ...config, unlimited: e.target.checked })}
            />
            Unlimited · finish whenever you like
          </label>
          <label className="check-line">
            <input
              type="checkbox"
              checked={config.furigana}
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
  async function submit(value: string, id = target.id, result?: 'skipped' | 'revealed') {
    if (lock.current || feedback) return;
    lock.current = true;
    setBusy(true);
    await run(() =>
      submitAnswer(s.id, id, value, {
        hint,
        durationMs: performance.now() - started.current,
        result,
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
          <span className="eyebrow">{exercise.skill.toUpperCase()} PRACTICE</span>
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
          {s.config.unlimited && (
            <Button variant="secondary" onClick={() => leave(true)}>
              Finish session
            </Button>
          )}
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
        {exercise.render === 'matching' ? (
          <>
            <h1 className="matching-title">A perfect pair.</h1>
            <p className="muted">Select a Japanese word, then its English meaning.</p>
            <div className="matching-board">
              <div>
                {q.targets.map((w, i) => (
                  <button
                    key={w.id}
                    className={`match-card japanese-card ${left === w.id ? 'selected' : ''} ${s.resolved.includes(w.id) ? 'matched' : ''} ${feedback?.result === 'incorrect' && feedback.vocabularyId === w.id ? 'incorrect-choice' : ''}`}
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
                    className={`match-card ${s.resolved.includes(c.id) ? 'matched' : ''} ${feedback?.result === 'incorrect' && feedback.distractorId === c.id ? 'incorrect-choice' : ''}`}
                    disabled={busy || !!feedback || !left || s.resolved.includes(c.id)}
                    onClick={() => submit(c.id, left)}
                  >
                    <kbd>{'ABCDEF'[i]}</kbd>
                    {c.label}
                    {s.resolved.includes(c.id) && <Check size={18} />}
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
              {s.config.furigana && q.exercise !== 'reading' && !q.exercise.startsWith('en-') ? (
                <ruby>
                  {q.prompt}
                  <rt>{target.reading}</rt>
                </ruby>
              ) : (
                q.prompt
              )}
            </div>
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
            {exercise.render === 'choice' ? (
              <div className="answer-options">
                {q.choices.map((c, i) => (
                  <button
                    key={c.id}
                    className={`answer-card ${feedback && c.id === target.id ? 'correct-choice' : ''} ${feedback?.distractorId === c.id ? 'incorrect-choice' : ''}`}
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
          <div className={`feedback feedback-${feedback.result}`} role="status">
            <div>
              <strong>
                {feedback.result === 'correct'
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
        ) : (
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
              disabled={busy || hint}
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
          {attempts.map((a) => (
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
                <small>{(a.durationMs / 1000).toFixed(1)}s</small>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  ) : (
    <Empty title="No answers recorded" />
  );
}
