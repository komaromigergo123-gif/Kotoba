import { ShortcutKey } from './ShortcutKey';
import { Button } from '../components/ui';
import { FooterSlot } from './ExerciseFooter';
import type { Example, RecallDirection, Word } from '../domain/models';
import type { ReactNode } from 'react';
import { VocabularyFeedback } from './VocabularyFeedback';
import { vocabularySpeech } from '../pronunciation/policy';
import {
  familiarities,
  familiarityLabels,
  mentalRatings,
  mentalRatingLabels,
} from '../domain/labels';

const ratingActions = ['unknown', 'partial', 'known'] as const;
/**
 * Two choices with their keys 1 and 3: introductions (v0.16.5, D39) and Flashcards (v0.16.6,
 * issue #18 §6) offer no partial rating. Partially knew saved earlier stays readable history.
 */
const twoChoices = [0, 2] as const;

/** Shared answer reveal for mental recall and post-answer guided discovery. */
export function RecallCard({
  word,
  example,
  exampleCaption,
  revealed,
  onReveal,
  onRate,
  busy = false,
  discovery = false,
  finalIntroduction = false,
  expected,
  equivalents,
  otherMeanings,
  direction,
  audio,
  readOnly = false,
  rated,
}: {
  word: Word;
  example?: Example;
  exampleCaption?: string;
  revealed: boolean;
  onReveal: () => void;
  onRate: (rating: 0 | 1 | 2) => void;
  busy?: boolean;
  discovery?: boolean;
  finalIntroduction?: boolean;
  expected?: string[];
  equivalents?: string[];
  otherMeanings?: string[];
  direction?: RecallDirection;
  audio?: (text: string, kind: 'word' | 'sentence') => ReactNode;
  /** An editor preview: no difficulty control. */
  readOnly?: boolean;
  /** A preview's chosen rating; practice moves on instead. */
  rated?: 0 | 1 | 2;
}) {
  return (
    <div className="recall-answer stack">
      {!discovery && (
        <p className="muted">
          {direction === 'production'
            ? 'Recall the Japanese word.'
            : direction === 'reading'
              ? 'Recall the reading.'
              : direction === 'meaning'
                ? 'Recall the meaning.'
                : 'Recall the meaning and reading.'}
        </p>
      )}
      {/* On phones the reveal and the ratings sit in the action footer (v0.14.11). */}
      {!revealed ? (
        <FooterSlot>
          <Button type="button" data-practice-primary disabled={busy} onClick={onReveal}>
            {discovery ? 'Continue' : 'Check answer'} <ShortcutKey action="next" active={!busy} />
          </Button>
        </FooterSlot>
      ) : (
        <>
          <VocabularyFeedback
            word={word}
            showWritten={!discovery}
            wordAudio={!discovery && audio?.(vocabularySpeech(word), 'word')}
            example={example}
            exampleCaption={exampleCaption}
            otherMeanings={otherMeanings}
            expected={
              direction === 'production'
                ? expected?.filter((answer) => !equivalents?.includes(answer))
                : undefined
            }
            sentenceAudio={example && audio?.(example.japanese, 'sentence')}
            readOnly={readOnly}
          />
          {!!equivalents?.length && <p>Also accepted: {equivalents.join(' / ')}</p>}
          <FooterSlot>
            <>
              <div className="inline recall-ratings">
                {twoChoices.map((i) => (
                  <Button
                    key={i}
                    type="button"
                    variant="secondary"
                    disabled={busy}
                    aria-pressed={rated === undefined ? undefined : rated === i}
                    onClick={() => onRate(i)}
                  >
                    {discovery
                      ? familiarityLabels[familiarities[i]]
                      : mentalRatingLabels[mentalRatings[i]]}
                    <ShortcutKey action={ratingActions[i]} active={!busy} />
                  </Button>
                ))}
              </div>
              {discovery && finalIntroduction && (
                <p className="muted final-introduction-note">Practice begins after this word.</p>
              )}
            </>
          </FooterSlot>
        </>
      )}
    </div>
  );
}
