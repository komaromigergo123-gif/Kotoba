import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { flushSync } from 'react-dom';
import { useNavigate, useNavigationType } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Play, SkipForward } from 'lucide-react';
import { useApp } from '../app/context';
import { useConfirm } from '../components/ConfirmDialog';
import { JapaneseInput, finalizeKana } from '../components/JapaneseInput';
import { Button } from '../components/ui';
import { db } from '../db/database';
import type { ExamResponse, InputCategory, Question, Session } from '../domain/models';
import { touchPackActivity } from '../guided/activity';
import { examSectionNames } from '../progression/policy';
import { useStudyTime } from '../study/useStudyTime';
import { countdown, remaining } from './examTiming';
import { ExamNavigator } from './ExamNavigator';
import {
  clearExamDraft,
  draftOutcome,
  claimExamTab,
  orphanedExamDrafts,
  ownExamDraft,
  readExamDrafts,
  removeExamDraft,
  sweepExamDrafts,
  writeExamDraft,
  type ExamDraft,
} from './examDrafts';
import {
  ExamChangedError,
  examSectionAt,
  responseContent,
  saveExamResponse,
  setExamPaused,
  submitExam,
  type ExamResponseChange,
} from './examSession';
import { ExerciseHeader } from './ExerciseHeader';
import { useExerciseKeyboard } from './useExerciseKeyboard';
import { wordTileActions } from './shortcutPolicy';
import { ShortcutKey } from './ShortcutKey';
import { useSettling, useShortcuts } from './shortcuts';
import { useImmersiveLearning } from './useImmersiveLearning';
import { WordBuilding } from './WordBuilding';
import { SentenceText } from '../furigana/SentenceText';
import { prepareSentences } from '../furigana/analyzer';

type Sectioned = Session & { exam: NonNullable<Session['exam']> };
type Handle = {
  /** The change the current answer makes to the saved response, if any; it is now in flight. */
  take: () => ExamResponseChange | undefined;
  /** A skip of the current question, replacing its saved response. */
  skip: (enteredAt: number) => ExamResponseChange;
  /** A save that included this question committed. */
  committed: (session: Session) => void;
  /** A save was refused because the response changed elsewhere; show the stored one. */
  refused: (change: ExamResponseChange, stored: ExamResponse | undefined) => void;
};
const AUTOSAVE_MS = 700;

/** How a change that could not be saved is reported, so the learner still has both versions. */
export function lostAnswerNotice(response: ExamResponseChange['response'] | ExamDraft['response']) {
  const what = !response
    ? 'clearing your answer'
    : response.kind === 'skip'
      ? 'your skip'
      : `“${response.answer}”`;
  return `Not saved: ${what}. This answer changed in another tab or on another device; the saved answer is shown.`;
}

/**
 * A sectioned final exam with editable responses until Submit exam. Answers are scored
 * and reviewed only after submission.
 *
 * Every write of this tab runs in one queue, and each response save names the response it
 * replaces, so an autosave, navigation, a skip and Submit exam never overtake one another, and
 * an outdated tab or editor is refused instead of overwriting a newer answer. Submit exam first
 * saves the current answer, then confirms exactly the saved state it summarizes: the submission
 * is refused if anything changed after the learner reviewed it.
 */
export function ExamSession({ session: s }: { session: Sectioned }) {
  useImmersiveLearning();
  const navigate = useNavigate();
  const { run, packs } = useApp();
  const packId = s.officialExam!.packId;
  const pack = packs.find(({ id }) => id === packId);
  const q = s.questions[s.index];
  // Sentence readings for this question and the next two (v0.14.11).
  useEffect(() => prepareSentences(s.questions.slice(s.index, s.index + 3)), [s.id, s.index]);
  const section = examSectionAt(s, s.index);
  const keyboardOpen = useExerciseKeyboard();
  const timing = s.exam.timing;
  const deadline = timing?.state === 'running' ? timing.deadline : undefined;
  const paused = timing?.state === 'paused';
  const [, tick] = useState(0);
  const left = timing ? remaining(timing) : undefined;
  const expired = left === 0;
  const [saving, setBusy] = useState(false);
  /**
   * The question is covered as soon as the exam goes into the background (v0.17.0, 24A), before
   * its pause is saved, and stays covered until Resume. A sibling tab and a reopened page show a
   * saved pause the same way.
   */
  const opened = useNavigationType();
  const [covered, setCovered] = useState(opened === 'POP');
  const concealed = !expired && (covered || paused);
  const busy = saving || expired || concealed;
  const [retry, setRetry] = useState(false);
  // A Resume exam link has already asked to resume; a reload, a restored page or browser Back has
  // not (`covered` above). A mounted sibling tab must stay paused.
  const resumeOnOpen = useRef(paused && opened === 'PUSH');
  function resume() {
    void run(async () => {
      const done = await enqueue(async () => {
        const fresh = await db.sessions.get(s.id);
        // An exam that never saved its pause (untimed, or already resumed) only uncovers.
        return (
          fresh?.exam?.timing?.state !== 'paused' || setExamPaused(s.id, fresh.revision ?? 0, false)
        );
      });
      if (done) setCovered(false);
      else setNotice('The exam changed. Reopen it to resume.');
    });
  }
  /** Stop the clock of an exam that went, or was reopened, behind its cover. */
  const pause = (at = Date.now()) =>
    // A pause that cannot be saved is reported: the covered exam would still be running.
    void run(() =>
      enqueue(async () => {
        const fresh = await db.sessions.get(s.id);
        if (fresh?.status === 'active' && fresh.exam?.timing?.state === 'running')
          await setExamPaused(s.id, fresh.revision ?? 0, true, at);
      }),
    );
  useEffect(() => {
    if (covered) pause();
    else if (resumeOnOpen.current) resume();
    resumeOnOpen.current = false;
  }, [s.id]);
  // After Resume the answer is ready to type in again, without opening a touch keyboard.
  const wasConcealed = useRef(concealed);
  // A Submit exam question from before the cover is outdated afterwards: it is not shown again.
  const [covers, setCovers] = useState(0);
  const askedAt = useRef(0);
  useEffect(() => {
    if (concealed) setCovers((n) => n + 1);
    if (wasConcealed.current && !concealed && !matchMedia('(pointer: coarse)').matches)
      document
        .querySelector<HTMLElement>('.exam-session [data-practice-answer]')
        ?.focus({ preventScroll: true });
    wasConcealed.current = concealed;
  }, [concealed]);
  useEffect(() => {
    if (!deadline || expired) return;
    let timer: ReturnType<typeof setTimeout>;
    function schedule(end: number) {
      clearTimeout(timer);
      const ms = end - Date.now();
      if (ms <= 0) return tick((n) => n + 1);
      timer = setTimeout(
        () => {
          tick((n) => n + 1);
          if (end > Date.now()) schedule(end);
        },
        ((ms - 1) % 1000) + 1,
      );
    }
    const update = () => tick((n) => n + 1);
    schedule(deadline);
    document.addEventListener('visibilitychange', update);
    window.addEventListener('pageshow', update);
    window.addEventListener('focus', update);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', update);
      window.removeEventListener('pageshow', update);
      window.removeEventListener('focus', update);
    };
  }, [deadline, expired]);
  const [notice, setNotice] = useState<string>();
  const lock = useRef(false);
  const current = useRef<Handle>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const [confirm, confirmation] = useConfirm();
  useStudyTime(
    expired || concealed ? undefined : { sessionId: s.id, packId, exercise: q.exercise },
  );
  function enqueue<T>(task: () => Promise<T>) {
    const result = queue.current.then(task);
    queue.current = result.catch(() => undefined);
    return result;
  }
  /**
   * Save the editor's change (made when the write runs, after earlier writes committed) and
   * optionally move. Returns the saved session, `false` when the change was refused, or
   * undefined when the exam is no longer active.
   */
  function write(make: (handle: Handle | null) => ExamResponseChange | undefined, index?: number) {
    return enqueue(async (): Promise<Session | false | undefined> => {
      const handle = current.current;
      const change = make(handle);
      if (!change && index === undefined) return db.sessions.get(s.id);
      try {
        const saved = await saveExamResponse(s.id, change, index);
        if (saved) handle?.committed(saved);
        return saved;
      } catch (error) {
        if (!(error instanceof ExamChangedError) || !change) throw error;
        const fresh = await db.sessions.get(s.id);
        handle?.refused(change, fresh?.exam?.responses[change.questionId]);
        return false;
      }
    });
  }
  const take = (handle: Handle | null) => handle?.take();
  useEffect(() => {
    void run(() => touchPackActivity([packId]));
    void sweepExamDrafts(async (id) => {
      const saved = await db.sessions.get(id);
      return saved?.status === 'active' && !!saved.exam;
    });
    // This tab's drafts of other questions (a reload during navigation) and the drafts of closed
    // tabs (for any question) are saved, or reported when their response changed meanwhile. A
    // journal entry is removed only once its answer is committed or its conflict reported, so a
    // failed save leaves it for the next attempt (when the question or the exam is opened again).
    void run(() =>
      enqueue(async () => {
        await claimExamTab();
        const own = readExamDrafts(s.id).filter((d) => d.own && d.questionId !== q.id);
        for (const draft of [...own, ...(await orphanedExamDrafts(s.id))]) {
          const fresh = await db.sessions.get(s.id);
          if (!fresh?.exam || fresh.status !== 'active') return;
          const clock = fresh.exam.timing;
          // Expiry reconciles every journal inside the scoring transaction.
          if (clock && !remaining(clock)) return;
          const stored = fresh.exam.responses[draft.questionId];
          const outcome = draftOutcome(draft, stored);
          if (outcome === 'apply')
            try {
              await saveExamResponse(s.id, {
                questionId: draft.questionId,
                enteredAt: draft.enteredAt ?? draft.at,
                deadline: draft.deadline,
                expected: stored ?? null,
                response: draft.response
                  ? { ...draft.response, durationMs: draft.durationMs }
                  : undefined,
              });
            } catch (error) {
              if (!(error instanceof ExamChangedError)) throw error;
              setNotice(lostAnswerNotice(draft.response));
            }
          else if (outcome === 'conflict') setNotice(lostAnswerNotice(draft.response));
          removeExamDraft(draft.key);
        }
      }),
    );
  }, [s.id]);
  // The wall clock, including after reload or backgrounding, is authoritative.
  // Run after journal recovery and pending saves. A failure leaves the editor and
  // its journal intact, with input disabled and an explicit retry.
  function expire() {
    setRetry(false);
    void run(async () => {
      try {
        await enqueue(async () => {
          const change = current.current?.take();
          try {
            await submitExam(s.id, change, undefined, deadline);
          } catch (error) {
            if (!(error instanceof ExamChangedError)) throw error;
            await submitExam(s.id, undefined, undefined, deadline);
          }
        });
      } catch (error) {
        setRetry(true);
        throw error;
      }
    });
  }
  useEffect(() => {
    if (expired && deadline) expire();
  }, [expired, deadline]);
  // Leaving the page or the app covers the question, saves the answer and pauses the clock at
  // once; the journal covers an answer this cannot finish.
  useEffect(() => {
    const flush = () => {
      const at = Date.now();
      flushSync(() => setCovered(true));
      void write(take).catch(() => undefined);
      pause(at);
    };
    const hidden = () => document.visibilityState === 'hidden' && flush();
    addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', hidden);
    };
  }, [s.id]);
  useEffect(() => setNotice(undefined), [q.id]);
  async function act(operation: () => Promise<unknown>) {
    if (lock.current || concealed || expired) return;
    lock.current = true;
    setBusy(true);
    try {
      await run(operation);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const go = (index: number) => act(() => write(take, index));
  const last = s.index === s.questions.length - 1;
  async function submit() {
    if (lock.current || concealed || expired) return;
    let reviewed: Session | false | undefined;
    await act(async () => {
      reviewed = await write(take);
    });
    if (!reviewed || reviewed.status !== 'active' || !reviewed.exam) return;
    const { revision = 0, exam } = reviewed;
    const saved = Object.values(exam.responses);
    const skipped = saved.filter((r) => r.kind === 'skip').length;
    const answered = saved.length - skipped;
    const unanswered = reviewed.questions.length - saved.length;
    askedAt.current = covers;
    void confirm({
      title: 'Submit exam?',
      message: (
        <>
          <span className="confirm-summary">
            {answered} of {reviewed.questions.length} answered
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
      action: () =>
        act(async () => {
          // Exactly the reviewed state: any later change elsewhere refuses the submission.
          if (await enqueue(() => submitExam(s.id, undefined, revision))) {
            clearExamDraft(s.id);
            return;
          }
          const now = await db.sessions.get(s.id);
          if (now?.status === 'active')
            throw new Error(
              'This exam changed in another tab or on another device after you reviewed it. Review it and submit again.',
            );
        }),
    });
  }
  function next() {
    if (last) void submit();
    else void go(s.index + 1);
  }
  function skip() {
    const at = Date.now();
    if (deadline && at >= deadline) return;
    void act(() => write((handle) => handle?.skip(at), last ? undefined : s.index + 1));
  }
  function leave() {
    void act(async () => {
      const saved = await write(take);
      if (!saved || saved.status !== 'active') return;
      await touchPackActivity([packId]);
      if (timing && !(await setExamPaused(s.id, saved.revision ?? 0, true))) {
        setNotice('The exam changed. Check your answers before leaving.');
        return;
      }
      navigate(`/packs/${packId}`);
    });
  }
  useShortcuts({ skip: busy ? undefined : skip });
  const total = s.questions.length;
  return (
    <div
      className="practice-active exam-session"
      data-keyboard-open={keyboardOpen || undefined}
      data-last-question={last || undefined}
    >
      <ExerciseHeader
        activity="Final exam"
        history={
          left !== undefined && (
            <span
              className="exam-clock"
              role="timer"
              aria-label="Time remaining"
              data-warning={left <= 60000 || undefined}
            >
              {countdown(left)}
            </span>
          )
        }
        details={pack && { packName: pack.name }}
        busy={saving || expired}
        finishLabel="Submit exam"
        finishDisabled={concealed}
        // Behind the cover the exam is already saved and paused.
        onExit={concealed ? () => navigate(`/packs/${packId}`) : leave}
        onFinish={() => void submit()}
      />
      {expired && (
        <p role="status">
          Time expired.{' '}
          {retry ? <Button onClick={expire}>Retry submission</Button> : 'Submitting exam…'}
        </p>
      )}
      {concealed && (
        <section className="exam-cover stack" aria-labelledby="exam-cover-title">
          <h2 id="exam-cover-title">Exam paused</h2>
          <p className="muted">
            {timing
              ? 'The timer is stopped and your answers are saved.'
              : 'Your answers are saved.'}
          </p>
          <Button data-practice-primary autoFocus onClick={resume}>
            <Play size={16} aria-hidden="true" /> Resume exam
          </Button>
          <Button variant="ghost" onClick={() => navigate(`/packs/${packId}`)}>
            Return to pack
          </Button>
        </section>
      )}
      <header className="exam-progress" hidden={concealed}>
        <h2>{examSectionNames[section.exercise]}</h2>
        <span className="muted">
          Section {section.section + 1} of {s.exam.sections.length}
        </span>
        <span className="exercise-count" aria-label="Question position">
          {s.index + 1} / {total}
        </span>
      </header>
      {/* Kept mounted so an unfinished answer survives, but neither shown nor reachable. */}
      <div className="exam-workspace" hidden={concealed} inert={concealed}>
        <ExamQuestion
          key={q.id}
          ref={current}
          session={s}
          question={q}
          saved={s.exam.responses[q.id]}
          busy={busy}
          onNext={next}
          onAutosave={() => void run(() => write(take))}
          onLeave={(change) =>
            void run(() =>
              enqueue(async () => {
                try {
                  if (!(await saveExamResponse(s.id, change))) return;
                } catch (error) {
                  if (!(error instanceof ExamChangedError)) throw error;
                  setNotice(lostAnswerNotice(change.response));
                }
                clearExamDraft(s.id, change.questionId);
              }),
            )
          }
          onNotice={setNotice}
        />
        {notice && (
          <p className="exam-conflict" role="alert">
            {notice}
          </p>
        )}
        <div className="exam-navigation">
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
          <div className="exam-navigation-secondary">
            <Button
              variant="secondary"
              disabled={busy || s.index === 0}
              onClick={() => void go(s.index - 1)}
            >
              <ArrowLeft size={16} aria-hidden="true" /> Previous
            </Button>
            <Button variant="secondary" disabled={busy} onClick={skip}>
              <SkipForward size={16} aria-hidden="true" /> Skip{' '}
              <ShortcutKey action="skip" active={!busy} />
            </Button>
          </div>
        </div>
      </div>
      {!concealed && <ExamNavigator session={s} busy={busy} onSelect={(index) => void go(index)} />}
      {!last && !concealed && (
        <footer className="exam-submit-footer">
          <Button variant="secondary" disabled={busy} onClick={() => void submit()}>
            Submit exam
          </Button>
        </footer>
      )}
      {!expired && !concealed && askedAt.current === covers && confirmation}
    </div>
  );
}

const categories: Partial<Record<Question['exercise'], InputCategory>> = {
  reading: 'reading',
  'sentence-completion': 'completion',
};

/** The text and tiles that show a saved response in the editor. */
const shownResponse = (saved: ExamResponse | undefined, building: boolean) => ({
  text: saved?.kind === 'answer' && !building ? saved.answer : '',
  selected: saved?.kind === 'answer' && building ? (saved.tiles ?? []) : [],
});

/**
 * The current question and its editable answer. Saved responses restore it; the device journal
 * (examDrafts.ts) restores an answer typed after the last save, while the saved response is still
 * the one it was based on.
 */
const ExamQuestion = forwardRef<
  Handle,
  {
    session: Sectioned;
    question: Question;
    saved?: ExamResponse;
    busy: boolean;
    onNext: () => void;
    onAutosave: () => void;
    onLeave: (change: ExamResponseChange) => void;
    onNotice: (notice: string) => void;
  }
>(function ExamQuestion(
  { session: s, question: q, saved, busy, onNext, onAutosave, onLeave, onNotice },
  ref,
) {
  const { run, settings } = useApp();
  const building = q.exercise === 'word-building';
  const category = categories[q.exercise];
  const kanaEnabled = !!category && (settings.kanaInput?.[category] ?? true);
  const tiles = q.tiles ?? [];
  const [initial] = useState(() => {
    const draft = ownExamDraft(s.id, q.id);
    if (!draft) return { ...shownResponse(saved, building), draft: undefined, conflict: false };
    const outcome = draftOutcome(draft, saved);
    const t = s.exam.timing;
    if (
      outcome === 'conflict' ||
      (t?.state === 'running' &&
        ((draft.deadline !== undefined && draft.deadline !== t.deadline) ||
          (draft.enteredAt ?? draft.at) >= t.deadline))
    ) {
      if (!t || remaining(t) > 0) clearExamDraft(s.id, q.id);
      return { ...shownResponse(saved, building), draft, conflict: true };
    }
    return {
      text: building ? '' : (draft.text ?? draft.response?.answer ?? ''),
      selected: building ? (draft.response?.tiles ?? []) : [],
      draft: outcome === 'apply' ? draft : undefined,
      conflict: false,
    };
  });
  const timing = s.exam.timing;
  const deadline = timing?.state === 'running' ? timing.deadline : undefined;
  const enteredAt = useRef(initial.draft?.enteredAt ?? initial.draft?.at);
  const editDeadline = useRef(initial.draft?.deadline ?? deadline);
  const inputTime = () => {
    const now = Date.now();
    if (busy || (timing && (!deadline || now >= deadline))) return false;
    enteredAt.current = now;
    editDeadline.current = deadline;
    return true;
  };
  const [text, setText] = useState(initial.text);
  const [selected, setSelected] = useState<number[]>(initial.selected);
  // The answer as last rendered, for the unmount save (refs are detached by then).
  const latest = useRef({ text, selected });
  latest.current = { text, selected };
  const input = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  const shown = useRef(performance.now());
  // The saved response this editor's answer replaces, and the content of a save in flight.
  const base = useRef(saved);
  const inflight = useRef<string>(undefined);
  // Time on this question adds to the time of earlier visits, never to an autosaved total.
  const before = useRef(initial.draft?.durationMs ?? saved?.durationMs ?? 0);
  const elapsed = () => before.current + performance.now() - shown.current;
  function changeFor(value: string, chosen: number[]): ExamResponseChange | undefined {
    const answer = building
      ? chosen.map((i) => tiles[i]).join('')
      : finalizeKana(value, kanaEnabled).trim();
    const expected = base.current ?? null;
    const stamp = { enteredAt: enteredAt.current, deadline: editDeadline.current };
    if (!answer) {
      // Clearing an answer leaves the question unanswered; a skip stays a skip.
      return expected?.kind === 'answer' ? { ...stamp, questionId: q.id, expected } : undefined;
    }
    const response = {
      kind: 'answer' as const,
      answer,
      tiles: building ? chosen : undefined,
      durationMs: elapsed(),
    };
    if (responseContent(response) === responseContent(expected)) return undefined;
    return { ...stamp, questionId: q.id, expected, response };
  }
  const change = () => changeFor(latest.current.text, latest.current.selected);
  /** Keep the device journal equal to the unsaved answer, synchronously with each edit. */
  function journal(value: string, chosen: number[]) {
    const pending = changeFor(value, chosen);
    if (!pending) return clearExamDraft(s.id, q.id);
    writeExamDraft({
      enteredAt: enteredAt.current,
      deadline: editDeadline.current,
      sessionId: s.id,
      questionId: q.id,
      base: responseContent(base.current),
      text: building ? undefined : value,
      response: pending.response
        ? { kind: 'answer', answer: pending.response.answer, tiles: pending.response.tiles }
        : null,
      durationMs: pending.response?.durationMs ?? elapsed(),
    });
  }
  /** Show a response saved elsewhere; an unsaved answer here is reported, not kept silently. */
  function adopt(stored: ExamResponse | undefined, lost?: ExamResponseChange) {
    base.current = stored;
    inflight.current = undefined;
    before.current = stored?.durationMs ?? 0;
    shown.current = performance.now();
    const next = shownResponse(stored, building);
    latest.current = next;
    setText(next.text);
    setSelected(next.selected);
    clearExamDraft(s.id, q.id);
    if (lost) onNotice(lostAnswerNotice(lost.response));
  }
  useImperativeHandle(ref, () => ({
    take() {
      const pending = change();
      inflight.current = pending && responseContent(pending.response);
      return pending;
    },
    skip(at) {
      const response = {
        kind: 'skip' as const,
        answer: '',
        durationMs: change()?.response?.durationMs ?? elapsed(),
      };
      inflight.current = responseContent(response);
      return {
        questionId: q.id,
        expected: base.current ?? null,
        response,
        enteredAt: at,
        deadline,
      };
    },
    committed(session) {
      const stored = session.exam?.responses[q.id];
      if (responseContent(stored) !== inflight.current && inflight.current !== undefined) return;
      // A skip replaces whatever was typed, so nothing of it is kept or journaled.
      if (stored?.kind === 'skip' && inflight.current !== undefined) return adopt(stored);
      base.current = stored;
      inflight.current = undefined;
      journal(latest.current.text, latest.current.selected);
    },
    refused(lost, stored) {
      adopt(stored, lost);
    },
  }));
  // The question changed without this editor's save (another tab moved the exam, or it ended):
  // an unsaved answer is still saved, or reported if its response changed elsewhere. While this
  // editor's own save (an answer or a skip) is in flight, that save is the final word.
  useEffect(
    () => () => {
      const pending = changeFor(latest.current.text, latest.current.selected);
      if (pending && inflight.current === undefined) onLeave(pending);
    },
    [],
  );
  // Another tab, device or synchronized copy changed this response.
  const savedContent = responseContent(saved);
  useEffect(() => {
    if (savedContent === responseContent(base.current) || savedContent === inflight.current) {
      base.current = saved;
      return;
    }
    // A pause or expiry in another tab can commit this editor's journaled answer: nothing was lost.
    const pending = change();
    adopt(
      saved,
      pending && responseContent(pending.response) !== savedContent ? pending : undefined,
    );
  }, [savedContent]);
  // A restored draft is saved at once; a draft that no longer applies is reported.
  useEffect(() => {
    if (initial.conflict && initial.draft) onNotice(lostAnswerNotice(initial.draft.response));
    else if (initial.draft && !busy) onAutosave();
  }, []);
  useLayoutEffect(() => {
    if (first.current) return;
    journal(text, selected);
  }, [text, selected.join()]);
  // Drafts are also saved to the database while the learner types.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const timer = setTimeout(() => {
      if (!composing.current && change()) onAutosave();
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
  const settling = useSettling(q.id);
  const select = (i: number) => {
    if (!selected.includes(i) && inputTime()) setSelected([...selected, i]);
  };
  useShortcuts(
    {
      submit: busy ? undefined : proceed,
      removeTile:
        building && !busy && selected.length
          ? () => inputTime() && setSelected(selected.slice(0, -1))
          : undefined,
      ...Object.fromEntries(
        wordTileActions.map((action, i) => [
          action,
          building && !busy && i < tiles.length ? () => select(i) : undefined,
        ]),
      ),
    },
    {
      composing: () => composing.current,
      // A repeated Enter must not pass a question that has just appeared (75B).
      settling: () => !busy && !text.trim() && !selected.length && settling(),
    },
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
        {contextual ? (
          // Sentence furigana (D22) never reads the tested word or the blank.
          <SentenceText
            text={q.prompt}
            referenced={q.example?.vocabularyIds}
            conceal={q.example?.targetSurface || q.targets[0]?.japanese}
          />
        ) : (
          q.prompt
        )}
      </div>
      {contextual && q.contextualVariant !== 'japanese-only' && q.example?.translation && (
        <p className="context-translation" lang="en">
          {q.example.translation}
        </p>
      )}
      {building ? (
        <WordBuilding
          tiles={tiles}
          selected={selected}
          disabled={busy}
          onSelect={select}
          onRemove={(index) => inputTime() && setSelected(selected.filter((i) => i !== index))}
          onClear={() => inputTime() && setSelected([])}
        />
      ) : (
        <form
          className="answer-form"
          autoComplete="off"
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
            type="text"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            lang={category ? 'ja' : 'en'}
            placeholder={category ? 'ここに入力…' : 'Type the English meaning…'}
            value={text}
            disabled={busy}
            onValueChange={(value) => {
              if (inputTime()) setText(value);
            }}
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
    </section>
  );
});
