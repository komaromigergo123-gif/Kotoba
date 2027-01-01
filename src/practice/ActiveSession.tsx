import { packSessionId, touchPackActivity } from '../guided/activity';
import { useSessionAudio } from '../pronunciation/useSessionAudio';
import { speech } from '../pronunciation/speech';
import { vocabularySpeech } from '../pronunciation/policy';
import { useMemo, useEffect, useRef, useState, type ComponentProps } from 'react';
import { SkipForward } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { introducedIds } from '../guided/policy';
import {
  ExerciseActions,
  ExerciseHeader,
  ExerciseProgress,
  type ExerciseDetails,
} from './ExerciseHeader';
import { useSessionLog } from '../appearance/lazy';
import { answerSound } from '../appearance/sound';
import { currentPreferences, useDesign } from '../appearance/store';
import { useMedia } from '../app/useMedia';
import { ExerciseStage } from './ExerciseStage';
import { useApp } from '../app/context';
import { useSettling, useShortcuts } from './shortcuts';
import { ShortcutKey } from './ShortcutKey';
import { UndoButton } from './UndoButton';
import { undoAllowed, undoScope, warmUndoGuard } from './undo';
import { PracticeEditor } from './PracticeEditor';
import { Button } from '../components/ui';
import { useConfirm } from '../components/ConfirmDialog';
import { finalizeKana } from '../components/JapaneseInput';
import { db } from '../db/database';
import {
  isolatedSessionId,
  plannedCount,
  scoredTargets,
  type Attempt,
  type Pack,
  type Session,
} from '../domain/models';
import { registry } from './exercises';
import {
  submitAnswer,
  advance,
  finishSession,
  acceptManually,
  alternativeOutdatesExam,
  canAcceptManually,
  revealReading,
} from './engine';
import { hasLegacyPracticeQuestions, resumeLegacyPractice } from './resumeLegacyPractice';
import { automaticReading, canShowReading, readingKey } from './readings';
import { deferredExam } from './assessmentPolicy';
import { PracticeFeedback } from './PracticeFeedback';
import { useShownQuestion } from './useShownQuestion';
import { exampleCaption } from './wordExample';
import { WordBuilding } from './WordBuilding';
import { constructibleEquivalents } from './wordBuilding';
import { wordTileActions } from './shortcutPolicy';
import { RecallCard } from './RecallCard';
import {
  answerCategory,
  ExerciseInstruction,
  ChoiceOptions,
  MatchingBoard,
  MatchingComplete,
  QuestionPrompt,
  RevealAnswer,
  TypedAnswer,
  WordPrompt,
} from './ExerciseView';
import { englishPrompt, modeRules, promptTranslation, sessionMode } from './exerciseMode';
import { AcceptAnswer, AcceptScope } from './AcceptAnswer';
import { SessionHistory } from './SessionHistory';
import { useNavigate } from 'react-router-dom';
import { useImmersiveLearning } from './useImmersiveLearning';
import { useStudyTime } from '../study/useStudyTime';
import { prepareSentences } from '../furigana/analyzer';
import { FooterSlot, usePhoneFooter } from './ExerciseFooter';
import { useExerciseKeyboard } from './useExerciseKeyboard';
import { useFreshActivity } from './useFreshActivity';
import { freshness } from '../sync/service';
import {
  stepFailed,
  stepSaved,
  stepShown,
  stepStarted,
  type SpeedAction,
} from '../diagnostics/speed';
import { analyzerBusy } from '../furigana/analyzer';
type SessionProps = {
  session: Session;
  groupActivity?: {
    details: ExerciseDetails;
    onExit: () => void;
    onFinish: () => void;
  };
};
/** Where a difficult-word practice draws from, without group or launch counts. */
function difficultScopeName(s: Session, pack: string | undefined, packs: Pack[]) {
  const names = packs.filter(({ id }) => s.config.packIds.includes(id)).map(({ name }) => name);
  const scope =
    pack ??
    (!s.config.packIds.length
      ? 'All vocabulary'
      : names.length === 1
        ? names[0]
        : `${s.config.packIds.length} packs`);
  return scope;
}

export function ActiveSession(props: SessionProps) {
  const { run } = useApp();
  const { session } = props;
  const needsRepair = hasLegacyPracticeQuestions(session);
  const [retry, setRetry] = useState(0);
  const savedFeedback = deferredExam(session.config) ? session.feedback?.id : undefined;
  useEffect(() => {
    if (savedFeedback) void run(() => advance(session.id, savedFeedback));
  }, [session.id, savedFeedback, retry]);
  useEffect(() => {
    if (needsRepair) void run(() => resumeLegacyPractice(session.id));
  }, [session.id, session.revision, needsRepair, retry]);
  if (needsRepair || savedFeedback)
    return (
      <div className="stack">
        <p role="status">{savedFeedback ? 'Resuming exam…' : 'Updating saved questions…'}</p>
        <Button variant="secondary" onClick={() => setRetry((value) => value + 1)}>
          Retry
        </Button>
      </div>
    );
  return <SessionQuestion {...props} />;
}

function SessionQuestion({ session: s, groupActivity }: SessionProps) {
  useImmersiveLearning();
  const navigate = useNavigate();
  const { run, notify, settings, packs, words } = useApp();
  useFreshActivity();
  const packId = packSessionId(s);
  const pack = packs.find(({ id }) => id === packId);
  const learning = useLiveQuery(
    () => (packId && !groupActivity ? db.packLearning.get(packId) : undefined),
    [packId, !!groupActivity],
  );
  const members = useMemo(
    () =>
      pack && !groupActivity
        ? words.filter((word) => !word.archived && word.packIds.includes(pack.id))
        : [],
    [words, pack, !!groupActivity],
  );
  const introduced = useMemo(() => introducedIds(learning), [learning]);
  const groupIndex =
    learning?.groups.findIndex(({ id }) => id === s.config.preparationGroupId) ?? -1;
  const preparationGroup = learning?.groups[groupIndex];
  const groupMembers = preparationGroup
    ? members.filter(({ id }) => preparationGroup.wordIds.includes(id))
    : [];
  const isolated = isolatedSessionId(s.id);
  const details: ExerciseDetails | undefined =
    groupActivity?.details ??
    // Difficult words draw on a scope, not on a group: its introduction counts say nothing here.
    (isolated ? { packName: difficultScopeName(s, pack?.name, packs) } : undefined) ??
    (pack && {
      packName: pack.name,
      coverage: learning && {
        introduced: members.filter(({ id }) => introduced.has(id)).length,
        total: members.length,
      },
      group: preparationGroup && {
        number: groupIndex + 1,
        introduced: groupMembers.filter(({ id }) => preparationGroup.introduced[id]).length,
        total: groupMembers.length,
      },
    });
  useEffect(() => {
    if (packId) void run(() => touchPackActivity([packId]));
  }, [s.id]);
  const [editing, setEditing] = useState(false);
  const phoneFooter = usePhoneFooter();
  const keyboardOpen = useExerciseKeyboard();
  const q = useShownQuestion(s.questions[s.index]);
  // Sentence readings for this question's prompt and feedback and the next two (v0.14.11).
  useEffect(() => prepareSentences(s.questions.slice(s.index, s.index + 3)), [s.id, s.index]);
  useStudyTime(
    editing
      ? undefined
      : {
          sessionId: s.id,
          packId,
          groupId: s.guided?.groupId,
          exercise: q.exercise,
        },
  );
  const exercise = registry[q.exercise];
  // The rest of the session only needs to know when Check answer becomes available.
  const [filled, setFilled] = useState<string>();
  const hasAnswer = filled === q.id;
  // An edit can give the same question other tiles, which start unselected.
  const boardKey = `${q.id}:${q.tiles?.join('') ?? ''}`;
  const [construction, setConstruction] = useState<{ board: string; tiles: number[] }>();
  const selectedTiles = construction?.board === boardKey ? construction.tiles : [];
  const [pair, setPair] = useState<{ questionId: string; id: string }>();
  const left =
    pair?.questionId === q.id && q.targets.some(({ id }) => id === pair.id) ? pair.id : '';
  const setLeft = (id: string) => setPair({ questionId: q.id, id });
  const audio = useSessionAudio(s, left);
  /** The choice just pressed, shown at once while its answer is being saved (v0.17.6). */
  const [pressed, setPressed] = useState<{ questionId: string; id: string }>();
  const step = (action: SpeedAction) =>
    stepStarted(
      action,
      q.exercise,
      exam ? 'exam' : isolated ? 'difficult' : packId ? 'preparation' : 'practice',
      { audio: !!speech.snapshot().active, readings: analyzerBusy() },
    );
  const [busy, setBusy] = useState(false);
  /** The session revision an accepted answer creates, until this view receives it (R15). */
  const awaitingRevision = useRef<{ sessionId: string; revision: number } | undefined>(undefined);
  const [confirm, confirmation] = useConfirm();
  const [lastPair, setMatchFlash] = useState<Attempt>();
  const matchFlash = lastPair?.questionId === q.id ? lastPair : undefined;
  const started = useRef(performance.now());
  const composing = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const lock = useRef(false);
  const feedback = s.feedback;
  const feedbackWord =
    feedback && (q.targets.find((w) => w.id === feedback.vocabularyId) ?? q.targets[0]);
  const deferred = deferredExam(s.config);
  const submitLabel = deferred
    ? s.index + 1 === s.questions.length
      ? 'Finish exam'
      : 'Continue'
    : 'Check answer';
  const assessment = s.config.mode === 'assessment' || s.config.guidedCheck;
  const exam = !!s.config.mode && s.config.mode !== 'practice';
  // What this session's mode allows; the renderers are shared with previews and exams (77B).
  const mode = sessionMode(s.config);
  const rules = modeRules[mode];
  // Playback's timeline and log, wherever Session history is offered (never in exams or checks).
  const log = useSessionLog(useDesign());
  const logged = !exam && !assessment && !deferred ? log : undefined;
  const wide = useMedia('(min-width: 1200px)');
  const rightResolved = (id: string) =>
    exam ? !!s.matchingChosenIds?.includes(id) : s.resolved.includes(id);
  const rightResult = (id: string) =>
    exam
      ? Object.values(s.matchingResults ?? {}).find((a) => a.choiceId === id)?.result
      : s.matchingResults?.[id]?.result;
  const mentalRevealed = !!s.mentalRevealedIds?.includes(q.id);
  // An introduction's reveal is presentation only, so it is not saved (PA-08).
  const [revealedIntroduction, setRevealedIntroduction] = useState<string>();
  const introductionRevealed = exercise.render === 'introduction' && revealedIntroduction === q.id;
  // Matching support never counts as a planned question (A18); derive it from the saved
  // questions so sessions saved with an older planned total display consistently.
  const planned = plannedCount(s.questions);
  const completedBeforeQuestion = plannedCount(s.questions.slice(0, s.index));
  const scored = scoredTargets(q);
  const completedInQuestion = scored.filter(({ id }) => s.resolved.includes(id)).length;
  const completed = completedBeforeQuestion + completedInQuestion;
  const position = completedBeforeQuestion + Math.min(completedInQuestion + 1, scored.length);
  const target = q.targets[0];
  const productionPrompt = englishPrompt(q);
  const category = answerCategory(q);
  const kanaEnabled = !!category && (settings.kanaInput?.[category] ?? true);
  const readingTarget =
    exercise.render === 'matching' ? q.targets.find((w) => w.id === left) : target;
  const readingVisible =
    !!readingTarget &&
    canShowReading(q, s.config) &&
    (automaticReading(q, s.config) ||
      !!s.readingRevealedKeys?.includes(readingKey(q.id, readingTarget.id)));
  /**
   * Waits until this device has the session's latest progress (v0.17.1). False when another device
   * moved it on: nothing typed or pressed for the old question is saved, and the adopted one shows.
   */
  async function current() {
    if (!freshness.holding()) return true;
    await freshness.ready();
    const saved = await db.sessions.get(s.id);
    if (
      saved?.status === 'active' &&
      (saved.revision ?? 0) === (s.revision ?? 0) &&
      saved.index === s.index &&
      saved.feedback?.id === s.feedback?.id
    )
      return true;
    notify('This session continued on another device.');
    return false;
  }
  async function showReading() {
    if (readingTarget && !busy && (await current())) {
      await run(() => revealReading(s.id, q.id, readingTarget.id));
      if (!matchMedia('(pointer: coarse)').matches) input.current?.focus({ preventScroll: true });
    }
  }
  useEffect(() => {
    composing.current = false;
    started.current = performance.now();
    // A new question owns its scroll position. Touch keyboards open on explicit input taps.
    if (matchMedia('(max-width: 640px)').matches) window.scrollTo({ top: 0, behavior: 'instant' });
  }, [s.id, q.id]);
  useEffect(() => {
    // When a phone keyboard shrinks the viewport, keep the focused answer and, through its
    // scroll margin, Check answer in view; the top bar with Voice audio may scroll away (v0.14.8).
    const keepAnswer = () => {
      const active = document.activeElement;
      if (
        active instanceof HTMLInputElement &&
        active.hasAttribute('data-practice-answer') &&
        matchMedia('(max-width: 640px)').matches
      )
        active.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    };
    addEventListener('resize', keepAnswer);
    return () => removeEventListener('resize', keepAnswer);
  }, []);
  useEffect(() => {
    const awaiting = awaitingRevision.current;
    if (awaiting?.sessionId === s.id && (s.revision ?? 0) < awaiting.revision) return;
    awaitingRevision.current = undefined;
    if (
      !feedback &&
      !busy &&
      !matchMedia('(pointer: coarse)').matches &&
      !document.querySelector('[role="dialog"]')
    )
      input.current?.focus({ preventScroll: true });
  }, [s.id, q.id, feedback?.id, busy]);
  useEffect(() => {
    if (!matchFlash) return;
    const timer = setTimeout(() => setMatchFlash(undefined), 450);
    return () => clearTimeout(timer);
  }, [matchFlash?.id]);
  // Undo compares the library with the state before the answer. Preparing that between questions
  // keeps the first answer of a session as quick as the others (v0.17.6).
  const canWarm = undoAllowed(s);
  useEffect(() => {
    if (canWarm) void warmUndoGuard();
  }, [canWarm, s.id]);
  useEffect(
    () => stepShown(),
    [q.id, feedback?.id, mentalRevealed, introductionRevealed, s.resolved.length],
  );
  async function submit(
    value: string,
    id = target.id,
    result?: 'skipped' | 'revealed',
    selfAssessment?: Attempt['assessment'],
    known?: boolean,
  ) {
    if (lock.current || feedback) return;
    step(
      result
        ? 'reveal'
        : selfAssessment || known !== undefined
          ? 'rate'
          : exercise.render === 'choice'
            ? 'choose'
            : exercise.render === 'matching'
              ? 'pair'
              : 'check',
    );
    if (exercise.render === 'choice' && !result) setPressed({ questionId: q.id, id: value });
    speech.cancel();
    input.current?.blur();
    lock.current = true;
    setBusy(true);
    const durationMs = performance.now() - started.current;
    try {
      if (!(await current())) return;
      await audio.settled();
      const saved = await run(() =>
        submitAnswer(s.id, id, value, {
          hint: false, // The engine preserves assistance recorded before v0.6.2.
          audioAssisted: audio.wasAssisted(id),
          durationMs,
          result,
          assessment: selfAssessment,
          known,
          questionId: q.id,
          revision: s.revision ?? 0,
        }),
      );
      // The saved feedback reaches this view only with the next live session. Until then, do not
      // return focus to the answer: it would be disabled under the feedback while still holding
      // focus, and a prompt Continue keypress would reach it as typing and be ignored (R15).
      if (saved) stepSaved();
      else stepFailed();
      if (
        saved &&
        rules.outcome &&
        currentPreferences().sound &&
        !speech.busy &&
        saved.known === undefined
      )
        answerSound(saved.result === 'correct' || saved.assessment === 'knew');
      if (saved) awaitingRevision.current = { sessionId: s.id, revision: (s.revision ?? 0) + 1 };
      if (saved && exercise.render === 'matching') {
        if (!deferred) setMatchFlash(saved);
        setLeft('');
        started.current = performance.now();
      }
    } finally {
      setPressed(undefined);
      setBusy(false);
      lock.current = false;
    }
  }
  async function next() {
    if (lock.current) return;
    step('continue');
    speech.cancel();
    lock.current = true;
    setBusy(true);
    if (await current()) {
      await run(() => advance(s.id, feedback?.id));
      stepSaved();
    } else stepFailed();
    setLeft('');
    setBusy(false);
    lock.current = false;
  }
  useEffect(() => {
    if (
      deferred ||
      !feedback ||
      feedback.result !== 'correct' ||
      // A completed matching board always waits for an explicit Continue.
      q.exercise === 'matching' ||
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
  const rateIntroduction = (rating: 0 | 1 | 2) =>
    void submit('', target.id, undefined, undefined, rating === 2);
  const revealIntroduction = () => {
    step('show-answer');
    setRevealedIntroduction(q.id);
  };
  const revealMental = () => {
    step('show-answer');
    void run(async () => {
      if (!(await current())) return;
      await db.transaction('rw', db.sessions, async () => {
        const saved = await db.sessions.get(s.id);
        if (
          saved?.status !== 'active' ||
          saved.feedback ||
          saved.questions[saved.index]?.id !== q.id ||
          saved.mentalRevealedIds?.includes(q.id)
        )
          return;
        await db.sessions.update(s.id, {
          mentalRevealedIds: [...(saved.mentalRevealedIds ?? []), q.id],
        });
      });
      stepSaved();
    });
  };
  /**
   * Confirm saving a rejected answer as an accepted alternative. Meaning recall saves it as one of
   * the word's other accepted answers without adding a meaning (v0.16.7), and warns when the
   * change outdates a current final exam result.
   */
  async function saveAlternative(answer: string) {
    const outdates = await alternativeOutdatesExam(s.id, answer).catch(() => false);
    const word = feedbackWord ?? target;
    void confirm({
      title: `Always accept “${answer.trim()}”?`,
      message: <AcceptScope question={q} word={word} />,
      children: outdates && (
        <p className="accept-exam-warning">
          This changes the content of a final exam you took, so its current result becomes outdated
          until you retake the exam.
        </p>
      ),
      confirmLabel: 'Always accept',
      action: () => accept(answer),
    });
  }
  async function accept(alternative?: string) {
    if (lock.current || !feedback) return;
    lock.current = true;
    setBusy(true);
    try {
      if (await current()) await run(() => acceptManually(s.id, alternative, feedback.id));
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }
  const submitTyped = () => {
    if (!hasAnswer || feedback || composing.current) return;
    const finalized = finalizeKana(input.current?.value ?? '', kanaEnabled);
    if (!finalized.trim()) return;
    void submit(finalized);
  };
  const available = !busy && !feedback && !editing;
  const settling = useSettling(q.id);
  const typing = exercise.render === 'typing';
  const building = exercise.render === 'word-building';
  const nextTarget = q.targets.find((w) => !s.resolved.includes(w.id));
  const shortcut = (action: string, active = available) => (
    <ShortcutKey
      action={action}
      active={active}
      answerInput={typing && !feedback}
      submitActive={available && (typing || building)}
    />
  );
  const tiles = q.tiles ?? [];
  const setTiles = (indices: number[]) => setConstruction({ board: boardKey, tiles: indices });
  const selectTile = (i: number) => {
    if (available && !selectedTiles.includes(i)) setTiles([...selectedTiles, i]);
  };
  const submitConstruction = () => {
    if (available && selectedTiles.length) void submit(selectedTiles.map((i) => tiles[i]).join(''));
  };
  useShortcuts(
    {
      next:
        feedback && !busy && !editing
          ? () => void next()
          : available && exercise.render === 'mental' && !mentalRevealed
            ? revealMental
            : available && exercise.render === 'introduction' && !introductionRevealed
              ? revealIntroduction
              : undefined,
      submit: !available
        ? undefined
        : exercise.render === 'typing'
          ? submitTyped
          : exercise.render === 'word-building'
            ? submitConstruction
            : undefined,
      removeTile:
        available && exercise.render === 'word-building' && selectedTiles.length
          ? () => setTiles(selectedTiles.slice(0, -1))
          : undefined,
      ...Object.fromEntries(
        wordTileActions.map((action, i) => [
          action,
          available && exercise.render === 'word-building' && i < tiles.length
            ? () => selectTile(i)
            : undefined,
        ]),
      ),
      reveal:
        available &&
        !assessment &&
        !deferred &&
        nextTarget &&
        !['mental', 'introduction'].includes(exercise.render)
          ? () => void submit('', nextTarget.id, 'revealed')
          : undefined,
      unknown:
        available && mentalRevealed
          ? () => void submit('', target.id, undefined, 'did-not-know')
          : available && introductionRevealed
            ? () => rateIntroduction(0)
            : undefined,
      // Introductions (v0.16.5) and Flashcards (v0.16.6) offer two choices: no partial key.
      known:
        available && mentalRevealed
          ? () => void submit('', target.id, undefined, 'knew')
          : available && introductionRevealed
            ? () => rateIntroduction(2)
            : undefined,

      reading:
        available &&
        !mentalRevealed &&
        readingTarget &&
        !readingVisible &&
        !q.disambiguation?.reading &&
        canShowReading(q, s.config)
          ? () => void showReading()
          : undefined,
      skip:
        available &&
        (assessment || deferred) &&
        nextTarget &&
        !['mental', 'introduction'].includes(exercise.render)
          ? () => void submit('', nextTarget?.id, 'skipped')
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
    {
      composing: () => composing.current,
      // Only a question nothing was entered for yet can be settling.
      settling: () => available && !hasAnswer && !selectedTiles.length && settling(),
    },
  );
  function leave(completed = false) {
    if (groupActivity) {
      if (completed) groupActivity.onFinish();
      else groupActivity.onExit();
      return;
    }
    if (!completed) {
      void run(async () => {
        if (packId) await touchPackActivity([packId]);
        navigate(packId ? `/packs/${packId}` : '/practice?paused=1');
      });
      return;
    }
    void confirm({
      ...(exam
        ? {
            title: 'Submit this exam?',
            message:
              'Unanswered questions receive no credit. An incomplete final exam cannot complete the pack or improve its official best score.',
            confirmLabel: 'Submit exam',
          }
        : {
            title: 'Finish this session?',
            message:
              'You will see your results. Unanswered practice questions do not count as incorrect.',
            confirmLabel: 'Finish session',
          }),
      // A session finished elsewhere while the dialog was open is left as it is.
      action: () =>
        run(async () => {
          if (!(await current())) return;
          await db.transaction('rw', db.library, async () => {
            if ((await db.sessions.get(s.id))?.status === 'active') await finishSession(s.id);
          });
        }),
    });
  }
  const contextInstructionId = q.exercise === 'context-meaning' ? `context-${q.id}` : undefined;
  const showAmbiguity =
    !q.disambiguation?.notWords?.length &&
    !feedback &&
    !exam &&
    !assessment &&
    (building
      ? constructibleEquivalents(q).length > 0
      : q.exercise === 'en-ja-type' && !!q.equivalents?.length);
  const readingControl = !feedback &&
    !mentalRevealed &&
    // A word told apart by its reading already shows it (v0.17.0, 29A).
    !q.disambiguation?.reading &&
    canShowReading(q, s.config) &&
    readingTarget && (
      <div className="reading-control">
        {readingVisible && exercise.render === 'matching' && (
          <span lang="ja">
            {readingTarget.japanese} · {readingTarget.reading}
          </span>
        )}
        {!readingVisible && (
          <Button variant="ghost" disabled={busy} onClick={() => showReading()}>
            Show reading {shortcut('reading')}
          </Button>
        )}
      </div>
    );
  const canRevealOrSkip = !feedback && !['introduction', 'mental'].includes(exercise.render);
  const initialGroup = s.guided?.phase === 'practice' ? groupActivity?.details.group : undefined;
  // After submission the question stays in place with its answer locked; feedback follows it.
  const answerShown = !!feedback && !feedback.reveal && feedback.result !== 'skipped';
  const promptSentence = q.exercise === 'context-meaning' && q.prompt === q.example?.japanese;
  const promptAudio =
    (!feedback || promptSentence) &&
    !mentalRevealed &&
    !productionPrompt &&
    !(q.exercise === 'mental' && q.recallDirection !== 'meaning') &&
    !['reading', 'sentence-completion', 'sentence-choice'].includes(q.exercise) &&
    (q.exercise === 'context-meaning'
      ? audio.button(q.prompt, target.id, 'sentence')
      : audio.button(vocabularySpeech(target)));
  const matchingComplete =
    exercise.render === 'matching' &&
    !!feedback &&
    !feedback.reveal &&
    q.targets.every(({ id }) => s.resolved.includes(id));
  // On wider layouts Undo, Edit word and Edit sentence keep one column each, in this order, before
  // and after answering (v0.17.1, issue #23 7); the row shows on an ordinary feedback or
  // Flashcards reveal screen. On phones Undo stays in the
  // action footer (AGENTS.md); exams and protected checks show neither.
  const secondaryRow =
    rules.correct &&
    (feedback
      ? !!feedbackWord && !matchingComplete
      : exercise.render === 'mental' && mentalRevealed);
  const undoInRow = secondaryRow && !phoneFooter && undoAllowed(s);
  const undoButton = undoAllowed(s) && (
    <UndoButton scope={undoScope(s)} disabled={busy || editing} answerInput={typing && !feedback} />
  );
  const allMatched = q.targets.every(({ id }) => s.matchingResults?.[id]?.result === 'correct');
  const builtAnswer = selectedTiles.map((i) => tiles[i]);
  const formId = `answer-${q.id}`;
  const checkButton = (
    <Button
      type="submit"
      form={formId}
      data-practice-primary={!feedback || undefined}
      disabled={busy || !!feedback || !hasAnswer}
    >
      {submitLabel} {shortcut('submit')}
    </Button>
  );
  const revealAction = canRevealOrSkip && rules.reveal && (
    <RevealAnswer
      disabled={busy || !nextTarget}
      onReveal={() => void submit('', nextTarget?.id, 'revealed')}
      shortcut={shortcut('reveal', available && !!nextTarget)}
    />
  );
  const toggleKana = () => {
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
  };
  return (
    <div className="practice-active" data-keyboard-open={keyboardOpen || undefined}>
      <ExerciseHeader
        activity={
          initialGroup
            ? `Group ${initialGroup.number}`
            : exam
              ? s.officialExam
                ? 'Final exam'
                : 'Practice exam'
              : isolated
                ? 'Difficult words'
                : s.config.preparation && !s.config.preparationGroupId
                  ? 'Exam preparation'
                  : 'Practice'
        }
        details={details}
        step={initialGroup ? 'practice' : undefined}
        busy={busy || editing}
        // Exams and protected checks play nothing.
        voice={!exam && !assessment && !deferred}
        history={
          // Protected assessments and exams never offer history.
          !exam && !assessment && !deferred ? (
            <SessionHistory
              source={{ kind: 'session', sessionId: s.id }}
              disabled={busy || editing}
              finalFocus={() =>
                !feedback && !matchMedia('(pointer: coarse)').matches ? input.current : undefined
              }
            />
          ) : undefined
        }
        onExit={() => leave()}
        onFinish={() => leave(true)}
      />
      <ExerciseProgress
        label={exercise.name}
        position={position}
        completed={completed}
        total={s.config.unlimited ? undefined : planned}
        retry={q.phase === 'corrective' ? q.id : undefined}
      />
      {logged && <logged.SessionTape session={s} />}
      <ExerciseInstruction question={q} mode={mode} acceptKana={s.config.acceptKana} />
      <ExerciseStage layoutKey={q.id}>
        <section
          className="question-area"
          data-renderer={exercise.render}
          data-exercise={q.exercise}
          data-deferred={deferred || undefined}
          key={`${q.id}:${q.exercise}`}
        >
          {exercise.render === 'introduction' ? (
            // Reveal first, then the shared familiarity ratings, like pack introductions (PA-08).
            // The stored attempt is unchanged: Already familiar records the word as known;
            // Unfamiliar and Partially familiar record it as studied.
            !feedback && (
              <div className="discovery-question">
                <WordPrompt word={target} audio={audio.button(vocabularySpeech(target))} />
                <RecallCard
                  discovery
                  word={target}
                  example={q.example}
                  audio={(text, kind) =>
                    kind === 'sentence'
                      ? audio.button(text, target.id, 'sentence')
                      : audio.button(text)
                  }
                  revealed={introductionRevealed}
                  busy={busy}
                  onReveal={revealIntroduction}
                  onRate={rateIntroduction}
                />
              </div>
            )
          ) : exercise.render === 'matching' ? (
            <MatchingBoard
              question={q}
              mode={mode}
              once={exam}
              selected={left}
              leftResolved={(id) =>
                s.resolved.includes(id) ? { result: s.matchingResults?.[id]?.result } : undefined
              }
              rightResolved={(id) => (rightResolved(id) ? { result: rightResult(id) } : undefined)}
              missed={
                matchFlash?.result === 'incorrect'
                  ? { left: matchFlash.vocabularyId, right: matchFlash.distractorId }
                  : undefined
              }
              disabled={busy || !!feedback}
              onSelect={setLeft}
              onMatch={(id) => void submit(id, left)}
              shortcut={(action, active) => shortcut(action, available && active)}
              audio={(word) => audio.button(vocabularySpeech(word), word.id)}
              reveal={revealAction}
            >
              {readingControl}
            </MatchingBoard>
          ) : (
            <>
              <QuestionPrompt
                question={q}
                mode={mode}
                audio={promptAudio}
                readingVisible={readingVisible}
                answered={!!feedback || mentalRevealed}
              >
                {readingControl}
              </QuestionPrompt>
              {exercise.render === 'mental' ? (
                !feedback && (
                  <RecallCard
                    word={target}
                    direction={q.recallDirection}
                    example={q.example}
                    exampleCaption={exampleCaption(q, target, q.example)}
                    expected={q.expected}
                    equivalents={q.equivalents}
                    otherMeanings={q.otherMeanings}
                    audio={(text, kind) => audio.button(text, target.id, kind)}
                    revealed={mentalRevealed}
                    busy={busy || editing}
                    onReveal={revealMental}
                    onRate={(i) =>
                      void submit(
                        '',
                        target.id,
                        undefined,
                        (['did-not-know', 'partial', 'knew'] as const)[i],
                      )
                    }
                  />
                )
              ) : exercise.render === 'word-building' ? (
                (!feedback || answerShown) && (
                  <>
                    <WordBuilding
                      tiles={tiles}
                      selected={selectedTiles}
                      submitted={
                        feedback
                          ? builtAnswer.join('') === feedback.answer
                            ? builtAnswer
                            : Array.from(feedback.answer)
                          : undefined
                      }
                      result={feedback?.result}
                      disabled={!available}
                      onSelect={selectTile}
                      onRemove={(index) => setTiles(selectedTiles.filter((i) => i !== index))}
                      onClear={() => setTiles([])}
                      onCheck={submitConstruction}
                      submitLabel={submitLabel}
                    />
                    {revealAction}
                  </>
                )
              ) : exercise.render === 'choice' ? (
                <>
                  <ChoiceOptions
                    question={q}
                    mode={mode}
                    answered={!!feedback}
                    chosen={feedback?.distractorId}
                    pressed={!feedback && pressed?.questionId === q.id ? pressed.id : undefined}
                    disabled={busy || !!feedback}
                    onChoose={(id) => void submit(id)}
                    shortcut={(index) => shortcut(`choice${index + 1}`)}
                    audio={(c) =>
                      q.exercise === 'en-ja-choice' &&
                      c.id !== feedbackWord?.id &&
                      // Keyed by the option's own word, as its word playback is, so one
                      // recording serves both and a played option warms autoplay (A68).
                      audio.button(c.reading || c.label, target.id, 'option', c.id, {
                        text: c.label,
                        reading: c.reading,
                      })
                    }
                  />
                  {revealAction}
                </>
              ) : !feedback || answerShown ? (
                <>
                  {!feedback && s.formGuidance?.questionId === q.id && (
                    <p role="status">{s.formGuidance.message}</p>
                  )}
                  <PracticeInput
                    key={q.id}
                    question={q}
                    mode={mode}
                    id={formId}
                    inputRef={input}
                    value={feedback?.answer}
                    submitted={!!feedback}
                    result={feedback?.result}
                    disabled={busy || !!feedback}
                    kana={kanaEnabled}
                    onKanaToggle={toggleKana}
                    aria-describedby={!feedback ? contextInstructionId : undefined}
                    onFilled={(ready) => setFilled(ready ? q.id : undefined)}
                    onCompositionStart={() => {
                      composing.current = true;
                    }}
                    onCompositionEnd={() => {
                      composing.current = false;
                    }}
                    onBlur={() => {
                      composing.current = false;
                    }}
                    onSubmit={submitTyped}
                  >
                    {/* Hidden, not removed, after submission so the answer keeps its width; on
                        phones it sits in the action footer until submission (v0.14.11). */}
                    {!phoneFooter && checkButton}
                  </PracticeInput>
                  {phoneFooter && !feedback && <FooterSlot>{checkButton}</FooterSlot>}
                  {revealAction}
                </>
              ) : null}
            </>
          )}
          {secondaryRow && !feedback && (
            <div className="feedback-secondary">
              {undoInRow && undoButton}
              <PracticeEditor
                session={s}
                wordId={target.id}
                exampleId={q.example?.id}
                onOpenChange={setEditing}
              />
            </div>
          )}
          {showAmbiguity && (
            <p className="muted">
              Several words share this meaning. Other valid answers are accepted.
            </p>
          )}
          {matchingComplete ? (
            <MatchingComplete allMatched={allMatched}>
              <FooterSlot>
                <Button data-practice-primary disabled={busy} onClick={() => next()}>
                  Continue {shortcut('next', !busy && !editing)}
                </Button>
              </FooterSlot>
            </MatchingComplete>
          ) : feedback && feedbackWord ? (
            <PracticeFeedback
              feedback={feedback}
              question={q}
              word={feedbackWord}
              promptSentence={promptSentence}
              promptTranslation={!!promptTranslation(q)}
              target={target}
              wordAudio={audio.button(vocabularySpeech(feedbackWord), feedbackWord.id)}
              sentenceAudio={
                q.example && audio.button(q.example.japanese, feedbackWord.id, 'sentence')
              }
              acceptance={
                canAcceptManually(s) && (
                  <AcceptAnswer
                    question={q}
                    answer={feedback.answer}
                    disabled={busy}
                    onOnce={() => void accept()}
                    onAlways={() => void saveAlternative(feedback.answer)}
                  />
                )
              }
            >
              {secondaryRow && (
                <div className="feedback-secondary">
                  {undoInRow && undoButton}
                  <PracticeEditor
                    session={s}
                    wordId={feedback.vocabularyId}
                    exampleId={q.example?.id}
                    onOpenChange={setEditing}
                  />
                </div>
              )}
              <FooterSlot>
                <Button data-practice-primary disabled={busy} onClick={() => next()}>
                  Continue {shortcut('next', !busy && !editing)}
                </Button>
              </FooterSlot>
            </PracticeFeedback>
          ) : null}
        </section>
        {canRevealOrSkip && !rules.reveal && (
          <div className="question-actions">
            <Button
              variant="ghost"
              disabled={busy || !nextTarget}
              onClick={() => submit('', nextTarget?.id, 'skipped')}
            >
              <SkipForward size={16} />
              Skip {shortcut('skip', available && !!nextTarget)}
            </Button>
          </div>
        )}
        <ExerciseActions busy={busy || editing} onFinish={() => leave(true)}>
          {!undoInRow && undoButton}
        </ExerciseActions>
      </ExerciseStage>
      {logged && wide && <logged.SessionLog session={s} answered={!!feedback} />}
      {confirmation}
    </div>
  );
}

/** Keep composing text local so typing doesn't update the session, audio or shortcut trees. */
function PracticeInput({
  value,
  onFilled,
  ...props
}: Omit<ComponentProps<typeof TypedAnswer>, 'value' | 'onValueChange'> & {
  value?: string;
  onFilled: (ready: boolean) => void;
}) {
  const [draft, setDraft] = useState('');
  return (
    <TypedAnswer
      {...props}
      value={value ?? draft}
      onValueChange={(next) => {
        if (Boolean(next.trim()) !== Boolean(draft.trim())) onFilled(Boolean(next.trim()));
        setDraft(next);
      }}
    />
  );
}
