import { exampleFor } from '../practice/wordExample';
import { RecoveryChanges } from '../progression/DifficultWords';
import { usePackLaunch } from './PackLaunch';
import {
  EXAM_READINESS_LABEL,
  remainingWords,
  guidedActivity,
  packProgression,
} from './progression';
import { touchPackActivity } from './activity';
import { useFreshActivity } from '../practice/useFreshActivity';
import { freshness } from '../sync/service';
import { useImmersiveLearning } from '../practice/useImmersiveLearning';
import { ShortcutKey } from '../practice/ShortcutKey';
import { useSettling, useShortcuts } from '../practice/shortcuts';
import { UndoButton } from '../practice/UndoButton';
import { warmUndoGuard } from '../practice/undo';
import { usePhoneFooter } from '../practice/ExerciseFooter';
import { PracticeEditor } from '../practice/PracticeEditor';
import { useIntroductionAudio } from '../pronunciation/useIntroductionAudio';
import { vocabularySpeech } from '../pronunciation/policy';
import { speech } from '../pronunciation/speech';
import { stepShown, stepStarted } from '../diagnostics/speed';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { useApp, useAttemptHistory } from '../app/context';
import { Button, Empty } from '../components/ui';
import { useConfirm } from '../components/ConfirmDialog';
import { db } from '../db/database';
import { summarize, percent } from '../analytics/metrics';

import { ActiveSession } from '../practice/ActiveSession';
import { ExerciseActions, ExerciseHeader, ExerciseProgress } from '../practice/ExerciseHeader';
import { prepareSentences } from '../furigana/analyzer';
import { ExerciseStage } from '../practice/ExerciseStage';
import { RecallCard } from '../practice/RecallCard';
import { ResultHistory, SessionHistory } from '../practice/SessionHistory';
import { useStudyTime } from '../study/useStudyTime';
import { formatStudyTime, sumStudyTime } from '../study/ledger';
import { orderedMembers } from './policy';
import { WordProgress } from '../progression/WordProgress';
import { packPreparation } from '../progression/policy';
import { ProgressLine } from '../components/LearningSummary';
import { MixedPreparationNote, NextGroupUnlock } from './NextGroupUnlock';
import { familiarities } from '../domain/labels';
import { ResultHeading, ResultMetric } from '../practice/ResultSummary';
import { WordPrompt } from '../practice/ExerciseView';
import {
  finishGroup,
  rateIntroduction,
  revealIntroduction,
  startLearning,
  syncLearning,
} from './service';

/** The difficulty recovery a finished session recorded, read with the whole session (v0.17.7). */
function SessionRecovery({ sessionId }: { sessionId: string }) {
  const session = useLiveQuery(() => db.sessions.get(sessionId), [sessionId]);
  return session?.difficultyChanges ? (
    <RecoveryChanges changes={session.difficultyChanges} />
  ) : null;
}

export function GuidedLearningPage() {
  const { packId = '' } = useParams();
  const { packs, words, examples, sessions, ready, run, credits } = useApp();
  const navigate = useNavigate();
  const { launchPack, conflictDialog, busy: launching } = usePackLaunch();
  const data = useLiveQuery(
    async () => ({ packId, saved: await db.packLearning.get(packId) }),
    [packId],
  );
  const pack = packs.find((p) => p.id === packId);
  const loaded = data?.packId === packId;
  const members = useMemo(
    () => orderedMembers(words, packId, pack?.wordOrder),
    [words, packId, pack?.wordOrder],
  );
  const saved = data?.saved;
  const activity = useMemo(
    () => (loaded ? guidedActivity(packId, members, saved, sessions) : undefined),
    [loaded, packId, members, saved, sessions],
  );
  const attempts = useAttemptHistory(!activity);
  const { attemptsBySession } = attempts;
  const stage =
    loaded && !activity
      ? packProgression(
          packId,
          members,
          data.saved,
          sessions,
          attempts,
          examples,
          attemptsBySession,
          credits,
        )
      : undefined;
  const group = activity?.group ?? stage?.group;
  const current = group?.wordIds.flatMap((id) => members.find((w) => w.id === id) ?? []) ?? [];
  const pending = current.filter((word) => !group?.introduced[word.id]);
  const discovery = pending[0];
  const finalIntroduction = pending.length === 1;
  const introduced = current.length - pending.length;
  const active = activity?.active;
  const introducing = group?.phase === 'discover' && !group.finishedEarly && !group.resumeSessionId;
  useImmersiveLearning(!!introducing && !active);
  // The first rating finds its Undo guard prepared, like the first answer of a session (v0.17.7).
  useEffect(() => {
    if (introducing) void warmUndoGuard();
  }, [introducing]);
  useFreshActivity();
  useEffect(() => {
    if (introducing && discovery && matchMedia('(max-width: 640px)').matches)
      window.scrollTo({ top: 0, behavior: 'instant' });
  }, [introducing, discovery?.id]);
  const [busy, setBusy] = useState(false);
  const [confirm, confirmation] = useConfirm();
  const lock = useRef(false);
  const [editing, setEditing] = useState(false);
  const phone = usePhoneFooter();
  useStudyTime(
    pack &&
      group?.phase === 'discover' &&
      discovery &&
      !group.finishedEarly &&
      !group.resumeSessionId &&
      !active &&
      !editing
      ? { packId, groupId: group.id, exercise: 'introduction' }
      : undefined,
  );
  const resultGroup = group?.phase === 'complete' && !active ? group.id : undefined;
  const recorded = useLiveQuery(
    () => (resultGroup ? db.studyTime.where('groupId').equals(resultGroup).toArray() : []),
    [resultGroup],
  );
  const revealed = !!discovery && group?.revealedWordId === discovery.id;
  // Only the words shown next need examples, so a rating never searches the library's (v0.17.7).
  const shownIds = pending.slice(0, 5).map(({ id }) => id);
  const shownExamples = useMemo(() => {
    const shown = new Set(shownIds);
    return examples.filter(
      ({ targetVocabularyId, vocabularyIds }) =>
        shown.has(targetVocabularyId ?? '') || vocabularyIds.some((id) => shown.has(id)),
    );
  }, [examples, shownIds.join()]);
  const discoveryExample = discovery && exampleFor(discovery, shownExamples);
  // The example's readings are prepared before the answer is revealed (v0.14.11).
  const discoverySentence = discoveryExample?.japanese;
  useEffect(() => {
    if (discoverySentence)
      prepareSentences([
        { prompt: '', exercise: 'introduction', example: { japanese: discoverySentence } },
      ]);
  }, [discoverySentence]);
  const discoveryAudio = useIntroductionAudio(
    group?.phase === 'discover' && !group.finishedEarly && !group.resumeSessionId && !active
      ? discovery
      : undefined,
    revealed,
    {
      example: discoveryExample,
      upcoming: pending.slice(1, 5).map((word) => ({
        word,
        example: exampleFor(word, shownExamples),
      })),
    },
  );
  async function work(action: () => Promise<unknown>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      // Another device's progress in this group arrives before anything changes here (v0.17.1).
      await freshness.ready();
      await run(action);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const groupState = group && `${group.id}:${group.phase}:${!!discovery}`;
  // A rating edits familiarity, but the next pending introduction still belongs to
  // the same group. Only membership/order changes or finishing discovery need a sync.
  const memberState = useMemo(
    () => JSON.stringify(members.map(({ id, updatedAt }) => (introducing ? id : [id, updatedAt]))),
    [members, introducing],
  );
  const phaseState = sessions
    .filter((session) => session.guided?.packId === packId)
    .map((session) => `${session.id}:${session.status}`)
    .join('|');
  useEffect(() => {
    if (loaded && pack) void run(() => syncLearning(packId));
  }, [packId, pack?.id, loaded, memberState, groupState, phaseState]);
  const rate = (i: 0 | 1 | 2) => {
    if (!group || !discovery || busy) return;
    stepStarted('rate', 'introduction', 'introduction', { audio: !!speech.snapshot().active });
    void work(() => rateIntroduction(packId, group.id, discovery.id, familiarities[i]));
  };
  const reveal = () => {
    if (!group || !discovery || busy) return;
    stepStarted('show-answer', 'introduction', 'introduction', {
      audio: !!speech.snapshot().active,
    });
    void work(() => revealIntroduction(packId, group.id, discovery.id));
  };
  useEffect(() => stepShown(), [discovery?.id, revealed]);
  const discovering =
    group?.phase === 'discover' &&
    !!discovery &&
    !group.finishedEarly &&
    !group.resumeSessionId &&
    !editing &&
    !busy &&
    !active;
  const continueGroup = () => stage && launchPack(packId, stage.next, stage.active);
  const canContinue =
    resultGroup !== undefined && !!stage && stage.next !== 'empty' && !busy && !launching;
  const resumeGroup = () => void work(() => startLearning(packId));
  const canResume =
    group?.phase !== 'complete' &&
    !!(group?.finishedEarly || group?.resumeSessionId) &&
    !active &&
    !busy;
  const settling = useSettling(discovery?.id ?? '');
  useShortcuts(
    {
      next:
        discovering && !revealed
          ? reveal
          : canResume
            ? resumeGroup
            : canContinue
              ? continueGroup
              : undefined,
      unknown: discovering && revealed ? () => rate(0) : undefined,
      known: discovering && revealed ? () => rate(2) : undefined,
    },
    { settling: () => discovering && !revealed && settling() },
  );
  if (!loaded || !ready) return <p role="status">Opening learning…</p>;
  if (!pack)
    return (
      <Empty title="Pack unavailable">
        <Link to="/packs">Return to Packs</Link>
      </Empty>
    );
  const coverage = activity?.coverage ?? stage?.allowed.length ?? 0;
  const leave = () =>
    void work(async () => {
      await touchPackActivity([packId]);
      navigate(`/packs/${packId}`);
    });
  if (group && stage && resultGroup) {
    const introductionSessions = sessions.filter(
      (session) =>
        session.guided?.packId === packId &&
        session.guided.groupId === group.id &&
        session.guided.phase !== 'difficult',
    );
    const introductionIds = new Set(introductionSessions.map(({ id }) => id));
    const practice = introductionSessions.filter((session) => session.guided?.phase === 'practice');
    const practiceIds = new Set(practice.map(({ id }) => id));
    const evidence = practice
      .flatMap(({ id }) => attemptsBySession.get(id) ?? [])
      .filter((attempt) => !attempt.preparationSupport && attempt.exercise !== 'introduction');
    const practiced = new Set(evidence.map(({ vocabularyId }) => vocabularyId));
    const through = practice
      .flatMap(({ endedAt }) => endedAt ?? [])
      .sort()
      .at(-1);
    const preparation = packPreparation(
      members,
      attempts,
      examples,
      { sessionIds: practiceIds, through },
      credits,
    );
    const wordProgress = [
      ...preparation.wordProgress,
      ...preparation.entries
        .filter(
          ({ word, applicable }) =>
            applicable &&
            group.introduced[word.id] &&
            current.some((item) => item.id === word.id) &&
            !practiced.has(word.id),
        )
        .map(({ word, percent }) => ({ word, percent, change: 0, introducedOnly: true })),
    ];
    const time = recorded?.filter(
      (row) =>
        row.groupId === resultGroup && (!row.sessionId || introductionIds.has(row.sessionId)),
    );
    const accuracy = summarize(evidence).accuracy;
    const lastPractice = practice
      .filter((session) => session.status !== 'active')
      .sort((a, b) => (b.endedAt ?? '').localeCompare(a.endedAt ?? ''))[0];
    return (
      <div className="guided-results session-results">
        {/* Introduction-and-practice results use the ordinary results' metrics (PA-04). */}
        <ResultHeading
          title={pack.name}
          subtitle={`Group ${stage.groupNumber} · ${practice.length ? 'Introduction and practice' : 'Introduction'}`}
        />
        <div className="metrics-grid results-metrics session-metrics">
          <ResultMetric
            label="Accuracy"
            value={accuracy === null ? 'Not assessed' : percent(accuracy)}
          />
          <ResultMetric
            label="Study time"
            value={time?.length ? formatStudyTime(sumStudyTime(time)) : 'Not recorded'}
          />
        </div>
        <div className="results-actions results-footer">
          {stage.next !== 'empty' && (
            <Button data-practice-primary disabled={!canContinue} onClick={continueGroup}>
              {stage.action} <ShortcutKey action="next" active={canContinue} />
            </Button>
          )}
          <Button variant="secondary" onClick={leave}>
            Return to pack
          </Button>
        </div>
        {lastPractice && (
          <div className="results-secondary">
            <ResultHistory sessionId={lastPractice.id} />
          </div>
        )}

        {stage.nextGroupUnlock && <NextGroupUnlock {...stage.nextGroupUnlock} />}
        {!stage.nextGroupUnlock && !stage.pending.length && !!members.length && (
          <ProgressLine label={EXAM_READINESS_LABEL} value={stage.preparation.percent} />
        )}
        {!!members.length && <p className="muted">{remainingWords(stage.preparation)}</p>}
        {stage.next === 'prepare' && <MixedPreparationNote />}
        {lastPractice && <SessionRecovery sessionId={lastPractice.id} />}
        {!!wordProgress.length && <WordProgress entries={wordProgress} />}
        {conflictDialog}
      </div>
    );
  }
  const finishEarly = () => {
    if (group)
      void confirm({
        title: 'Finish this group early?',
        message: 'Unfinished words remain available; submitted answers are kept.',
        confirmLabel: 'Finish group',
        action: () =>
          work(async () => {
            await finishGroup(packId, group.id, group.phase);
            navigate(`/packs/${packId}`);
          }),
      });
  };
  if (group && activity) {
    const details = {
      packName: pack.name,
      coverage: { introduced: coverage, total: members.length },
      group: { number: activity.groupNumber, introduced, total: current.length },
    };
    if (active)
      return (
        <>
          <ActiveSession
            key={active.id}
            session={active}
            groupActivity={
              active.guided?.phase === 'practice'
                ? { details, onExit: leave, onFinish: finishEarly }
                : undefined
            }
          />
          {confirmation}
        </>
      );
    if (introducing)
      return (
        <div className="practice-active">
          <ExerciseHeader
            activity={`Group ${activity.groupNumber}`}
            details={details}
            step="introduction"
            busy={busy || editing}
            history={
              <SessionHistory
                source={{ kind: 'introduction', packId, groupId: group.id }}
                disabled={busy || editing}
              />
            }
            onExit={leave}
            onFinish={finishEarly}
          />
          {discovery ? (
            <>
              <ExerciseProgress
                label="Vocabulary introduction"
                position={introduced + 1}
                completed={introduced}
                total={current.length}
              />
              <ExerciseStage layoutKey={discovery.id}>
                <section className="question-area discovery-question" key={discovery.id}>
                  <WordPrompt
                    word={discovery}
                    audio={discoveryAudio(vocabularySpeech(discovery), 'word')}
                  />
                  <RecallCard
                    discovery
                    finalIntroduction={finalIntroduction}
                    word={discovery}
                    example={discoveryExample}
                    audio={discoveryAudio}
                    revealed={revealed}
                    busy={busy || editing}
                    onReveal={reveal}
                    onRate={rate}
                  />
                  {/* One centered row of secondary actions (v0.16.5); on phones Undo stays in
                      the action footer. */}
                  <div className="introduction-secondary">
                    {!phone && <UndoButton scope={`guided:${packId}`} disabled={busy || editing} />}
                    {revealed && (
                      <PracticeEditor
                        packId={packId}
                        wordId={discovery.id}
                        exampleId={discoveryExample?.id}
                        onOpenChange={setEditing}
                      />
                    )}
                  </div>
                </section>
                <ExerciseActions busy={busy || editing} onFinish={finishEarly}>
                  {phone && <UndoButton scope={`guided:${packId}`} disabled={busy || editing} />}
                </ExerciseActions>
              </ExerciseStage>
            </>
          ) : (
            <>
              <p className="question-area" role="status">
                Preparing your next questions…
              </p>
              <ExerciseActions busy={busy || editing} onFinish={finishEarly} />
            </>
          )}
          {confirmation}
        </div>
      );
  }
  return (
    <div className="guided-learning stack">
      <div className="page-heading heading-actions">
        <div>
          <h1>{pack.name}</h1>
          <p>
            {coverage} / {members.length} introduced
          </p>
        </div>
        <Button variant="ghost" onClick={leave}>
          Return to pack
        </Button>
      </div>
      {!group ? (
        <section className="panel stack">
          <h2>Start learning</h2>
          <p>Discover a small group and practice its words.</p>
          <Button disabled={busy || !members.length} onClick={continueGroup}>
            Start learning
          </Button>
        </section>
      ) : group.finishedEarly || group.resumeSessionId ? (
        <section className="panel stack">
          <h2>
            Group {stage?.groupNumber} ·{' '}
            {group.phase === 'practice' ? 'Practice paused' : 'Introduction paused'}
          </h2>
          <Button data-practice-primary disabled={busy} onClick={resumeGroup}>
            {stage?.action} <ShortcutKey action="next" active={canResume} />
          </Button>
        </section>
      ) : (
        <p role="status">Preparing your next questions…</p>
      )}
    </div>
  );
}
