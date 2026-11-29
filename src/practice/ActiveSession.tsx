import { bindings, eventBinding } from './shortcutPolicy';
import { useSessionAudio } from '../pronunciation/useSessionAudio';
import { speech } from '../pronunciation/speech';
import { vocabularySpeech } from '../pronunciation/policy';
import { useEffect, useRef, useState } from 'react';
import { Check, Eye, Lightbulb, SkipForward, LogOut, Clock } from 'lucide-react';
import { useApp } from '../app/context';
import { VocabularyFeedback } from './VocabularyFeedback';
import { useShortcuts, useShortcutLabel } from './shortcuts';
import { UndoButton } from './UndoButton';
import { undoScope } from './undo';
import { PracticeEditor } from './PracticeEditor';
import { Button } from '../components/ui';
import { JapaneseInput, finalizeKana } from '../components/JapaneseInput';
import { db } from '../db/database';
import { skillLabels, type Session, type Attempt, type InputCategory } from '../domain/models';
import { registry } from './exercises';
import { submitAnswer, advance, finishSession, acceptManually, revealReading } from './engine';
import { automaticReading, canShowReading, readingKey } from './readings';
import { assessmentLabels } from '../analytics/metrics';
import { RecallCard } from './RecallCard';
import { useNavigate } from 'react-router-dom';
import { useImmersiveLearning } from './useImmersiveLearning';
export function ActiveSession({ session: s, onPause }: { session: Session; onPause?: () => void }) {
  useImmersiveLearning();
  const navigate = useNavigate();
  const { run, settings } = useApp();
  const key = useShortcutLabel();
  const [editing, setEditing] = useState(false);
  const q = s.questions[s.index];
  const exercise = registry[q.exercise];
  const [answer, setAnswer] = useState('');
  const [left, setLeft] = useState('');
  const audio = useSessionAudio(s, left);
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
  const assessment = s.config.mode === 'assessment' || s.config.guidedCheck;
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
    speech.cancel();
    lock.current = true;
    setBusy(true);
    await audio.settled();
    const saved = await run(() =>
      submitAnswer(s.id, id, value, {
        hint,
        audioAssisted: audio.wasAssisted(id),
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
    speech.cancel();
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
      editing ||
      !s.config.autoAdvanceMs
    )
      return;
    const timer = setTimeout(() => {
      if (!document.querySelector('[role="dialog"]')) void next();
    }, s.config.autoAdvanceMs);
    return () => clearTimeout(timer);
  }, [feedback?.id, s.config.autoAdvanceMs, editing]);
  const revealMental = () =>
    void run(() =>
      db.sessions.update(s.id, { mentalRevealedIds: [...(s.mentalRevealedIds ?? []), q.id] }),
    );
  const submitTyped = () => {
    if (!answer.trim() || feedback || composing.current) return;
    const finalized = finalizeKana(input.current?.value ?? answer, kanaEnabled);
    setAnswer(finalized);
    void submit(finalized);
  };
  const available = !busy && !feedback && !editing;
  const showHint = () => {
    setHint(true);
    void run(() =>
      db.sessions.update(s.id, { hintedQuestionIds: [...new Set([...s.hintedQuestionIds, q.id])] }),
    );
  };
  useShortcuts(
    {
      next: feedback && !busy ? () => void next() : undefined,
      submit: available && exercise.render === 'typing' ? submitTyped : undefined,
      reveal:
        available && !mentalRevealed && !assessment && !deferred
          ? exercise.render === 'mental'
            ? revealMental
            : exercise.render !== 'introduction'
              ? () => void submit('', nextTarget?.id, 'revealed')
              : undefined
          : available && exercise.render === 'mental' && !mentalRevealed
            ? revealMental
            : undefined,
      unknown:
        available && mentalRevealed
          ? () => void submit('', target.id, undefined, 'did-not-know')
          : undefined,
      partial:
        available && mentalRevealed
          ? () => void submit('', target.id, undefined, 'partial')
          : undefined,
      known:
        available && mentalRevealed
          ? () => void submit('', target.id, undefined, 'knew')
          : undefined,
      study:
        available && exercise.render === 'introduction'
          ? () => void submit('', target.id, undefined, undefined, false)
          : undefined,
      alreadyKnown:
        available && exercise.render === 'introduction'
          ? () => void submit('', target.id, undefined, undefined, true)
          : undefined,
      reading:
        available && !mentalRevealed && canShowReading(q, s.config)
          ? () => void showReading()
          : undefined,
      skip:
        available && !mentalRevealed && !['mental', 'introduction'].includes(exercise.render)
          ? () => void submit('', nextTarget?.id, 'skipped')
          : undefined,
      hint:
        available &&
        !hint &&
        !assessment &&
        !deferred &&
        !['mental', 'introduction'].includes(exercise.render)
          ? showHint
          : undefined,
      ...Object.fromEntries(
        q.choices.map((c, i) => [
          'choice' + (i + 1),
          available && exercise.render === 'choice' ? () => void submit(c.id) : undefined,
        ]),
      ),
      ...Object.fromEntries(
        q.targets.map((w, i) => [
          'left' + (i + 1),
          available && exercise.render === 'matching' && !s.resolved.includes(w.id)
            ? () => setLeft(w.id)
            : undefined,
        ]),
      ),
      ...Object.fromEntries(
        q.choices.map((c, i) => [
          'right' + (i + 1),
          available && exercise.render === 'matching' && left && !rightResolved(c.id)
            ? () => void submit(c.id, left)
            : undefined,
        ]),
      ),
    },
    { composing: () => composing.current },
  );
  function leave(completed = false) {
    if (!completed) {
      if (onPause) onPause();
      else navigate('/');
      return;
    }
    if (confirm('Finish this session and see your results?')) void run(() => finishSession(s.id));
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
          <UndoButton scope={undoScope(s)} disabled={busy || editing} />
          {s.config.timer && (
            <span>
              <Clock size={15} />
              {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')}
            </span>
          )}
          {!s.guided && (
            <Button variant="ghost" disabled={busy} onClick={() => leave(false)}>
              <LogOut size={17} />
              Exit
            </Button>
          )}
          {(!s.guided || s.guided.phase === 'difficult') && (
            <Button variant="secondary" disabled={busy} onClick={() => leave(true)}>
              Finish session
            </Button>
          )}
        </div>
      </div>
      <div className="progress-caption">
        <span>
          {completed} {s.config.unlimited ? 'questions completed' : `of ${s.planned} questions`}
          {!s.config.unlimited && (
            <>
              {' '}
              · {s.planned - completed} remaining ·{' '}
              {
                s.questions.filter(
                  (question) => question.phase === 'corrective' || question.phase === 'followup',
                ).length
              }{' '}
              follow-ups
            </>
          )}
        </span>
        <span>
          {s.config.unlimited ? 'Unlimited' : `${Math.round((completed / s.planned) * 100)}%`}
        </span>
      </div>
      <div className="progress-track">
        <div style={{ width: `${(completed / s.planned) * 100}%` }} />
      </div>
      <section className="question-area" key={q.id}>
        <div className="eyebrow">
          {q.exercise === 'reading'
            ? 'TYPE THE KANA READING'
            : exercise.render === 'choice'
              ? 'CHOOSE THE CORRECT ANSWER'
              : ''}
        </div>
        {q.phase === 'corrective' && <p className="muted">Retry</p>}
        {exercise.render === 'introduction' ? (
          <div className="word-detail">
            <VocabularyFeedback
              word={target}
              example={q.example}
              showReading={readingVisible}
              wordAudio={audio.button(vocabularySpeech(target))}
              sentenceAudio={q.example && audio.button(q.example.japanese, target.id, 'sentence')}
            />
            {!feedback && (
              <div className="inline">
                <Button
                  disabled={busy}
                  aria-label="Study this word"
                  onClick={() => submit('', target.id, undefined, undefined, false)}
                >
                  Study this word <kbd>{key('study')}</kbd>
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
            <p className="muted">Select a Japanese word, then its English meaning.</p>
            <div className="matching-board">
              <div>
                {q.targets.map((w, i) => (
                  <div className="match-item" key={w.id}>
                    <button
                      className={`match-card japanese-card ${left === w.id ? 'selected' : ''} ${matchingStyle(s.resolved.includes(w.id), s.matchingResults?.[w.id]?.result)} ${!deferred && matchFlash?.result === 'incorrect' && matchFlash.vocabularyId === w.id ? 'incorrect-choice' : ''}`}
                      disabled={busy || !!feedback || s.resolved.includes(w.id)}
                      onClick={() => setLeft(left === w.id ? '' : w.id)}
                    >
                      <kbd>{key('left' + (i + 1))}</kbd>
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
                    {audio.button(vocabularySpeech(w), w.id)}
                    {!exam && s.resolved.includes(w.id) && (
                      <PracticeEditor compact session={s} wordId={w.id} onOpenChange={setEditing} />
                    )}
                  </div>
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
                    <kbd>{key('right' + (i + 1))}</kbd>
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
                  : ''}
            </p>
          </>
        ) : (
          <>
            <div
              className={`question-prompt ${productionPrompt ? 'english-prompt' : ''} ${['context-meaning', 'sentence-completion', 'sentence-choice'].includes(q.exercise) ? 'contextual-prompt' : ''}`}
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
              {!productionPrompt &&
                !(q.exercise === 'mental' && q.recallDirection === 'reading') &&
                !['reading', 'sentence-completion', 'sentence-choice'].includes(q.exercise) &&
                (q.exercise === 'context-meaning'
                  ? audio.button(q.prompt, target.id, 'sentence')
                  : audio.button(vocabularySpeech(target)))}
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
                  ? 'Type the Japanese word (kana accepted).'
                  : 'Type the Japanese word (written form required).'
                : q.exercise === 'ja-en-type'
                  ? 'Type any accepted English meaning.'
                  : q.exercise === 'reading'
                    ? 'Type the reading.'
                    : q.exercise === 'sentence-completion'
                      ? 'Type the missing expression.'
                      : q.exercise === 'context-meaning'
                        ? 'Type the highlighted expression’s meaning.'
                        : exercise.render === 'mental'
                          ? ''
                          : ''}
            </p>
            {exercise.render === 'mental' ? (
              <RecallCard
                word={target}
                direction={q.recallDirection}
                example={q.example}
                expected={q.expected}
                equivalents={q.equivalents}
                audio={(text, kind) => audio.button(text, target.id, kind)}
                revealed={mentalRevealed}
                busy={busy || !!feedback}
                onReveal={() =>
                  void run(() =>
                    db.sessions.update(s.id, {
                      mentalRevealedIds: [...(s.mentalRevealedIds ?? []), q.id],
                    }),
                  )
                }
                onRate={(i) =>
                  void submit(
                    '',
                    target.id,
                    undefined,
                    (['did-not-know', 'partial', 'knew'] as const)[i],
                  )
                }
              />
            ) : exercise.render === 'choice' ? (
              <div className="answer-options">
                {q.choices.map((c, i) => (
                  <div className="choice-item" key={c.id}>
                    <button
                      className={`answer-card ${!deferred && feedback && c.id === target.id ? 'correct-choice' : ''} ${!deferred && feedback?.distractorId === c.id ? 'incorrect-choice' : ''}`}
                      disabled={busy || !!feedback}
                      onClick={() => submit(c.id)}
                    >
                      <kbd>{key('choice' + (i + 1))}</kbd>
                      <span lang={q.exercise === 'en-ja-choice' ? 'ja' : 'en'}>{c.label}</span>
                    </button>
                    {q.exercise === 'en-ja-choice' &&
                      audio.button(c.reading || c.label, target.id, 'option')}
                  </div>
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
                      (!bindings(settings.shortcuts, 'submit').includes(
                        eventBinding(e.nativeEvent),
                      ) ||
                        e.nativeEvent.isComposing ||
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
        {mentalRevealed && !assessment && !deferred && (
          <PracticeEditor
            session={s}
            wordId={target.id}
            exampleId={q.example?.id}
            onOpenChange={setEditing}
          />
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
                Show reading <span className="key-hint">{key('reading')}</span>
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
                      ? 'Word studied'
                      : feedback.result === 'correct'
                        ? feedback.hint
                          ? 'Correct with a hint'
                          : feedback.readingAssisted
                            ? 'Correct with reading assistance'
                            : feedback.audioAssisted
                              ? 'Correct with audio assistance'
                              : 'Correct'
                        : feedback.result === 'incorrect'
                          ? 'Incorrect'
                          : feedback.result === 'manual'
                            ? 'Accepted by you.'
                            : feedback.result === 'skipped'
                              ? 'Skipped'
                              : 'Answer revealed.'}
                </strong>
                <VocabularyFeedback
                  word={q.targets.find((w) => w.id === feedback.vocabularyId) ?? target}
                  example={q.example}
                  contextual={[
                    'context-meaning',
                    'sentence-completion',
                    'sentence-choice',
                  ].includes(q.exercise)}
                  submitted={feedback.result === 'incorrect' ? feedback.answer : undefined}
                  wordAudio={
                    q.exercise === 'en-ja-type' ||
                    (q.exercise === 'mental' && productionPrompt) ||
                    q.exercise === 'reading' ||
                    ['sentence-completion', 'sentence-choice', 'context-meaning'].includes(
                      q.exercise,
                    )
                      ? audio.button(
                          vocabularySpeech(
                            q.targets.find((w) => w.id === feedback.vocabularyId) ?? target,
                          ),
                          feedback.vocabularyId,
                        )
                      : undefined
                  }
                  expected={feedback.expected}
                  sentenceAudio={
                    q.example && audio.button(q.example.japanese, target.id, 'sentence')
                  }
                />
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
            {!deferred && !assessment && (
              <PracticeEditor
                session={s}
                wordId={feedback.vocabularyId}
                exampleId={q.example?.id}
                onOpenChange={setEditing}
              />
            )}
            <Button data-practice-primary disabled={busy} onClick={() => next()}>
              {s.index === s.questions.length - 1 &&
              s.resolved.length === q.targets.length &&
              !s.config.unlimited
                ? 'See results'
                : exercise.render === 'matching' && s.resolved.length < q.targets.length
                  ? 'Continue matching'
                  : 'Next question'}
              <span className="key-hint">{key('next')}</span>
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
      {!s.guided && (
        <div className="session-options">
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() => {
              if (confirm('Abandon this session? Submitted answers remain in your history.'))
                void run(() => finishSession(s.id, 'abandoned'));
            }}
          >
            Abandon session
          </Button>
        </div>
      )}
      <p className="keyboard-note">
        {exercise.render === 'typing'
          ? key('submit') + ' checks your answer'
          : exercise.render === 'mental'
            ? key('reveal') +
              ' reveals \u00b7 ' +
              key('unknown') +
              ' Did not know \u00b7 ' +
              key('partial') +
              ' Partially knew \u00b7 ' +
              key('known') +
              ' Knew it'
            : exercise.render === 'matching'
              ? q.targets.map((_, i) => key('left' + (i + 1))).join(', ') +
                ' selects Japanese · ' +
                q.choices.map((_, i) => key('right' + (i + 1))).join(', ') +
                ' selects English'
              : exercise.render === 'choice'
                ? q.choices.map((_, i) => key('choice' + (i + 1))).join(', ') + ' selects an answer'
                : key('study') + ' studies and continues'}{' '}
        {'\u00b7'} {key('next')} continues after feedback
      </p>
    </div>
  );
}
