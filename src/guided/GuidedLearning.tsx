import { continuePack } from './continuePack';
import { packProgression } from './progression';
import { touchPackActivity } from './activity';
import { useImmersiveLearning } from '../practice/useImmersiveLearning';
import { ShortcutKey } from '../practice/ShortcutKey';
import { useShortcuts } from '../practice/shortcuts';
import { UndoButton } from '../practice/UndoButton';
import { PracticeEditor } from '../practice/PracticeEditor';
import { useIntroductionAudio } from '../pronunciation/useIntroductionAudio';
import { vocabularySpeech } from '../pronunciation/policy';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { useApp } from '../app/context';
import { Button, Empty } from '../components/ui';
import { db } from '../db/database';
import { summarize, percent } from '../analytics/metrics';

import { ActiveSession } from '../practice/ActiveSession';
import { RecallCard } from '../practice/RecallCard';
import { useStudyTime } from '../study/useStudyTime';
import { formatStudyTime, sumStudyTime } from '../study/ledger';
import { orderedMembers } from './policy';
import { WordProgress } from '../progression/WordProgress';
import { packPreparation } from '../progression/policy';
import { ProgressLine } from '../components/LearningSummary';
import { NextGroupUnlock } from './NextGroupUnlock';
import { ResultHeading, ResultMetric } from '../practice/ResultSummary';
import {
  finishGroup,
  rateIntroduction,
  revealIntroduction,
  startLearning,
  syncLearning,
} from './service';

export function GuidedLearningPage() {
  const { packId = '' } = useParams();
  const { packs, ready, run } = useApp();
  const navigate = useNavigate();
  const data = useLiveQuery(
    () =>
      db.transaction(
        'r',
        [db.packLearning, db.words, db.sessions, db.attempts, db.examples],
        async () => {
          const [saved, words, sessions, attempts, examples] = await Promise.all([
            db.packLearning.get(packId),
            db.words.where('packIds').equals(packId).toArray(),
            db.sessions.toArray(),
            db.attempts.toArray(),
            db.examples.toArray(),
          ]);
          return { packId, saved, words, sessions, attempts, examples };
        },
      ),
    [packId],
  );
  const pack = packs.find((p) => p.id === packId);
  const loaded = data?.packId === packId;
  const members = orderedMembers(loaded ? data.words : [], packId, pack?.wordOrder);
  const examples = loaded ? data.examples : [];
  const attempts = loaded ? data.attempts : [];
  const stage = loaded
    ? packProgression(packId, members, data.saved, data.sessions, attempts, examples)
    : undefined;
  const group = stage?.group;
  useImmersiveLearning(group?.phase === 'discover' && !group.finishedEarly);
  const current = group?.wordIds.flatMap((id) => members.find((w) => w.id === id) ?? []) ?? [];
  const discovery = current.find((w) => !group?.introduced[w.id]);
  const active = stage?.active?.guided ? stage.active : undefined;
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [editing, setEditing] = useState(false);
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
  const discoveryExample = examples.find((e) => e.vocabularyIds.includes(discovery?.id ?? ''));
  const discoveryAudio = useIntroductionAudio(
    group?.phase === 'discover' && !group.finishedEarly && !group.resumeSessionId && !active
      ? discovery
      : undefined,
    revealed,
    { example: discoveryExample },
  );
  async function work(action: () => Promise<unknown>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      await run(action);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const groupState = group && `${group.id}:${group.phase}:${!!discovery}`;
  const memberState = members.map(({ id, updatedAt }) => `${id}:${updatedAt}`).join('|');
  const phaseState = data?.sessions
    .filter((session) => session.guided?.packId === packId)
    .map((session) => `${session.id}:${session.status}`)
    .join('|');
  useEffect(() => {
    if (loaded && pack) void run(() => syncLearning(packId));
  }, [packId, pack?.id, loaded, memberState, groupState, phaseState]);
  const rate = (i: 0 | 1 | 2) => {
    if (group && discovery)
      void work(() =>
        rateIntroduction(
          packId,
          group.id,
          discovery.id,
          (['unfamiliar', 'partial', 'familiar'] as const)[i],
        ),
      );
  };
  const reveal = () => {
    if (group && discovery) void work(() => revealIntroduction(packId, group.id, discovery.id));
  };
  const discovering =
    group?.phase === 'discover' &&
    !!discovery &&
    !group.finishedEarly &&
    !group.resumeSessionId &&
    !editing &&
    !busy &&
    !active;
  const continueGroup = () => void work(async () => navigate(await continuePack(packId)));
  const canContinue = resultGroup !== undefined && !!stage && stage.next !== 'empty' && !busy;
  const resumeGroup = () => void work(() => startLearning(packId));
  const canResume =
    group?.phase !== 'complete' &&
    !!(group?.finishedEarly || group?.resumeSessionId) &&
    !active &&
    !busy;
  useShortcuts({
    next:
      discovering && !revealed
        ? reveal
        : canResume
          ? resumeGroup
          : canContinue
            ? continueGroup
            : undefined,
    unknown: discovering && revealed ? () => rate(0) : undefined,
    partial: discovering && revealed ? () => rate(1) : undefined,
    known: discovering && revealed ? () => rate(2) : undefined,
  });
  if (!loaded || !ready) return <p role="status">Opening learning…</p>;
  if (!pack)
    return (
      <Empty title="Pack unavailable">
        <Link to="/packs">Return to packs</Link>
      </Empty>
    );
  const coverage = stage?.allowed.length ?? 0;
  const leave = () =>
    void work(async () => {
      await touchPackActivity([packId]);
      navigate(`/packs/${packId}`);
    });
  if (group && stage && resultGroup) {
    const introductionSessions = data.sessions.filter(
      (session) =>
        session.guided?.packId === packId &&
        session.guided.groupId === group.id &&
        session.guided.phase !== 'difficult',
    );
    const introductionIds = new Set(introductionSessions.map(({ id }) => id));
    const practice = introductionSessions.filter((session) => session.guided?.phase === 'practice');
    const practiceIds = new Set(practice.map(({ id }) => id));
    const evidence = attempts.filter(
      (attempt) =>
        practiceIds.has(attempt.sessionId) &&
        !attempt.preparationSupport &&
        attempt.exercise !== 'introduction',
    );
    const practiced = new Set(evidence.map(({ vocabularyId }) => vocabularyId));
    const through = practice
      .flatMap(({ endedAt }) => endedAt ?? [])
      .sort()
      .at(-1);
    const preparation = packPreparation(members, attempts, examples, {
      sessionIds: practiceIds,
      through,
    });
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
    return (
      <div className="guided-results stack">
        <ResultHeading title={pack.name} subtitle={`Group ${stage.groupNumber} · Introduction`} />
        <div className="metrics-grid results-metrics">
          <ResultMetric
            label="Words introduced"
            value={current.filter((word) => group.introduced[word.id]).length}
          />
          <ResultMetric label="Words practiced" value={practiced.size} />
          <ResultMetric
            label="Introduction study time"
            value={time?.length ? formatStudyTime(sumStudyTime(time)) : 'Not recorded'}
          />
          {accuracy !== null && <ResultMetric label="Accuracy" value={percent(accuracy)} />}
        </div>
        {stage.nextGroupUnlock && <NextGroupUnlock {...stage.nextGroupUnlock} />}
        {!stage.nextGroupUnlock && !stage.pending.length && !!members.length && (
          <ProgressLine label="Exam preparation" value={stage.preparation.percent} />
        )}
        <div className="results-actions">
          {stage.next !== 'empty' && (
            <Button data-practice-primary disabled={busy} onClick={continueGroup}>
              {stage.action} <ShortcutKey action="next" active={canContinue} />
            </Button>
          )}
          <Button variant="ghost" onClick={leave}>
            Return to pack
          </Button>
        </div>
        {!!wordProgress.length && <WordProgress entries={wordProgress} />}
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
        {!group && (
          <Button
            variant="ghost"
            onClick={() => {
              void work(async () => {
                await touchPackActivity([packId]);
                navigate(`/packs/${packId}`);
              });
            }}
          >
            Return to pack
          </Button>
        )}
      </div>
      <div
        className="progress-track"
        role="progressbar"
        aria-label="Pack introduction coverage"
        aria-valuenow={coverage}
        aria-valuemin={0}
        aria-valuemax={Math.max(1, members.length)}
      >
        <div style={{ width: `${members.length ? (coverage / members.length) * 100 : 0}%` }} />
      </div>
      {!group ? (
        <section className="panel stack">
          <h2>Start learning</h2>
          <p>Discover a small group and practice its words.</p>
          <Button
            disabled={busy || !members.length}
            onClick={() => work(async () => navigate(await continuePack(packId)))}
          >
            Start learning
          </Button>
        </section>
      ) : (
        <>
          {group.phase !== 'discover' && (
            <div className="inline">
              <h2>Group {stage?.groupNumber} · Guided practice</h2>
              <span>
                {current.length} active words ·{' '}
                {current.filter((word) => group.introduced[word.id]).length} introduced
              </span>
            </div>
          )}
          {(group.finishedEarly || group.resumeSessionId) && !active ? (
            <section className="panel stack">
              <h2>
                Group {stage?.groupNumber} ·{' '}
                {group.phase === 'practice' ? 'Guided practice paused' : 'Introduction paused'}
              </h2>
              <Button data-practice-primary disabled={busy} onClick={resumeGroup}>
                {stage?.action} <ShortcutKey action="next" active={canResume} />
              </Button>
            </section>
          ) : active ? (
            <ActiveSession
              key={active.id}
              session={active}
              onPause={() => navigate(`/packs/${packId}`)}
            />
          ) : group.phase === 'discover' && discovery ? (
            <section className="question-area discovery-question">
              <p className="eyebrow">
                Group {stage?.groupNumber} · Discover · {Object.keys(group.introduced).length + 1} /{' '}
                {current.length}
              </p>
              <h2 className="question-prompt" lang="ja">
                {discovery.japanese}
                {discoveryAudio(vocabularySpeech(discovery), 'word')}
              </h2>
              {revealed && (
                <PracticeEditor
                  wordId={discovery.id}
                  exampleId={discoveryExample?.id}
                  onOpenChange={setEditing}
                />
              )}
              <RecallCard
                discovery
                word={discovery}
                example={discoveryExample}
                audio={discoveryAudio}
                revealed={revealed}
                busy={busy || editing}
                onReveal={reveal}
                onRate={rate}
              />
            </section>
          ) : (
            <div className="panel" role="status">
              Preparing your next questions…
            </div>
          )}
          {(!group.finishedEarly || active) && (
            <div className="group-options session-controls">
              <div className="inline">
                {!active && <UndoButton scope={`guided:${packId}`} disabled={busy} />}
                <Button
                  variant="ghost"
                  disabled={busy}
                  onClick={() => {
                    void work(async () => {
                      await touchPackActivity([packId]);
                      navigate(`/packs/${packId}`);
                    });
                  }}
                >
                  Save & exit
                </Button>
                {group.phase !== 'complete' && (
                  <Button
                    variant="ghost"
                    disabled={busy}
                    onClick={() => {
                      if (
                        confirm(
                          'Finish this group early? Unfinished words remain available; submitted answers are kept.',
                        )
                      )
                        void work(async () => {
                          await finishGroup(packId, group.id, group.phase);
                          navigate(`/packs/${packId}`);
                        });
                    }}
                  >
                    Finish session
                  </Button>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
