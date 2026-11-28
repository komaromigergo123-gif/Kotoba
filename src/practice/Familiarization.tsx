import { useEffect, useRef, useState } from 'react';
import { Button, Dialog } from '../components/ui';
import { setFamiliarity } from '../db/database';
import type { Word } from '../domain/models';
import { useApp } from '../app/context';

export function Familiarization({ words, onClose }: { words: Word[]; onClose: () => void }) {
  const { run } = useApp();
  const [index, setIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const lock = useRef(false);
  const word = words[index];
  async function mark(familiarity: Word['familiarity']) {
    if (!word || !revealed || lock.current) return;
    lock.current = true;
    try {
      const saved = await run(async () => {
        await setFamiliarity([word.id], familiarity);
        return true;
      });
      if (saved) {
        setIndex((i) => i + 1);
        setRevealed(false);
      }
    } finally {
      lock.current = false;
    }
  }
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (
        event.repeat ||
        event.isComposing ||
        event.ctrlKey ||
        event.altKey ||
        event.metaKey ||
        (event.target as HTMLElement).closest('input, textarea, select')
      )
        return;
      if (
        (event.key === 'Enter' || event.code === 'Space') &&
        (event.target as HTMLElement).closest('button')
      )
        return;
      if ((event.key === 'Enter' || event.code === 'Space') && !revealed) {
        event.preventDefault();
        setRevealed(true);
      }
      if (revealed && /^[1-3]$/.test(event.key)) {
        event.preventDefault();
        void mark((['unfamiliar', 'partial', 'familiar'] as const)[Number(event.key) - 1]);
      }
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [index, revealed]);
  return (
    <Dialog open onOpenChange={onClose} title="Quick familiarization">
      <p>
        Optional library placement · {Math.min(index + 1, words.length)} / {words.length} selected
        words
      </p>
      <p className="muted">
        These markings are self-reported familiarity after seeing the answer, never checked
        retrieval or mastery. For recall evidence, use Mental recall in Practice.
      </p>
      {word ? (
        <div className="stack">
          <h2 className="question-prompt" lang="ja">
            {word.japanese}
          </h2>
          {revealed ? (
            <>
              <p lang="ja">
                {word.reading} {word.readings.join(' / ')}
              </p>
              <p>{word.meanings.join(' / ')}</p>
              <div className="inline">
                {(['unfamiliar', 'partial', 'familiar'] as const).map((value, i) => (
                  <Button key={value} onClick={() => mark(value)}>
                    <kbd>{i + 1}</kbd>
                    {['Unfamiliar', 'Partially familiar', 'Already familiar'][i]}
                  </Button>
                ))}
              </div>
              <Button variant="ghost" onClick={() => mark(undefined)}>
                Clear familiarity & continue
              </Button>
            </>
          ) : (
            <Button onClick={() => setRevealed(true)}>
              Show reading & meaning <kbd>Enter / Space</kbd>
            </Button>
          )}
          <Button
            variant="ghost"
            onClick={() => {
              setIndex(index + 1);
              setRevealed(false);
            }}
          >
            Skip without changing
          </Button>
        </div>
      ) : (
        <p role="status">Familiarization complete. Your checked history is unchanged.</p>
      )}
      <Button variant="secondary" onClick={onClose}>
        Close familiarization
      </Button>
    </Dialog>
  );
}
