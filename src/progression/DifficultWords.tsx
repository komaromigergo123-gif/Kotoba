import { useState, type ReactNode } from 'react';
import { Check } from 'lucide-react';
import { DifficultyButton } from '../components/DifficultyButton';
import {
  DIFFICULTY_RECOVERY,
  manualDifficulty,
  manualRecoveryStreak,
  type wordMetrics,
} from '../analytics/metrics';
import { useApp } from '../app/context';
import { ActionDialog, Button } from '../components/ui';
import { registry } from '../practice/exercises';
import { retiredObstacle } from '../practice/policy';
import { useConfirm } from '../components/ConfirmDialog';
import { db } from '../db/database';
import {
  now,
  skillLabels,
  type Config,
  type Example,
  type Pack,
  type Skill,
  type Word,
} from '../domain/models';
import { selectPool, sessionCandidates } from '../practice/engine';
import { globalDifficultConfig } from '../practice/quickPractice';
import type { Attempt } from '../domain/models';
import { dismissalKey } from './dismissals';
import type { RecoveryChange } from './sessionRecovery';
import { PronunciationButton } from '../pronunciation/Pronunciation';
import { vocabularySpeech } from '../pronunciation/policy';

type Metrics = ReturnType<typeof wordMetrics>;

export interface DifficultyReason {
  label: string;
  streak?: number;
  /** Why nothing can clear it now. */
  note?: string;
  manual?: boolean;
  /** Set when no exercise can clear the skill any more, so it may be dismissed (D49). */
  dismissible?: Skill;
}

/** Why a word is difficult and how far each reason is from clearing (v0.15.3). */
export function difficultyReasons(word: Word, metrics?: Metrics, examples: Example[] = []) {
  const reasons = (Object.entries(metrics?.recoveryStreaks ?? {}) as [Skill, number][]).map(
    ([skill, streak]): DifficultyReason => {
      const label = skillLabels[skill];
      const obstacle = retiredObstacle(word, skill, examples, metrics);
      if (obstacle) return { label, note: obstacle, dismissible: skill };
      return skill === 'contextual' && !registry['sentence-completion'].eligible(word, [], examples)
        ? { label, note: 'Needs a sentence with a blank' }
        : { label, streak };
    },
  );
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

/** The number of difficult words, on every action and heading that offers them. */
export function DifficultCount({ count }: { count: number }) {
  return (
    <span className="difficult-count" data-empty={!count || undefined}>
      {count}
    </span>
  );
}

export function RecoveryMeter({
  streak,
  tone,
}: {
  streak: number;
  /** What a session did to it: more green segments, or a broken streak outlined in red. */
  tone?: 'progress' | 'reset';
}) {
  return (
    <span
      className="recovery-meter"
      data-tone={tone}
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
  const { examples, run, notify } = useApp();
  const [confirm, confirmation] = useConfirm();
  // The one reason goes; the answers behind it, other reasons and marks stay (D49).
  const dismiss = (skill: Skill, label: string) =>
    void confirm({
      title: `Dismiss “${label}” for ${word.japanese}?`,
      message:
        'No exercise can clear this reason now. Dismissing it is not counted as learned. Your answers, other difficult skills and marks stay.',
      confirmLabel: 'Dismiss',
      action: () =>
        run(async () => {
          await db.metadata.put({ key: dismissalKey(word.id, skill), value: now() });
          notify('Difficulty reason dismissed.');
        }),
    });
  return (
    <>
      <ul className="difficult-reasons">
        {difficultyReasons(word, metrics, examples).map(
          ({ label, streak, note, manual, dismissible }) => (
            <li key={label} data-kind={manual ? 'manual' : 'automatic'}>
              <span className="difficulty-kind">{label}</span>
              {streak === undefined ? (
                <span className="muted">{note}</span>
              ) : (
                <RecoveryMeter streak={streak} />
              )}
              {dismissible && (
                <Button
                  variant="ghost"
                  className="difficulty-dismiss"
                  aria-label={`Dismiss ${label} for ${word.japanese}`}
                  onClick={() => dismiss(dismissible, label)}
                >
                  Dismiss
                </Button>
              )}
            </li>
          ),
        )}
      </ul>
      {confirmation}
    </>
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
          {heading} <DifficultCount count={words.length} />
        </h2>
        {action}
      </div>
      {words.length ? (
        <>
          <p className="muted">
            Each skill clears after 3 correct answers in a row. A word leaves this list when all of
            its skills have.
          </p>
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
  const recovered = changes.flatMap(({ steps }) => steps.filter((s) => s.status === 'recovered'));
  // A cleared mark is the learner's own flag, not a skill (v0.17.3).
  const marks = recovered.filter(({ reason }) => reason === 'manual').length;
  const skills = recovered.length - marks;
  const words = changes.filter(({ cleared }) => cleared).length;
  const kept = changes.some(
    ({ cleared, steps }) =>
      !cleared && steps.some((step) => step.status === 'recovered' && step.reason !== 'manual'),
  );
  return (
    <section className="stack recovery-changes" aria-labelledby="recovery-changes-title">
      <h2 id="recovery-changes-title">Difficulty changes</h2>
      {recovered.length > 0 && (
        <p className="recovery-summary">
          <strong>
            {[
              skills && `${skills} ${skills === 1 ? 'skill' : 'skills'} recovered`,
              marks && `${marks} difficult ${marks === 1 ? 'mark' : 'marks'} cleared`,
            ]
              .filter(Boolean)
              .join(' · ')}
          </strong>{' '}
          · {words} {words === 1 ? 'word' : 'words'} no longer difficult
        </p>
      )}
      {kept && (
        <p className="muted recovery-explanation">
          A word can be difficult in several skills. It stays in Difficult words until all of them
          have recovered.
        </p>
      )}
      <ul className="difficult-list">
        {changes.map(({ word, steps, cleared, remaining }) => (
          <li key={word.id}>
            <div>
              <strong lang="ja">{word.japanese}</strong>
              <span>{word.meanings.join(' / ')}</span>
              <span className="recovery-outcome" data-cleared={cleared || undefined}>
                {cleared ? 'No longer difficult' : `Still difficult: ${remaining.join(', ')}`}
              </span>
            </div>
            <ul className="difficult-reasons">
              {steps.map(({ reason, label, after, status }) => (
                <li key={reason} data-kind={reason === 'manual' ? 'manual' : 'automatic'}>
                  <span className="difficulty-kind">{label}</span>
                  <span className="difficult-streak">
                    {status === 'recovered' && (
                      <b className="result-correct">
                        <Check size={15} aria-hidden="true" />{' '}
                        {reason === 'manual' ? 'Mark cleared' : 'Skill recovered'}
                      </b>
                    )}
                    {status === 'reset' && <b className="result-incorrect">Streak reset</b>}
                    <RecoveryMeter
                      streak={status === 'recovered' ? DIFFICULTY_RECOVERY : after}
                      tone={status === 'reset' ? 'reset' : 'progress'}
                    />
                  </span>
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
