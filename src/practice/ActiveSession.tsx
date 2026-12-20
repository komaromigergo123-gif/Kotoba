import { packSessionId, touchPackActivity } from '../guided/activity';
import { useSessionAudio } from '../pronunciation/useSessionAudio';
import { speech } from '../pronunciation/speech';
import { vocabularySpeech } from '../pronunciation/policy';
import { Fragment, useEffect, useRef, useState } from 'react';
import { Eye, SkipForward } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { introducedIds } from '../guided/policy';
import {
  ExerciseActions,
  ExerciseHeader,
  ExerciseProgress,
  type ExerciseDetails,
} from './ExerciseHeader';
import { ExerciseStage } from './ExerciseStage';
import { useApp } from '../app/context';
import { useShortcuts } from './shortcuts';
import { ShortcutKey } from './ShortcutKey';
import { UndoButton } from './UndoButton';
import { undoAllowed, undoScope } from './undo';
import { PracticeEditor } from './PracticeEditor';
import { Button, Field } from '../components/ui';
import { useConfirm } from '../components/ConfirmDialog';
import { JapaneseInput, finalizeKana } from '../components/JapaneseInput';
import { db } from '../db/database';
import {
  plannedCount,
  scoredTargets,
  type Session,
  type Attempt,
  type InputCategory,
} from '../domain/models';
import { meaningsOf } from '../domain/meanings';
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
import { WordBuilding } from './WordBuilding';
import { constructibleEquivalents } from './wordBuilding';
import { wordTileActions } from './shortcutPolicy';
import { RecallCard } from './RecallCard';
import { PromptWord } from './PromptWord';
import { SessionHistory } from './SessionHistory';
import { useNavigate } from 'react-router-dom';
import { useImmersiveLearning } from './useImmersiveLearning';
import { useStudyTime } from '../study/useStudyTime';
import { SentenceText } from '../furigana/SentenceText';
import { prepareSentences } from '../furigana/analyzer';
import { FooterSlot, usePhoneFooter } from './ExerciseFooter';
import { useExerciseKeyboard } from './useExerciseKeyboard';
type SessionProps = {
  session: Session;
  groupActivity?: {
    details: ExerciseDetails;
    onExit: () => void;
    onFinish: () => void;
  };
};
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
  const { run, settings, packs, words } = useApp();
  const packId = packSessionId(s);
  const pack = packs.find(({ id }) => id === packId);
  const learning = useLiveQuery(
    () => (packId && !groupActivity ? db.packLearning.get(packId) : undefined),
    [packId, !!groupActivity],
  );
  const members =
    pack && !groupActivity
      ? words.filter((word) => !word.archived && word.packIds.includes(pack.id))
      : [];
  const introduced = introducedIds(learning);
  const groupIndex =
    learning?.groups.findIndex(({ id }) => id === s.config.preparationGroupId) ?? -1;
  const preparationGroup = learning?.groups[groupIndex];
  const groupMembers = preparationGroup
    ? members.filter(({ id }) => preparationGroup.wordIds.includes(id))
    : [];
  const details =
    groupActivity?.details ??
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
  const q = s.questions[s.index];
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
  const [typed, setTyped] = useState<{ questionId: string; value: string }>();
  const answer = typed?.questionId === q.id ? typed.value : '';
  const setAnswer = (value: string) => setTyped({ questionId: q.id, value });
  const [construction, setConstruction] = useState<{ questionId: string; tiles: number[] }>();
  const selectedTiles = construction?.questionId === q.id ? construction.tiles : [];
  const [pair, setPair] = useState<{ questionId: string; id: string }>();
  const left = pair?.questionId === q.id ? pair.id : '';
  const setLeft = (id: string) => setPair({ questionId: q.id, id });
  const audio = useSessionAudio(s, left);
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
            ? 'Answer revealed'
            : 'Saved';
  }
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
  const productionPrompt =
    q.exercise === 'word-building' ||
    q.exercise.startsWith('en-') ||
    (q.exercise === 'mental' && q.recallDirection === 'production');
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
  async function submit(
    value: string,
    id = target.id,
    result?: 'skipped' | 'revealed',
    selfAssessment?: Attempt['assessment'],
    known?: boolean,
  ) {
    if (lock.current || feedback) return;
    speech.cancel();
    input.current?.blur();
    lock.current = true;
    setBusy(true);
    try {
      await audio.settled();
      const saved = await run(() =>
        submitAnswer(s.id, id, value, {
          hint: false, // The engine preserves assistance recorded before v0.6.2.
          audioAssisted: audio.wasAssisted(id),
          durationMs: performance.now() - started.current,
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
      if (saved) awaitingRevision.current = { sessionId: s.id, revision: (s.revision ?? 0) + 1 };
      if (saved && exercise.render === 'matching') {
        if (!deferred) setMatchFlash(saved);
        setLeft('');
        started.current = performance.now();
      }
    } finally {
      setBusy(false);
      lock.current = false;
    }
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
  const revealMental = () =>
    void run(() =>
      db.transaction('rw', db.sessions, async () => {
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
      }),
    );
  /**
   * Confirm saving a rejected answer as an accepted alternative. Meaning recall saves it for one
   * meaning (chosen when the word has several) without adding a meaning (AUD-05), and warns when
   * the change outdates a current final exam result.
   */
  async function saveAlternative(answer: string, wordId: string) {
    // The saved word, not the question snapshot: the meaning is chosen among its current senses.
    const word = q.exercise === 'ja-en-type' ? await db.words.get(wordId) : undefined;
    const senses = word ? meaningsOf(word) : [];
    const chosen = { meaning: senses[0]?.meaning };
    const outdates = await alternativeOutdatesExam(s.id, answer, chosen.meaning).catch(() => false);
    const target =
      q.example?.targetVocabularyId &&
      ['context-meaning', 'sentence-completion'].includes(q.exercise)
        ? 'this authored example'
        : 'this vocabulary entry';
    void confirm({
      title: `Add “${answer}” as an accepted answer?`,
      message:
        senses.length === 1
          ? `It is accepted for “${senses[0].meaning}” without becoming a new meaning. Check the spelling.`
          : senses.length > 1
            ? 'It is accepted for the meaning you choose without becoming a new meaning. Check the spelling.'
            : `It is saved for ${target}. Check the spelling and intended sense.`,
      children: (
        <>
          {senses.length > 1 && (
            <MeaningChoice
              meanings={senses.map((sense) => sense.meaning)}
              onChange={(meaning) => (chosen.meaning = meaning)}
            />
          )}
          {outdates && (
            <p className="accept-exam-warning">
              This changes the content of a final exam you took, so its current result becomes
              outdated until you retake the exam.
            </p>
          )}
        </>
      ),
      confirmLabel: 'Accept & save',
      action: () => accept(answer, senses.length > 1 ? chosen.meaning : undefined),
    });
  }
  async function accept(alternative?: string, meaning?: string) {
    if (lock.current || !feedback) return;
    lock.current = true;
    setBusy(true);
    try {
      await run(() => acceptManually(s.id, alternative, feedback.id, meaning));
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }
  const submitTyped = () => {
    if (!answer.trim() || feedback || composing.current) return;
    const finalized = finalizeKana(input.current?.value ?? answer, kanaEnabled);
    setAnswer(finalized);
    void submit(finalized);
  };
  const available = !busy && !feedback && !editing;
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
  const setTiles = (indices: number[]) => setConstruction({ questionId: q.id, tiles: indices });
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
              ? () => setRevealedIntroduction(q.id)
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
    { composing: () => composing.current },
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
        run(() =>
          db.transaction('rw', db.tables, async () => {
            if ((await db.sessions.get(s.id))?.status === 'active') await finishSession(s.id);
          }),
        ),
    });
  }
  const contextTarget = q.exercise === 'context-meaning' ? q.example?.targetSurface : undefined;
  const contextParts = contextTarget ? q.prompt.split(contextTarget) : [];
  const highlighted = contextParts.length > 1;
  const contextInstructionId = q.exercise === 'context-meaning' ? `context-${q.id}` : undefined;
  const showAmbiguity =
    !feedback &&
    !exam &&
    !assessment &&
    (building
      ? constructibleEquivalents(q).length > 0
      : q.exercise === 'en-ja-type' && !!q.equivalents?.length);
  const readingControl = !feedback &&
    !mentalRevealed &&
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
  const contextualPrompt = ['context-meaning', 'sentence-completion', 'sentence-choice'].includes(
    q.exercise,
  );
  const promptTranslation =
    ['sentence-completion', 'sentence-choice'].includes(q.exercise) &&
    q.contextualVariant !== 'japanese-only' &&
    !!q.example?.translation;
  const matchingComplete =
    exercise.render === 'matching' &&
    !!feedback &&
    !feedback.reveal &&
    q.targets.every(({ id }) => s.resolved.includes(id));
  // Edit word, Edit sentence and, on wider layouts, Undo form one centered row on an ordinary
  // feedback or Flashcards reveal screen (v0.16.6, issue #18 §6). On phones Undo stays in the
  // action footer (AGENTS.md); exams and protected checks show neither.
  const secondaryRow =
    !deferred &&
    !assessment &&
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
      disabled={busy || !!feedback || !answer.trim()}
    >
      {submitLabel} {shortcut('submit')}
    </Button>
  );
  // On phones Reveal answer sits in the action footer below the primary action (v0.14.11).
  const revealAction = canRevealOrSkip && !assessment && !deferred && (
    <FooterSlot slot="secondary">
      <div className="reveal-action">
        <Button
          variant="ghost"
          disabled={busy || !nextTarget}
          onClick={() => submit('', nextTarget?.id, 'revealed')}
        >
          <Eye size={16} />
          Reveal answer {shortcut('reveal', available && !!nextTarget)}
        </Button>
      </div>
    </FooterSlot>
  );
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
              : 'Practice'
        }
        details={details}
        step={initialGroup ? 'practice' : undefined}
        busy={busy || editing}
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
        retry={q.phase === 'corrective'}
      />
      <ExerciseStage layoutKey={q.id}>
        <section
          className="question-area"
          data-renderer={exercise.render}
          data-exercise={q.exercise}
          data-deferred={deferred || undefined}
          key={q.id}
        >
          {exercise.render === 'introduction' ? (
            // Reveal first, then the shared familiarity ratings, like pack introductions (PA-08).
            // The stored attempt is unchanged: Already familiar records the word as known;
            // Unfamiliar and Partially familiar record it as studied.
            !feedback && (
              <div className="discovery-question">
                <div className="question-prompt ja-with-audio" lang="ja">
                  <PromptWord audio={audio.button(vocabularySpeech(target))}>
                    <h2>{target.japanese}</h2>
                  </PromptWord>
                </div>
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
                  onReveal={() => setRevealedIntroduction(q.id)}
                  onRate={rateIntroduction}
                />
              </div>
            )
          ) : exercise.render === 'matching' ? (
            <>
              <p className="muted">Select a Japanese word, then its English meaning.</p>
              <div className="matching-board">
                <div>
                  {q.targets.map((w, index) => (
                    <div className="match-item" key={w.id}>
                      <button
                        className={`match-card japanese-card ${left === w.id ? 'selected' : ''} ${matchingStyle(s.resolved.includes(w.id), s.matchingResults?.[w.id]?.result)} ${!deferred && matchFlash?.result === 'incorrect' && matchFlash.vocabularyId === w.id ? 'incorrect-choice' : ''}`}
                        disabled={busy || !!feedback || s.resolved.includes(w.id)}
                        onClick={() => setLeft(left === w.id ? '' : w.id)}
                      >
                        <span lang="ja">{w.japanese}</span>
                        {shortcut(`left${index + 1}`, available && !s.resolved.includes(w.id))}
                        {s.resolved.includes(w.id) &&
                          (!deferred && s.matchingResults?.[w.id]?.result === 'correct' ? (
                            <small className="sr-only">Correct pair</small>
                          ) : (
                            <small>{matchingLabel(s.matchingResults?.[w.id]?.result)}</small>
                          ))}
                        {!deferred &&
                          !exam &&
                          matchFlash?.result === 'incorrect' &&
                          matchFlash.vocabularyId === w.id && <small>Try again</small>}
                      </button>
                      <div className="match-audio">{audio.button(vocabularySpeech(w), w.id)}</div>
                    </div>
                  ))}
                </div>
                <div>
                  {q.choices.map((c, index) => (
                    <button
                      key={c.id}
                      className={`match-card ${matchingStyle(rightResolved(c.id), rightResult(c.id))} ${!deferred && matchFlash?.result === 'incorrect' && matchFlash.distractorId === c.id ? 'incorrect-choice' : ''}`}
                      disabled={busy || !!feedback || !left || rightResolved(c.id)}
                      onClick={() => submit(c.id, left)}
                    >
                      <span className="match-meaning">{c.label}</span>
                      {shortcut(`right${index + 1}`, available && !!left && !rightResolved(c.id))}
                      {rightResolved(c.id) &&
                        (!deferred && rightResult(c.id) === 'correct' ? (
                          <small className="sr-only">Correct pair</small>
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
              {revealAction}
              {readingControl}
              <p role="status" className="muted">
                {!deferred && matchFlash?.result === 'incorrect'
                  ? exam
                    ? 'Incorrect pair saved. Continue with another word.'
                    : 'Incorrect pair. Try another pairing.'
                  : ''}
              </p>
            </>
          ) : (
            <>
              <div
                className={`question-prompt ${productionPrompt ? 'english-prompt' : ''} ${contextualPrompt ? 'contextual-prompt' : ''}`}
                lang={productionPrompt ? 'en' : 'ja'}
              >
                {readingVisible &&
                !q.example?.targetVocabularyId &&
                q.exercise !== 'reading' &&
                !q.exercise.startsWith('en-') &&
                (contextualPrompt || highlighted) ? (
                  <ruby>
                    {q.prompt}
                    <rt>{target.reading}</rt>
                  </ruby>
                ) : highlighted ? (
                  contextParts.map((part, i) => (
                    <Fragment key={i}>
                      {i > 0 && <mark>{contextTarget}</mark>}
                      <SentenceText text={part} referenced={q.example?.vocabularyIds} />
                    </Fragment>
                  ))
                ) : contextualPrompt ? (
                  // Sentence furigana (D22) never reads the tested word or the blank.
                  <SentenceText
                    text={q.prompt}
                    referenced={q.example?.vocabularyIds}
                    conceal={q.example?.targetSurface || target.japanese}
                  />
                ) : (
                  // A word prompt is centered on its own; its speaker hangs beside it (v0.14.12).
                  <PromptWord audio={promptAudio}>
                    {readingVisible &&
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
                  </PromptWord>
                )}
                {(contextualPrompt || highlighted) && promptAudio}
              </div>
              {readingControl}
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
              {contextInstructionId && (!feedback || !highlighted) && (
                <p className="muted" id={contextInstructionId}>
                  {highlighted ? (
                    <>
                      Type the highlighted expression’s meaning.{' '}
                      <span className="sr-only">
                        Answer for <span lang="ja">{contextTarget}</span>.
                      </span>
                    </>
                  ) : feedback ? (
                    <>
                      Meaning of <strong lang="ja">{contextTarget || target.japanese}</strong>
                    </>
                  ) : (
                    <>
                      Type the meaning of{' '}
                      <strong lang="ja">{contextTarget || target.japanese}</strong> in this
                      sentence.
                    </>
                  )}
                </p>
              )}
              {q.exercise === 'en-ja-type' && !feedback && (
                <p className="muted">
                  {s.config.acceptKana
                    ? 'Type the Japanese word (kana accepted).'
                    : 'Type the written form.'}
                </p>
              )}
              {q.exercise === 'sentence-completion' && !feedback && (
                <p className="muted">Type the missing expression.</p>
              )}
              {q.exercise === 'reading' && !feedback && (
                <p className="muted">Type the kana reading.</p>
              )}
              {exercise.render === 'mental' ? (
                !feedback && (
                  <RecallCard
                    word={target}
                    direction={q.recallDirection}
                    example={q.example}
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
                  <div className="answer-options">
                    {q.choices.map((c, index) => (
                      <div className="choice-item" key={c.id}>
                        <button
                          className={`answer-card ${!deferred && feedback && c.id === target.id ? 'correct-choice' : ''} ${!deferred && feedback?.distractorId === c.id ? 'incorrect-choice' : ''}`}
                          disabled={busy || !!feedback}
                          onClick={() => submit(c.id)}
                        >
                          <span lang={q.exercise === 'en-ja-choice' ? 'ja' : 'en'}>{c.label}</span>
                          {shortcut(`choice${index + 1}`)}
                        </button>
                        {q.exercise === 'en-ja-choice' &&
                          c.id !== feedbackWord?.id &&
                          // Keyed by the option's own word, as its word playback is, so one
                          // recording serves both and a played option warms autoplay (A68).
                          audio.button(c.reading || c.label, target.id, 'option', c.id, {
                            text: c.label,
                            reading: c.reading,
                          })}
                      </div>
                    ))}
                  </div>
                  {revealAction}
                </>
              ) : !feedback || answerShown ? (
                <>
                  <form
                    id={formId}
                    className="answer-form"
                    autoComplete="off"
                    data-answered={!!feedback || undefined}
                    data-result={feedback && !deferred ? feedback.result : undefined}
                    onSubmit={(e) => {
                      e.preventDefault();
                      submitTyped();
                    }}
                  >
                    <JapaneseInput
                      inputRef={input}
                      enabled={kanaEnabled}
                      showToggle={!!category && !feedback}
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
                      aria-describedby={!feedback ? contextInstructionId : undefined}
                      data-practice-answer
                      type="text"
                      autoComplete="off"
                      autoCorrect="off"
                      autoCapitalize="off"
                      spellCheck={false}
                      lang={category ? 'ja' : 'en'}
                      placeholder={!category ? 'Type the English meaning…' : 'ここに入力…'}
                      value={feedback ? feedback.answer : answer}
                      disabled={busy || !!feedback}
                      onValueChange={setAnswer}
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
                    {/* Hidden, not removed, after submission so the answer keeps its width; on
                        phones it sits in the action footer until submission (v0.14.11). */}
                    {!phoneFooter && checkButton}
                  </form>
                  {phoneFooter && !feedback && <FooterSlot>{checkButton}</FooterSlot>}
                  {revealAction}
                </>
              ) : null}
            </>
          )}
          {secondaryRow && !feedback && (
            <div className="feedback-secondary">
              <PracticeEditor
                session={s}
                wordId={target.id}
                exampleId={q.example?.id}
                onOpenChange={setEditing}
              />
              {undoInRow && undoButton}
            </div>
          )}
          {showAmbiguity && (
            <p className="muted">
              Several words share this meaning. Other valid answers are accepted.
            </p>
          )}
          {matchingComplete ? (
            <div
              className={`feedback matching-complete ${allMatched ? 'feedback-correct' : ''}`}
              role="status"
            >
              <strong>{allMatched ? 'All pairs matched' : 'All pairs completed'}</strong>
              <FooterSlot>
                <Button data-practice-primary disabled={busy} onClick={() => next()}>
                  Continue {shortcut('next', !busy && !editing)}
                </Button>
              </FooterSlot>
            </div>
          ) : feedback && feedbackWord ? (
            <PracticeFeedback
              feedback={feedback}
              question={q}
              word={feedbackWord}
              promptSentence={promptSentence}
              promptTranslation={promptTranslation}
              target={target}
              wordAudio={audio.button(vocabularySpeech(feedbackWord), feedbackWord.id)}
              sentenceAudio={
                q.example && audio.button(q.example.japanese, feedbackWord.id, 'sentence')
              }
              acceptance={
                canAcceptManually(s) && (
                  <div className="inline">
                    <Button variant="ghost" disabled={busy} onClick={() => void accept()}>
                      Accept manually
                    </Button>
                    <Button
                      variant="ghost"
                      disabled={busy}
                      onClick={() => void saveAlternative(feedback.answer, feedback.vocabularyId)}
                    >
                      Accept & save alternative
                    </Button>
                  </div>
                )
              }
            >
              {secondaryRow && (
                <div className="feedback-secondary">
                  <PracticeEditor
                    session={s}
                    wordId={feedback.vocabularyId}
                    exampleId={q.example?.id}
                    onOpenChange={setEditing}
                  />
                  {undoInRow && undoButton}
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
        {canRevealOrSkip && (assessment || deferred) && (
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
      {confirmation}
    </div>
  );
}

/** The meaning a saved Meaning recall alternative belongs to. */
function MeaningChoice({
  meanings,
  onChange,
}: {
  meanings: string[];
  onChange: (meaning: string) => void;
}) {
  const [value, setValue] = useState(meanings[0]);
  return (
    <Field label="Meaning">
      <select
        value={value}
        onChange={(event) => {
          setValue(event.target.value);
          onChange(event.target.value);
        }}
      >
        {meanings.map((meaning) => (
          <option key={meaning} value={meaning}>
            {meaning}
          </option>
        ))}
      </select>
    </Field>
  );
}
