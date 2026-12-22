import { useState, type ReactNode } from 'react';
import { DifficultyButton } from '../components/DifficultyButton';
import {
  DIFFICULTY_RECOVERY,
  manualDifficulty,
  manualRecoveryStreak,
  type wordMetrics,
} from '../analytics/metrics';
import { ActionDialog } from '../components/ui';
import { skillLabels, type Config, type Pack, type Skill, type Word } from '../domain/models';
import { selectPool, sessionCandidates } from '../practice/engine';
import { globalDifficultConfig } from '../practice/quickPractice';
import type { Attempt } from '../domain/models';
import type { RecoveryChange } from './sessionRecovery';
import { PronunciationButton } from '../pronunciation/Pronunciation';
import { vocabularySpeech } from '../pronunciation/policy';

type Metrics = ReturnType<typeof wordMetrics>;

/** Why a word is difficult and how far each reason is from clearing (v0.15.3, read-only). */
export function difficultyReasons(word: Word, metrics?: Metrics) {
  const reasons: { label: string; streak?: number; note?: string; manual?: boolean }[] =
    Object.entries(metrics?.recoveryStreaks ?? {}).map(([skill, streak]) => ({
      label: skillLabels[skill as Skill],
      streak,
    }));
  if (manualDifficulty(word, metrics)) {
    const streak = manualRecoveryStreak(word, metrics);
    reasons.push(
      streak === undefined
        ? { label: 'Marked difficult', note: 'Stays until you remove the mark', manual: true }
        : { label: 'Marked difficult', streak, manual: true },
    );
  }
  return reasons;
}

export function RecoveryMeter({ streak }: { streak: number }) {
  return (
    <span
      className="recovery-meter"
      role="img"
      aria-label={`${streak} of ${DIFFICULTY_RECOVERY} correct in a row`}
    >
      {Array.from({ length: DIFFICULTY_RECOVERY }, (_, index) => (
        <span key={index} data-filled={index < streak || undefined} />
      ))}
    </span>
  );
}

export function DifficultyReasons({ word, metrics }: { word: Word; metrics?: Metrics }) {
  return (
    <ul className="difficult-reasons">
      {difficultyReasons(word, metrics).map(({ label, streak, note, manual }) => (
        <li key={label} data-kind={manual ? 'manual' : 'automatic'}>
          <span className="difficulty-kind">{label}</span>
          {streak === undefined ? (
            <span className="muted">{note}</span>
          ) : (
            <span className="difficult-streak">
              <RecoveryMeter streak={streak} />
              <b>
                {streak}/{DIFFICULTY_RECOVERY}
              </b>
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

export function DifficultWordsList({
  words,
  metrics,
  membership,
  manage = false,
}: {
  words: Word[];
  metrics: Map<string, Metrics>;
  /** Pack names per word, shown in a combined list of several packs. */
  membership?: (word: Word) => string | undefined;
  /** Offers the manual difficulty mark beside each word (Statistics). */
  manage?: boolean;
}) {
  return (
    <ul className="difficult-list">
      {words.map((word) => (
        <li key={word.id}>
          <div>
            <div className="inline">
              <strong lang="ja">{word.japanese}</strong>
              <PronunciationButton
                text={vocabularySpeech(word)}
                source={{ text: word.japanese, reading: word.reading }}
              />
              {manage && <DifficultyButton wordId={word.id} />}
            </div>
            <span>{word.meanings.join(' / ')}</span>
            {membership?.(word) && <small className="muted">{membership(word)}</small>}
          </div>
          <DifficultyReasons word={word} metrics={metrics.get(word.id)} />
        </li>
      ))}
    </ul>
  );
}

const PREVIEW = 3;

/**
 * A compact preview of the difficult words in one scope with View all. Each weak skill clears
 * after three independent correct answers in a row; a failure or reveal starts it again.
 */
export function DifficultWords({
  words,
  metrics,
  heading = 'Difficult words',
  action,
}: {
  words: Word[];
  metrics: Map<string, Metrics>;
  heading?: string;
  action?: ReactNode;
}) {
  return (
    <section className="stack difficult-words" aria-label={heading}>
      <div className="difficult-words-heading">
        <h2>
          {heading} <span className="muted">({words.length})</span>
        </h2>
        {action}
      </div>
      {words.length ? (
        <>
          <p className="muted">Each weak skill clears after 3 correct answers in a row.</p>
          <DifficultWordsList words={words.slice(0, PREVIEW)} metrics={metrics} />
          {words.length > PREVIEW && (
            <ActionDialog title={heading} label={`View all ${words.length}`}>
              {() => <DifficultWordsList words={words} metrics={metrics} />}
            </ActionDialog>
          )}
        </>
      ) : (
        <p className="muted">No difficult words</p>
      )}
    </section>
  );
}

/** The words a pack's difficult-word practice would use now: the same scope and selection. */
export function packDifficultPool(
  words: Word[],
  config: Config,
  introduced: Set<string> | undefined,
  metrics: Map<string, Metrics>,
) {
  return selectPool(sessionCandidates(words, config, introduced).candidates, [], config, metrics);
}

/**
 * The library-wide difficult-word pool (Home and the Practice hub, v0.16.0): exactly what
 * Difficult words practice over All vocabulary draws on, so the count matches the session.
 */
export function libraryDifficultPool(
  words: Word[],
  attempts: Attempt[],
  config: Config,
  metrics: Map<string, Metrics>,
) {
  return selectPool(words, attempts, globalDifficultConfig(config), metrics);
}

/**
 * The difficulty recovery one session caused (v0.16.0): per-skill streaks, recovered skills and
 * resets, and whether each word is no longer difficult or still has other reasons. Shown on
 * results only when the session changed something; the full list opens on demand.
 */
export function RecoveryChanges({ changes }: { changes: RecoveryChange[] }) {
  if (!changes.length) return null;
  return (
    <section className="stack recovery-changes" aria-labelledby="recovery-changes-title">
      <h2 id="recovery-changes-title">Difficulty changes</h2>
      <ul className="difficult-list">
        {changes.map(({ word, steps, cleared }) => (
          <li key={word.id}>
            <div>
              <strong lang="ja">{word.japanese}</strong>
              <span>{word.meanings.join(' / ')}</span>
              <span className="recovery-outcome" data-cleared={cleared || undefined}>
                {cleared ? 'No longer difficult' : 'Still difficult'}
              </span>
            </div>
            <ul className="difficult-reasons">
              {steps.map(({ reason, label, before, after, status }) => (
                <li key={reason} data-kind={reason === 'manual' ? 'manual' : 'automatic'}>
                  <span className="difficulty-kind">{label}</span>
                  {status === 'recovered' ? (
                    <span className="difficult-streak">
                      <RecoveryMeter streak={DIFFICULTY_RECOVERY} />
                      <b className="result-correct">Recovered</b>
                    </span>
                  ) : (
                    <span className="difficult-streak">
                      <RecoveryMeter streak={after} />
                      <b className={status === 'reset' ? 'result-incorrect' : undefined}>
                        {status === 'reset'
                          ? `Reset ${before} → ${after}`
                          : `${after}/${DIFFICULTY_RECOVERY}`}
                      </b>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Difficult words across several packs (v0.16.0): grouped by pack, where a word shared by packs
 * appears in each of them, or one combined list in which every word appears once with its packs.
 * The heading count always counts each word once.
 */
export function DifficultWordsBrowser({
  words,
  metrics,
  packs,
  manage = false,
}: {
  words: Word[];
  metrics: Map<string, Metrics>;
  packs: Pack[];
  manage?: boolean;
}) {
  const [view, setView] = useState<'packs' | 'combined'>('packs');
  const names = new Map(packs.map((pack) => [pack.id, pack.name]));
  const packsOf = (word: Word) => word.packIds.filter((id) => names.has(id));
  const groups = [
    ...packs.map((pack) => ({
      id: pack.id,
      name: pack.name,
      words: words.filter((word) => word.packIds.includes(pack.id)),
    })),
    { id: '', name: 'Not in a pack', words: words.filter((word) => !packsOf(word).length) },
  ].filter((group) => group.words.length);
  const shared = words.filter((word) => packsOf(word).length > 1).length;
  if (groups.length < 2)
    return <DifficultWordsList words={words} metrics={metrics} manage={manage} />;
  return (
    <div className="stack difficult-browser">
      <div className="segmented" role="radiogroup" aria-label="Arrange difficult words">
        {(
          [
            ['packs', 'By pack'],
            ['combined', 'Combined'],
          ] as const
        ).map(([id, label]) => (
          <label key={id} className="check-line">
            <input
              type="radio"
              name="difficult-view"
              checked={view === id}
              onChange={() => setView(id)}
            />
            {label}
          </label>
        ))}
      </div>
      {shared > 0 && (
        <p className="muted">
          {shared === 1 ? '1 word belongs' : `${shared} words belong`} to several packs
          {view === 'packs' ? ' and appear under each of them' : ''}. The total counts each word
          once.
        </p>
      )}
      {view === 'combined' ? (
        <DifficultWordsList
          words={words}
          metrics={metrics}
          manage={manage}
          membership={(word) =>
            packsOf(word)
              .map((id) => names.get(id))
              .join(', ') || 'Not in a pack'
          }
        />
      ) : (
        groups.map((group) => (
          <section key={group.id} className="stack" aria-label={group.name}>
            <h3>
              {group.name} <span className="muted">({group.words.length})</span>
            </h3>
            <DifficultWordsList words={group.words} metrics={metrics} manage={manage} />
          </section>
        ))
      )}
    </div>
  );
}
