import { continuePack } from './continuePack';
import { packProgression } from './progression';
import { currentGroup, recoverLearning } from './lifecycle';
import { touchPackActivity } from './activity';
import { VocabularyFeedback } from '../practice/VocabularyFeedback';
import { useImmersiveLearning } from '../practice/useImmersiveLearning';
import { ShortcutKey } from '../practice/ShortcutKey';
import { useShortcuts } from '../practice/shortcuts';
import { UndoButton } from '../practice/UndoButton';
import { PracticeEditor } from '../practice/PracticeEditor';
import { useIntroductionAudio } from '../pronunciation/useIntroductionAudio';
import { PronunciationButton } from '../pronunciation/Pronunciation';
import { vocabularySpeech } from '../pronunciation/policy';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { useApp } from '../app/context';
import { Button, Dialog, Empty } from '../components/ui';
import { db } from '../db/database';
import { eligibleIndependent, type Attempt } from '../domain/models';
import { difficulty, effectiveDifficulty } from '../analytics/metrics';
import { ActiveSession } from '../practice/ActiveSession';
import { RecallCard } from '../practice/RecallCard';
import { useStudyTime } from '../study/useStudyTime';
import { formatStudyTime, sumStudyTime } from '../study/ledger';
import { groupEvidence, orderedMembers } from './policy';
import {
  finishGroup,
  learningProgress,
  rateIntroduction,
  revealIntroduction,
  startLearning,
  syncLearning,
} from './service';

export function GuidedLearningPage() {
  const { packId = '' } = useParams();
  const { packs, words, examples, sessions, attempts, metrics, ready, run } = useApp();
  const navigate = useNavigate();
  const savedLearning = useLiveQuery(() => db.packLearning.get(packId), [packId]);
  const pack = packs.find((p) => p.id === packId);
  const learning = recoverLearning(
    savedLearning,
    words.filter((w) => !w.archived && w.packIds.includes(packId)),
    sessions,
  );
  const group = currentGroup(learning);
  useImmersiveLearning(group?.phase === 'discover');
  const members = orderedMembers(words, packId, pack?.wordOrder);
  const memberIds = new Set(members.map((w) => w.id));
  const current = group?.wordIds.flatMap((id) => members.find((w) => w.id === id) ?? []) ?? [];
  const discovery = current.find((w) => !group?.introduced[w.id]);
  const active = sessions.find(
    (s) => s.status === 'active' && s.guided?.packId === packId && s.guided?.groupId === group?.id,
  );
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [reviewId, setReviewId] = useState<string>();
  const [editing, setEditing] = useState(false);
  const review = members.find((w) => w.id === reviewId);
  useStudyTime(
    pack && group?.phase === 'discover' && discovery && !group.finishedEarly && !active && !editing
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
    group?.phase === 'discover' && !active && !review ? discovery : undefined,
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
  useEffect(() => {
    if (ready && pack) void run(() => syncLearning(packId));
  }, [packId, ready, words, sessions]);
  useEffect(() => {
    if (ready && pack)
      void run(async () => {
        if ((await db.packLearning.get(packId))?.groups.length) await startLearning(packId);
      });
  }, [packId, ready]);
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
    !review &&
    !editing &&
    !busy &&
    !active;
  const progress = learningProgress(learning, members, attempts);
  const stage =
    pack && (group?.phase === 'complete' || !group)
      ? packProgression(packId, members, savedLearning, sessions, attempts, examples)
      : undefined;
  const continueGroup = () => void work(async () => navigate(await continuePack(packId)));
  const canContinue =
    resultGroup !== undefined &&
    !group?.finishedEarly &&
    !!stage &&
    stage.next !== 'empty' &&
    !busy &&
    !active &&
    !review;
  const resumeGroup = () => void work(() => startLearning(packId));
  const canResume = !!group?.finishedEarly && !busy;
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
  if (!pack)
    return (
      <Empty title="Pack unavailable">
        <Link to="/packs">Return to packs</Link>
      </Empty>
    );
  const groupAttempts = group
    ? groupEvidence(group, attempts)
    : { evidence: [], practiced: new Set<string>() };
  const checkIds = new Set(
    sessions
      .filter((s) => s.guided?.groupId === group?.id && s.guided?.phase === 'check')
      .map((s) => s.id),
  );
  const checks = groupAttempts.evidence.filter((a) => checkIds.has(a.sessionId));
  const checked = checks.filter(eligibleIndependent);
  const self = checks.filter((a) => a.assessment);
  const latest = new Map<string, Attempt>();
  for (const a of [...groupAttempts.evidence].sort((a, b) =>
    a.timestamp.localeCompare(b.timestamp),
  ))
    latest.set(`${a.vocabularyId}:${a.skill}`, a);
  const attention = current.filter(
    (w) =>
      effectiveDifficulty(w, metrics.get(w.id)) ||
      !checks.some((a) => a.vocabularyId === w.id) ||
      [...latest.values()].some(
        (a) => a.vocabularyId === w.id && (difficulty(a) || a.equivalent || a.result === 'manual'),
      ),
  );
  return (
    <div className="guided-learning stack">
      <div className="page-heading heading-actions">
        <div>
          <h1>{pack.name}</h1>
          <p>
            {progress.introduced} / {members.length} introduced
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
        aria-valuenow={progress.introduced}
        aria-valuemin={0}
        aria-valuemax={Math.max(1, members.length)}
      >
        <div
          style={{ width: `${members.length ? (progress.introduced / members.length) * 100 : 0}%` }}
        />
      </div>
      {!group ? (
        <section className="panel stack">
          <h2>Start learning</h2>
          <p>
            Discover a small group, practice, then try a short recall check. Continue or stop
            whenever you choose.
          </p>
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
              <h2>
                Group {learning!.groups.indexOf(group) + 1} ·{' '}
                {group.phase === 'complete'
                  ? 'Group results'
                  : group.phase === 'practice'
                    ? 'Guided practice'
                    : 'Recall check'}
              </h2>
              <span>
                {current.length} active words ·{' '}
                {Object.keys(group.introduced).filter((id) => memberIds.has(id)).length} introduced
              </span>
            </div>
          )}
          {group.finishedEarly ? (
            <Button data-practice-primary disabled={busy} onClick={resumeGroup}>
              Continue group <ShortcutKey action="next" active={canResume} />
            </Button>
          ) : active ? (
            <ActiveSession
              key={active.id}
              session={active}
              onPause={() => navigate(`/packs/${packId}`)}
            />
          ) : group.phase === 'discover' && discovery ? (
            <section className="question-area discovery-question">
              <p className="eyebrow">
                Group {learning!.groups.indexOf(group) + 1} · Discover ·{' '}
                {Object.keys(group.introduced).length + 1} / {current.length}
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
          ) : group.phase === 'complete' ? (
            <section className="panel stack" aria-label="Group results">
              {!!recorded?.length && (
                <p>
                  <strong>Study time</strong> · {formatStudyTime(sumStudyTime(recorded))}
                </p>
              )}
              <p>
                {Object.keys(group.introduced).length} words introduced (
                {Object.values(group.introduced).filter((i) => i.source === 'shared').length} using
                shared familiarity or earlier encounters).
              </p>
              <p>
                {groupAttempts.practiced.size} / {group.wordIds.length} words received retrieval
                practice.
              </p>
              <p>
                <strong>Checked recall:</strong>{' '}
                {checked.filter((a) => a.result === 'correct').length} correct / {checked.length}{' '}
                eligible independent checks. {checked.length ? '' : 'Not assessed.'}
              </p>
              <p>
                <strong>Mental recall:</strong> {self.filter((a) => a.assessment === 'knew').length}{' '}
                full · {self.filter((a) => a.assessment === 'partial').length} partial ·{' '}
                {self.filter((a) => a.assessment === 'did-not-know').length} did not know /{' '}
                {self.length} ratings.
              </p>
              <p>
                {current.filter((w) => !checks.some((a) => a.vocabularyId === w.id)).length} active
                words without a recall check. {checks.filter((a) => a.result === 'skipped').length}{' '}
                skipped answers. {attention.length} words still need attention.
              </p>
              {(group.checkSkipped || group.finishedEarly) && (
                <p className="muted">
                  Finished with incomplete evidence. Untested words have no successful recall
                  result.
                </p>
              )}
              {!!attention.length && (
                <div className="inline" aria-label="Words needing attention">
                  {attention.map((word) => (
                    <Button key={word.id} variant="ghost" onClick={() => setReviewId(word.id)}>
                      <span lang="ja">{word.japanese}</span> · {word.meanings[0]}
                    </Button>
                  ))}
                </div>
              )}

              <div className="inline">
                {stage && stage.next !== 'empty' && (
                  <Button data-practice-primary disabled={busy} onClick={continueGroup}>
                    {stage.action} <ShortcutKey action="next" active={canContinue} />
                  </Button>
                )}
                <Button
                  variant="ghost"
                  onClick={() => {
                    void work(async () => {
                      await touchPackActivity([packId]);
                      navigate(`/packs/${packId}`);
                    });
                  }}
                >
                  Finish for now
                </Button>
              </div>
            </section>
          ) : (
            <p role="status">Preparing your next questions…</p>
          )}
          {(group.phase !== 'complete' || active) && (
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
                          await finishGroup(packId);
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
          {group.phase === 'check' && (
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => work(() => finishGroup(packId, true))}
            >
              Skip recall check
            </Button>
          )}
        </>
      )}
      <Dialog open={!!review} onOpenChange={() => setReviewId(undefined)} title="Review vocabulary">
        {review && (
          <div className="stack">
            <VocabularyFeedback
              word={review}
              wordAudio={
                <PronunciationButton
                  text={vocabularySpeech(review)}
                  source={{ text: review.japanese, reading: review.reading }}
                />
              }
              example={examples.find((e) => e.vocabularyIds.includes(review.id))}
              sentenceAudio={
                examples.find((e) => e.vocabularyIds.includes(review.id)) && (
                  <PronunciationButton
                    text={examples.find((e) => e.vocabularyIds.includes(review.id))!.japanese}
                    label="Pronounce sentence"
                  />
                )
              }
            />
          </div>
        )}
      </Dialog>
    </div>
  );
}
