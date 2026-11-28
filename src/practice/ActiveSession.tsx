import { useEffect, useRef, useState } from 'react';
import { Check, Eye, Lightbulb, SkipForward, LogOut, Clock } from 'lucide-react';
import { useApp } from '../app/context';
import { Button } from '../components/ui';
import { JapaneseInput, finalizeKana } from '../components/JapaneseInput';
import { db } from '../db/database';
import { skillLabels, type Session, type Attempt, type InputCategory } from '../domain/models';
import { registry } from './exercises';
import { submitAnswer, advance, finishSession, acceptManually, revealReading } from './engine';
import { automaticReading, canShowReading, readingKey } from './readings';
import { assessmentLabels } from '../analytics/metrics';
export function ActiveSession({ session: s }: { session: Session }) {
  const { run, settings } = useApp();
  const q = s.questions[s.index];
  const exercise = registry[q.exercise];
  const [answer, setAnswer] = useState('');
  const [left, setLeft] = useState('');
  const [hint, setHint] = useState(s.hintedQuestionIds.includes(q.id));
  const [busy, setBusy] = useState(false);
  const [lastPair, setMatchFlash] = useState<Attempt>();
  const matchFlash = lastPair?.questionId === q.id ? lastPair : undefined;
  const started = useRef(performance.now());
  const composing = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const [elapsed, setElapsed] = useState(0);
  const lock = useRef(false);
  const feedback = s.feedback;
  const deferred =
    s.config.mode !== 'practice' && !!s.config.mode && s.config.feedbackMode === 'deferred';
  const assessment = s.config.mode === 'assessment';
  const exam = !!s.config.mode && s.config.mode !== 'practice';
  function matchingStyle(resolved: boolean, result?: string) {
    if (!resolved) return '';
    return deferred
      ? 'submitted'
      : result === 'correct'
        ? 'matched'
        : result === 'incorrect'
          ? 'incorrect-choice'
          : 'submitted';
  }
  function matchingLabel(result?: string) {
    return deferred
      ? 'Saved'
      : result === 'incorrect'
        ? 'Incorrect'
        : result === 'skipped'
          ? 'Skipped'
          : result === 'revealed'
            ? 'Answer shown'
            : 'Saved';
  }
  const rightResolved = (id: string) =>
    exam ? !!s.matchingChosenIds?.includes(id) : s.resolved.includes(id);
  const rightResult = (id: string) =>
    exam
      ? Object.values(s.matchingResults ?? {}).find((a) => a.choiceId === id)?.result
      : s.matchingResults?.[id]?.result;
  const mentalRevealed = !!s.mentalRevealedIds?.includes(q.id);
  const completed =
    s.questions.slice(0, s.index).reduce((n, q) => n + q.targets.length, 0) + s.resolved.length;
  const target = q.targets[0];
  const productionPrompt =
    q.exercise.startsWith('en-') || (q.exercise === 'mental' && q.recallDirection === 'production');
  const category: InputCategory | undefined =
    q.exercise === 'en-ja-type'
      ? 'production'
      : q.exercise === 'reading'
        ? 'reading'
        : q.exercise === 'sentence-completion'
          ? 'completion'
          : undefined;
  const kanaEnabled = !!category && (settings.kanaInput?.[category] ?? true);
  const readingTarget =
    exercise.render === 'matching' ? q.targets.find((w) => w.id === left) : target;
  const readingVisible =
    !!readingTarget &&
    canShowReading(q, s.config) &&
    (automaticReading(q, s.config) ||
      !!s.readingRevealedKeys?.includes(readingKey(q.id, readingTarget.id)));
  async function showReading() {
    if (readingTarget && !busy) {
      await run(() => revealReading(s.id, q.id, readingTarget.id));
      input.current?.focus();
    }
  }
  useEffect(() => {
    setAnswer('');
    setLeft('');
    setMatchFlash(undefined);
    setHint(s.hintedQuestionIds.includes(q.id));
    started.current = performance.now();
    input.current?.focus();
  }, [q.id]);
  useEffect(() => {
    if (!matchFlash) return;
    const timer = setTimeout(() => setMatchFlash(undefined), 450);
    return () => clearTimeout(timer);
  }, [matchFlash?.id]);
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
    const saved = await run(() =>
      submitAnswer(s.id, id, value, {
        hint,
        durationMs: performance.now() - started.current,
        result,
        assessment: selfAssessment,
        known,
        questionId: q.id,
        revision: s.revision ?? 0,
      }),
    );
    if (saved && exercise.render === 'matching') {
      setMatchFlash(saved);
      setLeft('');
      started.current = performance.now();
    }
    setBusy(false);
    lock.current = false;
  }
  async function next() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    await run(() => advance(s.id, feedback?.id));
    setLeft('');
    setBusy(false);
    lock.current = false;
    input.current?.focus();
  }
  useEffect(() => {
    if (
      deferred ||
      !feedback ||
      feedback.result !== 'correct' ||
      feedback.hint ||
      !s.config.autoAdvanceMs
    )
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
        (e.altKey && e.code !== 'KeyR')
      )
        return;
      if (e.repeat) {
        if (e.key === 'Enter' || e.code === 'Space') e.preventDefault();
        return;
      }
      if (e.altKey && e.code === 'KeyR') {
        if (!feedback && canShowReading(q, s.config)) {
          e.preventDefault();
          void showReading();
        }
        return;
      }
      const tag = (e.target as HTMLElement)?.tagName;
      const editable =
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        (e.target as HTMLElement)?.isContentEditable;
      const button = (e.target as HTMLElement)?.closest('button');
      const primaryKey = e.key === 'Enter' || e.code === 'Space';
      if (primaryKey && feedback && !(editable && e.code === 'Space')) {
        if (button && !button.disabled && !button.hasAttribute('data-practice-primary')) return;
        e.preventDefault();
        void next();
        return;
      }
      if (editable) return;
      if (feedback || busy) return;
      if (primaryKey && button && !button.disabled) return;
      if (exercise.render === 'introduction' && primaryKey) {
        e.preventDefault();
        void submit('', target.id, undefined, undefined, false);
        return;
      }
      if (exercise.render === 'introduction' && (e.key === '1' || e.key === '2')) {
        e.preventDefault();
        void submit('', target.id, undefined, undefined, e.key === '2');
      }
      if (exercise.render === 'mental') {
        if (primaryKey && !mentalRevealed) {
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
          if (c && !rightResolved(c.id)) void submit(c.id, left);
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
          <span className="eyebrow">
            {skillLabels[q.skill].toUpperCase()}{' '}
            {s.config.mode === 'assessment' ? 'ASSESSMENT' : 'PRACTICE'}
          </span>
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
          {!s.config.unlimited && (
            <>
              {' '}
              · {s.planned - completed} remaining ·{' '}
              {
                s.questions.filter(
                  (question) => question.phase === 'corrective' || question.phase === 'followup',
                ).length
              }{' '}
              added follow-ups
            </>
          )}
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
            {readingVisible && <p lang="ja">{target.reading}</p>}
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
                  aria-label="Study this word"
                  onClick={() => submit('', target.id, undefined, undefined, false)}
                >
                  Study this word <kbd>Enter / Space</kbd>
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
                    className={`match-card japanese-card ${left === w.id ? 'selected' : ''} ${matchingStyle(s.resolved.includes(w.id), s.matchingResults?.[w.id]?.result)} ${!deferred && matchFlash?.result === 'incorrect' && matchFlash.vocabularyId === w.id ? 'incorrect-choice' : ''}`}
                    disabled={busy || !!feedback || s.resolved.includes(w.id)}
                    onClick={() => setLeft(left === w.id ? '' : w.id)}
                  >
                    <kbd>{i + 1}</kbd>
                    <span lang="ja">
                      {w.japanese}
                      {((!deferred && s.resolved.includes(w.id)) ||
                        (canShowReading(q, s.config) &&
                          s.readingRevealedKeys?.includes(readingKey(q.id, w.id)))) && (
                        <small>{w.reading}</small>
                      )}
                    </span>
                    {s.resolved.includes(w.id) &&
                      (!deferred && s.matchingResults?.[w.id]?.result === 'correct' ? (
                        <>
                          <Check size={18} />
                          <span className="sr-only">Correct pair</span>
                        </>
                      ) : (
                        <small>{matchingLabel(s.matchingResults?.[w.id]?.result)}</small>
                      ))}
                    {!deferred &&
                      !exam &&
                      matchFlash?.result === 'incorrect' &&
                      matchFlash.vocabularyId === w.id && <small>Try again</small>}
                  </button>
                ))}
              </div>
              <div>
                {q.choices.map((c, i) => (
                  <button
                    key={c.id}
                    className={`match-card ${matchingStyle(rightResolved(c.id), rightResult(c.id))} ${!deferred && matchFlash?.result === 'incorrect' && matchFlash.distractorId === c.id ? 'incorrect-choice' : ''}`}
                    disabled={busy || !!feedback || !left || rightResolved(c.id)}
                    onClick={() => submit(c.id, left)}
                  >
                    <kbd>{'ABCDEF'[i]}</kbd>
                    {c.label}
                    {rightResolved(c.id) &&
                      (!deferred && rightResult(c.id) === 'correct' ? (
                        <Check size={18} />
                      ) : (
                        <small>{matchingLabel(rightResult(c.id))}</small>
                      ))}
                    {!deferred &&
                      !exam &&
                      matchFlash?.result === 'incorrect' &&
                      matchFlash.distractorId === c.id && <small>Try again</small>}
                  </button>
                ))}
              </div>
            </div>
            <p role="status" className="muted">
              {deferred
                ? 'Pairs save automatically. Feedback appears after finishing.'
                : matchFlash?.result === 'incorrect'
                  ? exam
                    ? 'Incorrect pair saved. Continue with another word.'
                    : 'Incorrect pair. Try another pairing.'
                  : 'Correct pairs stay marked. Continue selecting cards.'}
            </p>
          </>
        ) : (
          <>
            <div
              className={`question-prompt ${productionPrompt ? 'english-prompt' : ''}`}
              lang={productionPrompt ? 'en' : 'ja'}
            >
              {readingVisible &&
              !q.example?.targetVocabularyId &&
              q.exercise !== 'reading' &&
              !q.exercise.startsWith('en-') ? (
                <ruby>
                  {q.prompt}
                  <rt>{target.reading}</rt>
                </ruby>
              ) : q.exercise === 'context-meaning' && q.example?.targetSurface ? (
                q.prompt.split(q.example.targetSurface).map((part, i) => (
                  <span key={i}>
                    {i > 0 && <mark>{q.example!.targetSurface}</mark>}
                    {part}
                  </span>
                ))
              ) : (
                q.prompt
              )}
            </div>
            {readingVisible && q.example?.targetVocabularyId && (
              <p className="muted revealed-reading" lang="ja">
                {target.reading}
              </p>
            )}
            {(q.exercise === 'sentence-completion' || q.exercise === 'sentence-choice') &&
              q.contextualVariant !== 'japanese-only' &&
              q.example?.translation && (
                <p className="context-translation" lang="en">
                  {q.example.translation}
                </p>
              )}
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
                    : q.exercise === 'sentence-completion'
                      ? 'Type the missing Japanese expression using the authored conjugation.'
                      : q.exercise === 'context-meaning'
                        ? 'Type the target expression’s English meaning in this sentence.'
                        : exercise.render === 'mental'
                          ? 'Recall first, then reveal and assess yourself.'
                          : 'Choose one answer below.'}
            </p>
            {category && (
              <p className="muted input-note">
                Built-in input converts romaji to kana only.{' '}
                {q.exercise === 'en-ja-type' && !q.acceptKana
                  ? 'Use your system IME for the required kanji written form.'
                  : 'Use your system IME when you need kanji.'}
              </p>
            )}
            {exercise.render === 'mental' ? (
              <div className="panel">
                <p>
                  Recall{' '}
                  {q.recallDirection === 'production'
                    ? 'the Japanese word'
                    : q.recallDirection === 'reading'
                      ? 'the reading'
                      : 'the meaning'}{' '}
                  mentally or aloud before revealing. Your response is self-assessed.
                </p>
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
                    Reveal for self-assessment <kbd>Enter / Space</kbd>
                  </Button>
                ) : (
                  <>
                    <h2>{q.expected.join(' / ')}</h2>
                    <p lang="ja">
                      {target.japanese} · {target.reading}
                    </p>
                    <p>{target.meanings.join(' / ')}</p>
                    {q.equivalents?.length ? (
                      <p>
                        Other entries with this meaning are also reasonable:{' '}
                        {q.equivalents.join(' / ')}. Rate your own retrieval honestly.
                      </p>
                    ) : null}
                    {q.example && (
                      <p>
                        <span lang="ja">{q.example.japanese}</span> · {q.example.translation}
                      </p>
                    )}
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
                  if (!composing.current && answer.trim() && !feedback) {
                    const finalized = finalizeKana(input.current?.value ?? answer, kanaEnabled);
                    setAnswer(finalized);
                    void submit(finalized);
                  }
                }}
              >
                <JapaneseInput
                  inputRef={input}
                  enabled={kanaEnabled}
                  showToggle={!!category}
                  onToggle={() => {
                    if (category)
                      void run(() =>
                        db.settings.update('user', {
                          kanaInput: {
                            production: settings.kanaInput?.production ?? true,
                            reading: settings.kanaInput?.reading ?? true,
                            completion: settings.kanaInput?.completion ?? true,
                            [category]: !kanaEnabled,
                          },
                        }),
                      );
                  }}
                  aria-label="Your answer"
                  autoComplete="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  lang={category ? 'ja' : 'en'}
                  placeholder={!category ? 'Type the English meaning…' : 'ここに入力…'}
                  value={answer}
                  disabled={busy || !!feedback}
                  onValueChange={setAnswer}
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
                        composing.current ||
                        e.repeat)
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
        {!feedback && !mentalRevealed && canShowReading(q, s.config) && readingTarget && (
          <div className="reading-control">
            {readingVisible && exercise.render === 'matching' && (
              <span lang="ja">
                {readingTarget.japanese} · {readingTarget.reading}
              </span>
            )}
            {!readingVisible && (
              <Button variant="ghost" disabled={busy} onClick={() => showReading()}>
                Show reading <span className="key-hint">Alt+R</span>
              </Button>
            )}
          </div>
        )}
        {hint && !feedback && (
          <p className="hint">
            Hint:{' '}
            {q.example?.targetVocabularyId &&
            !['en-ja-type', 'context-meaning'].includes(q.exercise)
              ? q.example.translation
              : ''}
            {exercise.render === 'matching'
              ? 'Start with a word you recognize.'
              : q.exercise === 'ja-en-type'
                ? `Starts with “${q.expected[0].slice(0, 2)}”.`
                : q.exercise === 'en-ja-type'
                  ? `Starts with “${target.japanese[0]}”.`
                  : q.exercise === 'reading'
                    ? `Meaning: ${target.meanings.join(' / ')}.`
                    : `Part of speech: ${target.partOfSpeech || 'unspecified'}`}
          </p>
        )}
        {productionPrompt && !!q.equivalents?.length && !feedback && (
          <p className="muted">
            This meaning also names other entries. Stored alternatives are accepted; they do not
            verify the selected target.
          </p>
        )}
        {feedback ? (
          <div
            className={`feedback feedback-${deferred ? 'saved' : feedback.assessment ? 'self-assessed' : feedback.result}`}
            role="status"
          >
            {deferred ? (
              <p>Answer saved. Feedback will appear in your results.</p>
            ) : (
              <div>
                <strong>
                  {feedback.assessment
                    ? `Self-assessment: ${assessmentLabels[feedback.assessment]}`
                    : feedback.known !== undefined
                      ? 'Word studied. Self-reported familiarity is not an objectively correct answer.'
                      : feedback.result === 'correct'
                        ? feedback.hint
                          ? 'Correct with a hint'
                          : feedback.readingAssisted
                            ? 'Correct with reading assistance'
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
                  {feedback.result === 'incorrect' && <>Your answer: {feedback.answer || '—'} · </>}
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
                {q.example?.targetSurface && q.example.targetSurface !== target.japanese && (
                  <p>
                    Dictionary form: <span lang="ja">{target.japanese}</span> · Sentence form:{' '}
                    <span lang="ja">{q.example.targetSurface}</span>
                  </p>
                )}
                {feedback.equivalent && (
                  <p>
                    A valid equivalent answer. No independent success is credited to the target
                    word.
                  </p>
                )}
                {feedback.result === 'incorrect' && exercise.render === 'typing' && (
                  <div className="inline">
                    <Button variant="ghost" onClick={() => run(() => acceptManually(s.id))}>
                      Accept my answer manually
                    </Button>
                    <Button
                      variant="ghost"
                      onClick={() => {
                        if (
                          confirm(
                            `Add “${feedback.answer}” as an explicitly accepted answer for ${q.example?.targetVocabularyId && ['context-meaning', 'sentence-completion'].includes(q.exercise) ? 'this authored example' : 'this vocabulary entry'}? Check the spelling and intended sense. This attempt remains a manual override.`,
                          )
                        )
                          void run(() => acceptManually(s.id, feedback.answer));
                      }}
                    >
                      {q.exercise === 'ja-en-type'
                        ? 'Accept & add alternative meaning'
                        : 'Accept & save alternative answer'}
                    </Button>
                  </div>
                )}
              </div>
            )}
            <Button data-practice-primary disabled={busy} onClick={() => next()}>
              {s.index === s.questions.length - 1 &&
              s.resolved.length === q.targets.length &&
              !s.config.unlimited
                ? 'See results'
                : exercise.render === 'matching' && s.resolved.length < q.targets.length
                  ? 'Continue matching'
                  : 'Next question'}
              <span className="key-hint">Enter / Space</span>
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
          ? '1–6 selects a Japanese word · A–F selects its meaning · Pairs save and advance automatically'
          : exercise.render === 'choice'
            ? '1–4 selects an answer · Enter or Space continues'
            : exercise.render === 'mental'
              ? 'Enter or Space reveals · 1 Did not know · 2 Partially knew · 3 Knew it · Assessment advances automatically'
              : exercise.render === 'introduction'
                ? 'Enter or Space studies and continues · 1 Study · 2 Already known'
                : 'Enter checks your answer · Enter or Space continues after feedback'}
      </p>
    </div>
  );
}
