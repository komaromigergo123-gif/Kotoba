import { ShortcutKey } from './ShortcutKey';
import { Button } from '../components/ui';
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

/** Shared answer reveal for mental recall and post-answer guided discovery. */
export function RecallCard({
  word,
  example,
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
}: {
  word: Word;
  example?: Example;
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
      {!revealed ? (
        <Button data-practice-primary disabled={busy} onClick={onReveal}>
          {discovery ? 'Continue' : 'Check answer'} <ShortcutKey action="next" active={!busy} />
        </Button>
      ) : (
        <>
          <VocabularyFeedback
            word={word}
            showWritten={!discovery}
            wordAudio={!discovery && audio?.(vocabularySpeech(word), 'word')}
            example={example}
            otherMeanings={otherMeanings}
            expected={
              direction === 'production'
                ? expected?.filter((answer) => !equivalents?.includes(answer))
                : undefined
            }
            sentenceAudio={example && audio?.(example.japanese, 'sentence')}
          />
          {!!equivalents?.length && <p>Also accepted: {equivalents.join(' / ')}</p>}
          <div className="inline recall-ratings">
            {(discovery
              ? familiarities.map((value) => familiarityLabels[value])
              : mentalRatings.map((value) => mentalRatingLabels[value])
            ).map((label, i) => {
              const startsPractice = finalIntroduction && i === 0;
              return (
                <Button
                  key={label}
                  variant={startsPractice ? 'default' : 'secondary'}
                  data-practice-primary={startsPractice || undefined}
                  aria-label={startsPractice ? 'Start practice' : undefined}
                  aria-description={startsPractice ? label : undefined}
                  disabled={busy}
                  onClick={() => onRate(i as 0 | 1 | 2)}
                >
                  {startsPractice ? (
                    <span className="start-practice-label">
                      Start practice <small>{label}</small>
                    </span>
                  ) : (
                    label
                  )}
                  <ShortcutKey action={['unknown', 'partial', 'known'][i]} active={!busy} />
                  {startsPractice && <ShortcutKey action="next" active={!busy} />}
                </Button>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
