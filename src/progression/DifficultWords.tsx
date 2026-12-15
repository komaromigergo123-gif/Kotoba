import type { ReactNode } from 'react';
import {
  DIFFICULTY_RECOVERY,
  manualDifficulty,
  manualRecoveryStreak,
  type wordMetrics,
} from '../analytics/metrics';
import { ActionDialog } from '../components/ui';
import { skillLabels, type Config, type Skill, type Word } from '../domain/models';
import { selectPool, sessionCandidates } from '../practice/engine';
import { PronunciationButton } from '../pronunciation/Pronunciation';
import { vocabularySpeech } from '../pronunciation/policy';

type Metrics = ReturnType<typeof wordMetrics>;

/** Why a word is difficult and how far each reason is from clearing (v0.15.3, read-only). */
export function difficultyReasons(word: Word, metrics?: Metrics) {
  const reasons: { label: string; streak?: number; note?: string }[] = Object.entries(
    metrics?.recoveryStreaks ?? {},
  ).map(([skill, streak]) => ({ label: skillLabels[skill as Skill], streak }));
  if (manualDifficulty(word, metrics)) {
    const streak = manualRecoveryStreak(word, metrics);
    reasons.push(
      streak === undefined
        ? { label: 'Marked difficult', note: 'Stays until you remove the mark' }
        : { label: 'Marked difficult', streak },
    );
  }
  return reasons;
}

function RecoveryMeter({ streak }: { streak: number }) {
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

export function DifficultWordsList({
  words,
  metrics,
}: {
  words: Word[];
  metrics: Map<string, Metrics>;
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
            </div>
            <span>{word.meanings.join(' / ')}</span>
          </div>
          <ul className="difficult-reasons">
            {difficultyReasons(word, metrics.get(word.id)).map(({ label, streak, note }) => (
              <li key={label}>
                <span>{label}</span>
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
