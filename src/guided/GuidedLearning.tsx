import { VocabularyFeedback } from '../practice/VocabularyFeedback';
import { useImmersiveLearning } from '../practice/useImmersiveLearning';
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
import { Button, Dialog, Empty, Field } from '../components/ui';
import { db } from '../db/database';
import { eligibleIndependent, type Attempt } from '../domain/models';
import { difficulty } from '../analytics/metrics';
import { ActiveSession } from '../practice/ActiveSession';
import { RecallCard } from '../practice/RecallCard';
import { guidedPreferencesSchema, type GuidedPreferences } from './models';
import { completedIds, groupEvidence, introducedIds, orderedMembers } from './policy';
import {
  finishGroup,
  learningProgress,
  practiceDifficult,
  rateIntroduction,
  revealIntroduction,
  saveGuidedPreferences,
  startLearning,
  syncLearning,
} from './service';

export function LearningPreferences({
  packId,
  preferences,
}: {
  packId: string;
  preferences?: GuidedPreferences;
}) {
  const { run } = useApp();
  const value = preferences ?? guidedPreferencesSchema.parse({});
  const save = (change: Partial<GuidedPreferences>) =>
    void run(() => saveGuidedPreferences(packId, change));
  return (
    <details className="advanced-options">
      <summary>Learning settings</summary>
      <div className="stack">
        <Field label="Words in future groups">
          <select
            value={value.groupSize}
            onChange={(e) => save({ groupSize: Number(e.target.value) as 5 | 10 | 15 })}
          >
            {[5, 10, 15].map((n) => (
              <option key={n} value={n}>
                {n} words
              </option>
            ))}
          </select>
        </Field>
        <Field label="Guided learning objective">
          <select
            value={value.objective}
            onChange={(e) => save({ objective: e.target.value as GuidedPreferences['objective'] })}
          >
            <option value="balanced">Balanced</option>
            <option value="comprehension">Comprehension</option>
            <option value="production">Production</option>
          </select>
        </Field>
        <Field label="Guided recall interaction">
          <select
            value={value.retrieval}
            onChange={(e) => save({ retrieval: e.target.value as GuidedPreferences['retrieval'] })}
          >
            <option value="mixed">Mixed</option>
            <option value="mental">Mental / spoken</option>
            <option value="typed">Typed</option>
          </select>
        </Field>
        <label className="check-line">
          <input
            type="checkbox"
            checked={value.includePrevious}
            onChange={(e) => save({ includePrevious: e.target.checked })}
          />
          Include a little earlier vocabulary
        </label>
        <p className="muted">
          Group size changes apply to future groups. Active questions keep their saved settings.
          Counts and selection weights are engineering defaults, not a validated memory model.
        </p>
      </div>
    </details>
  );
}

export function GuidedLearningPage() {
  const { packId = '' } = useParams();
  const { packs, words, examples, sessions, attempts, ready, run } = useApp();
  const navigate = useNavigate();
  const learning = useLiveQuery(() => db.packLearning.get(packId), [packId]);
  const pack = packs.find((p) => p.id === packId);
  const group = learning?.groups.at(-1);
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
  const review = members.find((w) => w.id === reviewId);
  const revealed = !!discovery && group?.revealedWordId === discovery.id;
  const discoveryExample = examples.find((e) => e.vocabularyIds.includes(discovery?.id ?? ''));
  const discoveryAudio = useIntroductionAudio(
    group?.phase === 'discover' && !active && !review ? discovery : undefined,
    revealed,
    discoveryExample,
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
  const discovering = group?.phase === 'discover' && !!discovery && !review && !busy && !active;
  useShortcuts({
    reveal: discovering && !revealed ? reveal : undefined,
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
  const progress = learningProgress(learning, members, attempts);
  const completed = completedIds(learning, attempts);
  const remaining = members.filter((w) => !completed.has(w.id)).length;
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
      w.manuallyDifficult ||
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
        <Button variant="ghost" onClick={() => navigate('/packs')}>
          Back to packs
        </Button>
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
            onClick={() => work(() => startLearning(packId))}
          >
            Start learning
          </Button>
        </section>
      ) : (
        <>
          {group.phase !== 'discover' && (
            <div className="inline">
              <h2>
                Group {learning!.groups.length} ·{' '}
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
          {group.phase !== 'complete' && (
            <details className="group-options">
              <summary>Group actions</summary>
              <div className="inline">
                <Button variant="ghost" disabled={busy} onClick={() => navigate('/packs')}>
                  Save & finish for now
                </Button>
                <Button
                  variant="ghost"
                  disabled={busy}
                  onClick={() => work(() => finishGroup(packId))}
                >
                  Finish group early
                </Button>
              </div>
            </details>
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
          {!active && <UndoButton scope={`guided:${packId}`} disabled={busy} />}
          {active ? (
            <ActiveSession key={active.id} session={active} onPause={() => navigate('/packs')} />
          ) : group.phase === 'discover' && discovery ? (
            <section className="question-area">
              <p className="eyebrow">
                Group {learning!.groups.length} · Discover ·{' '}
                {Object.keys(group.introduced).length + 1} / {current.length}
              </p>
              <h2 className="question-prompt" lang="ja">
                {discovery.japanese}
                {discoveryAudio(vocabularySpeech(discovery), 'word')}
              </h2>
              {revealed && (
                <PracticeEditor wordId={discovery.id} exampleId={discoveryExample?.id} />
              )}
              <RecallCard
                discovery
                word={discovery}
                example={discoveryExample}
                audio={discoveryAudio}
                revealed={revealed}
                busy={busy}
                onReveal={reveal}
                onRate={rate}
              />
            </section>
          ) : group.phase === 'complete' ? (
            <section className="panel stack" aria-label="Group results">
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
                <strong>Self-assessed recall:</strong>{' '}
                {self.filter((a) => a.assessment === 'knew').length} full ·{' '}
                {self.filter((a) => a.assessment === 'partial').length} partial ·{' '}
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
                {remaining > 0 && (
                  <Button disabled={busy} onClick={() => work(() => startLearning(packId, true))}>
                    Learn next group
                  </Button>
                )}
                <Button
                  variant="secondary"
                  disabled={busy || !attention.length}
                  onClick={() =>
                    work(() =>
                      practiceDifficult(
                        packId,
                        attention.map((w) => w.id),
                        [...latest.values()],
                      ),
                    )
                  }
                >
                  Practice difficult words again
                </Button>
                <Button variant="ghost" onClick={() => navigate('/packs')}>
                  Finish for now
                </Button>
              </div>
              {!remaining && (
                <p>
                  All active vocabulary has completed the introductory workflow. Ordinary pack
                  practice remains available from Packs.
                </p>
              )}
            </section>
          ) : (
            <p role="status">Preparing your next questions…</p>
          )}
          {!active && group.phase !== 'check' && (
            <details>
              <summary>Review words in this group</summary>
              <p className="muted">
                Optional answer review; it does not create retrieval evidence.
              </p>
              <div className="inline">
                {current
                  .filter((w) => introducedIds(learning).has(w.id))
                  .map((w) => (
                    <Button variant="ghost" key={w.id} onClick={() => setReviewId(w.id)}>
                      {w.japanese}
                    </Button>
                  ))}
              </div>
            </details>
          )}
        </>
      )}
      <LearningPreferences packId={packId} preferences={learning?.preferences} />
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
