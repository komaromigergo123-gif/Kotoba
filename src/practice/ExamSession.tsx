import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, SkipForward } from 'lucide-react';
import { useApp } from '../app/context';
import { useConfirm } from '../components/ConfirmDialog';
import { JapaneseInput, finalizeKana } from '../components/JapaneseInput';
import { Button } from '../components/ui';
import { db } from '../db/database';
import type { ExamResponse, InputCategory, Question, Session } from '../domain/models';
import { touchPackActivity } from '../guided/activity';
import { examSectionNames } from '../progression/policy';
import { useStudyTime } from '../study/useStudyTime';
import { examSectionTasks } from './ExamEntrance';
import {
  enterExamSection,
  examSectionAt,
  saveExamResponse,
  submitExam,
  type ExamResponseChange,
} from './examSession';
import { ExerciseActions, ExerciseHeader } from './ExerciseHeader';
import { ExerciseStage } from './ExerciseStage';
import { wordTileActions } from './shortcutPolicy';
import { ShortcutKey } from './ShortcutKey';
import { useShortcuts } from './shortcuts';
import { useImmersiveLearning } from './useImmersiveLearning';
import { WordBuilding } from './WordBuilding';

type Sectioned = Session & { exam: NonNullable<Session['exam']> };
type Handle = {
  /** The change the current answer makes to the saved response, if any. */
  change: () => ExamResponseChange | undefined;
};
const AUTOSAVE_MS = 700;

/**
 * A sectioned final exam (D14): four consecutive sections, each introduced once, with editable
 * draft responses until Submit exam. Nothing is checked or shown as correct before submission.
 */
export function ExamSession({ session: s }: { session: Sectioned }) {
  useImmersiveLearning();
  const navigate = useNavigate();
  const { run, packs } = useApp();
  const packId = s.officialExam!.packId;
  const pack = packs.find(({ id }) => id === packId);
  const q = s.questions[s.index];
  const section = examSectionAt(s, s.index);
  const entered = s.exam.entered.includes(section.section);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const current = useRef<Handle>(null);
  const [confirm, confirmation] = useConfirm();
  useStudyTime({ sessionId: s.id, packId, exercise: q.exercise });
  useEffect(() => {
    void run(() => touchPackActivity([packId]));
  }, [s.id]);
  async function act(operation: () => Promise<unknown>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      await run(operation);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const go = (index: number) => act(() => saveExamResponse(s.id, current.current?.change(), index));
  const last = s.index === s.questions.length - 1;
  const responses = (change = current.current?.change()) => {
    const next = { ...s.exam.responses };
    if (change?.response) next[change.questionId] = { ...change.response, updatedAt: '' };
    else if (change) delete next[change.questionId];
    return next;
  };
  function submit() {
    if (lock.current) return;
    const change = current.current?.change();
    const saved = Object.values(responses(change));
    const skipped = saved.filter((r) => r.kind === 'skip').length;
    const answered = saved.length - skipped;
    const unanswered = s.questions.length - saved.length;
    void confirm({
      title: 'Submit exam?',
      message: (
        <>
          <span className="confirm-summary">
            {answered} of {s.questions.length} answered
            {skipped > 0 && ` · ${skipped} skipped`}
            {unanswered > 0 && ` · ${unanswered} unanswered`}
          </span>
          {unanswered > 0
            ? 'Unanswered questions receive no credit, and an incomplete exam cannot pass. '
            : ''}
          You cannot change your answers after submitting.
        </>
      ),
      confirmLabel: 'Submit exam',
      action: () => act(() => submitExam(s.id, change)),
    });
  }
  function next() {
    if (last) submit();
    else void go(s.index + 1);
  }
  function skip() {
    const response = current.current?.change();
    void act(() =>
      saveExamResponse(
        s.id,
        {
          questionId: q.id,
          response: { kind: 'skip', answer: '', durationMs: response?.response?.durationMs ?? 0 },
        },
        last ? undefined : s.index + 1,
      ),
    );
  }
  function leave() {
    void act(async () => {
      await saveExamResponse(s.id, current.current?.change());
      await touchPackActivity([packId]);
      navigate(`/packs/${packId}`);
    });
  }
  useShortcuts({
    next:
      !entered && !busy ? () => void act(() => enterExamSection(s.id, section.section)) : undefined,
    skip: entered && !busy ? skip : undefined,
  });
  const total = s.questions.length;
  const answeredCount = Object.keys(s.exam.responses).length;
  return (
    <div className="practice-active exam-session">
      <ExerciseHeader
        activity="Final exam"
        details={pack && { packName: pack.name }}
        busy={busy}
        finishLabel="Submit exam"
        onExit={leave}
        onFinish={submit}
      />
      <div className="exam-progress">
        <div className="exercise-progress-label">
          <h2>{examSectionNames[section.exercise]}</h2>
          <span className="muted">
            Section {section.section + 1} of {s.exam.sections.length}
          </span>
          <span className="exercise-count">
            {answeredCount} / {total} saved
          </span>
        </div>
        <ExamMarkers session={s} busy={busy} onSelect={(index) => void go(index)} />
      </div>
      <ExerciseStage layoutKey={entered ? q.id : `section-${section.section}`}>
        {entered ? (
          <>
            <ExamQuestion
              key={q.id}
              ref={current}
              session={s}
              question={q}
              saved={s.exam.responses[q.id]}
              busy={busy}
              onNext={next}
            />
            <div className="exam-navigation">
              <Button
                variant="secondary"
                disabled={busy || s.index === 0}
                onClick={() => void go(s.index - 1)}
              >
                <ArrowLeft size={16} aria-hidden="true" /> Previous
              </Button>
              <Button variant="ghost" disabled={busy} onClick={skip}>
                <SkipForward size={16} aria-hidden="true" /> Skip{' '}
                <ShortcutKey action="skip" active={!busy} />
              </Button>
              <Button data-practice-primary disabled={busy} onClick={next}>
                {last ? 'Submit exam' : 'Next question'}{' '}
                {!last && <ArrowRight size={16} aria-hidden="true" />}
                <ShortcutKey
                  action="submit"
                  active={!busy}
                  answerInput={q.exercise !== 'word-building'}
                  submitActive={!busy}
                />
              </Button>
            </div>
          </>
        ) : (
          <section
            className="question-area exam-transition"
            data-renderer="transition"
            data-deferred
            aria-labelledby="exam-section-title"
          >
            <p className="muted">
              Section {section.section + 1} of {s.exam.sections.length}
            </p>
            <h2 id="exam-section-title">{examSectionNames[section.exercise]}</h2>
            <p>{examSectionTasks[section.exercise]}</p>
            <p className="muted">
              {section.count} {section.count === 1 ? 'question' : 'questions'}
            </p>
            <Button
              data-practice-primary
              disabled={busy}
              onClick={() => void act(() => enterExamSection(s.id, section.section))}
            >
              Continue <ShortcutKey action="next" active={!busy} />
            </Button>
          </section>
        )}
        <ExerciseActions busy={busy} finishLabel="Submit exam" onFinish={submit} />
      </ExerciseStage>
      {confirmation}
    </div>
  );
}

/** One marker per question, grouped by section; each opens its question. */
function ExamMarkers({
  session: s,
  busy,
  onSelect,
}: {
  session: Sectioned;
  busy: boolean;
  onSelect: (index: number) => void;
}) {
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const marker = row.current?.querySelector<HTMLElement>('[aria-current="step"]');
    const scroller = row.current;
    if (!marker || !scroller || scroller.scrollWidth <= scroller.clientWidth) return;
    // Keep the current marker in view on phones without scrolling the page.
    const left = marker.offsetLeft - scroller.clientWidth / 2 + marker.offsetWidth / 2;
    scroller.scrollTo({ left, behavior: 'instant' });
  }, [s.index]);
  let start = 0;
  return (
    <nav className="exam-markers" aria-label="Exam questions">
      <div className="exam-markers-row" ref={row}>
        {s.exam.sections.map((section, sectionIndex) => {
          const first = start;
          start += section.count;
          const name = examSectionNames[section.exercise];
          return (
            <div
              key={section.exercise}
              className="exam-marker-section"
              role="group"
              aria-label={name}
              style={{ flexGrow: section.count }}
              data-current={s.index >= first && s.index < start ? true : undefined}
            >
              <span className="exam-marker-name" aria-hidden="true">
                {sectionIndex + 1}. {name}
              </span>
              <div className="exam-marker-list">
                {s.questions.slice(first, start).map((question, offset) => {
                  const index = first + offset;
                  const response = s.exam.responses[question.id];
                  const state = response
                    ? response.kind === 'skip'
                      ? 'skipped'
                      : 'answered'
                    : 'unanswered';
                  return (
                    <button
                      key={question.id}
                      type="button"
                      className="exam-marker"
                      data-state={state}
                      aria-current={index === s.index ? 'step' : undefined}
                      aria-label={`Question ${index + 1}, ${state}`}
                      title={`Question ${index + 1} · ${state}`}
                      disabled={busy}
                      onClick={() => index !== s.index && onSelect(index)}
                    >
                      <span className="exam-marker-number">{index + 1}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </nav>
  );
}

const categories: Partial<Record<Question['exercise'], InputCategory>> = {
  reading: 'reading',
  'sentence-completion': 'completion',
};

/** The current question and its editable answer; saved drafts restore it. */
const ExamQuestion = forwardRef<
  Handle,
  {
    session: Sectioned;
    question: Question;
    saved?: ExamResponse;
    busy: boolean;
    onNext: () => void;
  }
>(function ExamQuestion({ session: s, question: q, saved, busy, onNext }, ref) {
  const { run, settings } = useApp();
  const building = q.exercise === 'word-building';
  const category = categories[q.exercise];
  const kanaEnabled = !!category && (settings.kanaInput?.[category] ?? true);
  const tiles = q.tiles ?? [];
  const [text, setText] = useState(saved?.kind === 'answer' && !building ? saved.answer : '');
  const [selected, setSelected] = useState<number[]>(
    saved?.kind === 'answer' && building ? (saved.tiles ?? []) : [],
  );
  const input = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  const shown = useRef(performance.now());
  // Time on this question adds to the time of earlier visits, never to an autosaved total.
  const before = useRef(saved?.durationMs ?? 0);
  const elapsed = () => before.current + performance.now() - shown.current;
  function change(value = input.current?.value ?? text): ExamResponseChange | undefined {
    const answer = building
      ? selected.map((i) => tiles[i]).join('')
      : finalizeKana(value, kanaEnabled).trim();
    if (!answer) {
      // Clearing an answer leaves the question unanswered; a skip stays a skip.
      return saved?.kind === 'answer' ? { questionId: q.id } : undefined;
    }
    if (
      saved?.kind === 'answer' &&
      saved.answer === answer &&
      JSON.stringify(saved.tiles) === JSON.stringify(building ? selected : undefined)
    )
      return undefined;
    return {
      questionId: q.id,
      response: {
        kind: 'answer',
        answer,
        tiles: building ? selected : undefined,
        durationMs: elapsed(),
      },
    };
  }
  useImperativeHandle(ref, () => ({ change: () => change() }));
  // Drafts are saved while the learner types, so a closed tab keeps them.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const timer = setTimeout(() => {
      if (composing.current) return;
      const pending = change();
      if (pending) void run(() => saveExamResponse(s.id, pending));
    }, AUTOSAVE_MS);
    return () => clearTimeout(timer);
  }, [text, selected.join()]);
  useEffect(() => {
    if (!matchMedia('(pointer: coarse)').matches && !document.querySelector('[role="dialog"]'))
      input.current?.focus({ preventScroll: true });
    if (matchMedia('(max-width: 640px)').matches) window.scrollTo({ top: 0, behavior: 'instant' });
  }, []);
  const proceed = () => {
    if (!busy && !composing.current) onNext();
  };
  const select = (i: number) => {
    if (!busy && !selected.includes(i)) setSelected([...selected, i]);
  };
  useShortcuts(
    {
      submit: busy ? undefined : proceed,
      removeTile:
        building && !busy && selected.length ? () => setSelected(selected.slice(0, -1)) : undefined,
      ...Object.fromEntries(
        wordTileActions.map((action, i) => [
          action,
          building && !busy && i < tiles.length ? () => select(i) : undefined,
        ]),
      ),
    },
    { composing: () => composing.current },
  );
  const english = building;
  const contextual = q.exercise === 'sentence-completion';
  return (
    <section
      className="question-area"
      data-renderer={building ? 'word-building' : 'typing'}
      data-exercise={q.exercise}
      data-deferred
    >
      <div
        className={`question-prompt ${english ? 'english-prompt' : ''} ${contextual ? 'contextual-prompt' : ''}`}
        lang={english ? 'en' : 'ja'}
      >
        {q.prompt}
      </div>
      {contextual && q.contextualVariant !== 'japanese-only' && q.example?.translation && (
        <p className="context-translation" lang="en">
          {q.example.translation}
        </p>
      )}
      <p className="muted">
        {q.exercise === 'reading'
          ? 'Type the kana reading.'
          : contextual
            ? 'Type the missing expression.'
            : building
              ? 'Build the word from the tiles.'
              : 'Type the English meaning.'}
      </p>
      {building ? (
        <WordBuilding
          tiles={tiles}
          selected={selected}
          disabled={busy}
          onSelect={select}
          onRemove={(index) => setSelected(selected.filter((i) => i !== index))}
          onClear={() => setSelected([])}
        />
      ) : (
        <form
          className="answer-form"
          onSubmit={(e) => {
            e.preventDefault();
            proceed();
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
            data-practice-answer
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            lang={category ? 'ja' : 'en'}
            placeholder={category ? 'ここに入力…' : 'Type the English meaning…'}
            value={text}
            disabled={busy}
            onValueChange={setText}
            onCompositionStart={() => {
              composing.current = true;
            }}
            onCompositionEnd={() => {
              composing.current = false;
            }}
            onBlur={() => {
              composing.current = false;
            }}
          />
        </form>
      )}
      {saved?.kind === 'skip' && !text && !selected.length && (
        <p className="muted exam-skipped-note">Skipped. Answer it to replace the skip.</p>
      )}
    </section>
  );
});
