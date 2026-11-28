import { Button } from '../components/ui';
import type { Example, RecallDirection, Word } from '../domain/models';
import type { ReactNode } from 'react';
import { vocabularySpeech } from '../pronunciation/policy';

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
  direction?: RecallDirection;
  audio?: (text: string, kind: 'word' | 'sentence') => ReactNode;
}) {
  return (
    <div className="recall-answer stack">
      {!revealed ? (
        <Button disabled={busy} onClick={onReveal}>
          {discovery ? 'Reveal word' : 'Reveal for self-assessment'} <kbd>Enter / Space</kbd>
        </Button>
      ) : (
        <>
          {!discovery && direction === 'production' && (
            <h2 className="learning-word" lang="ja">
              {word.japanese}
              {audio?.(vocabularySpeech(word), 'word')}
            </h2>
          )}
          <p className="learning-reading" lang="ja">
            {word.reading}
          </p>
          {!!word.readings.length && <p lang="ja">{word.readings.join(' / ')}</p>}
          <p className="learning-meaning">
            {direction === 'meaning' && expected ? expected.join(' / ') : word.meanings.join(' / ')}
          </p>
          {!!equivalents?.length && <p>Also accepted: {equivalents.join(' / ')}</p>}
          {example && (
            <blockquote>
              <p className="learning-sentence" lang="ja">
                {example.japanese}
                {audio?.(example.japanese, 'sentence')}
              </p>
              <p className="sentence-translation">{example.translation}</p>
            </blockquote>
          )}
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
                <kbd>{i + 1}</kbd>
                {label}
              </Button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
