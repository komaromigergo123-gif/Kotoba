import { Button } from '../components/ui';
import type { Example, RecallDirection, Word } from '../domain/models';
import type { ReactNode } from 'react';
import { VocabularyFeedback } from './VocabularyFeedback';
import { useShortcutLabel } from './shortcuts';

/** Shared answer reveal for mental recall and post-answer guided discovery. */
export function RecallCard({
  word,
  example,
  revealed,
  onReveal,
  onRate,
  busy = false,
  discovery = false,
  expected,
  equivalents,
  otherMeanings,
  direction = 'meaning',
  audio,
}: {
  word: Word;
  example?: Example;
  revealed: boolean;
  onReveal: () => void;
  onRate: (rating: 0 | 1 | 2) => void;
  busy?: boolean;
  discovery?: boolean;
  expected?: string[];
  equivalents?: string[];
  otherMeanings?: string[];
  direction?: RecallDirection;
  audio?: (text: string, kind: 'word' | 'sentence') => ReactNode;
}) {
  const key = useShortcutLabel();
  return (
    <div className="recall-answer stack">
      {!revealed ? (
        <Button disabled={busy} onClick={onReveal}>
          {discovery ? 'Reveal word' : 'Reveal answer'} <kbd>{key('reveal')}</kbd>
        </Button>
      ) : (
        <>
          <VocabularyFeedback
            word={word}
            wordAudio={
              direction === 'production' || direction === 'reading'
                ? audio?.(word.reading || word.japanese, 'word')
                : undefined
            }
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
          <div className="inline">
            {(discovery
              ? ['New to me', 'Partially knew', 'Already knew']
              : ['Did not know', 'Partially knew', 'Knew it']
            ).map((label, i) => (
              <Button
                key={label}
                variant="secondary"
                disabled={busy}
                onClick={() => onRate(i as 0 | 1 | 2)}
              >
                <kbd>{key(['unknown', 'partial', 'known'][i])}</kbd>
                {label}
              </Button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
