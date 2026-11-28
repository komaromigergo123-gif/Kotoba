import { Button } from '../components/ui';
import type { Example, RecallDirection, Word } from '../domain/models';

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
}) {
  return (
    <div className="panel stack">
      <p>
        {discovery
          ? 'Recall the meaning if you can, then reveal the answer.'
          : `Recall ${direction === 'production' ? 'the Japanese word' : direction === 'reading' ? 'the reading' : 'the meaning'} mentally or aloud before revealing. Your response is self-assessed.`}
      </p>
      {!revealed ? (
        <Button disabled={busy} onClick={onReveal}>
          {discovery ? 'Reveal word' : 'Reveal for self-assessment'} <kbd>Enter / Space</kbd>
        </Button>
      ) : (
        <>
          {expected && <h2>{expected.join(' / ')}</h2>}
          <p lang="ja">
            {word.japanese} · {word.reading}
            {word.readings.length ? ` / ${word.readings.join(' / ')}` : ''}
          </p>
          <p>{word.meanings.join(' / ')}</p>
          {!!equivalents?.length && (
            <p>
              Other entries with this meaning are also reasonable: {equivalents.join(' / ')}. Rate
              your own retrieval honestly.
            </p>
          )}
          {example && (
            <blockquote>
              <p lang="ja">{example.japanese}</p>
              <p>{example.translation}</p>
            </blockquote>
          )}
          {word.notes && <p className="muted">{word.notes}</p>}
          {discovery && (
            <p className="muted">
              Familiarity after seeing the answer is self-report, not a checked recall result.
            </p>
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
