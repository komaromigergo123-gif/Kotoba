import { PromptWord } from './PromptWord';
import { ShortcutKey } from './ShortcutKey';
import { useShortcuts } from './shortcuts';
import { VocabularyFeedback } from './VocabularyFeedback';
import { useIntroductionAudio } from '../pronunciation/useIntroductionAudio';
import { vocabularySpeech } from '../pronunciation/policy';
import { familiarities, familiarityLabels } from '../domain/labels';
import { useRef, useState } from 'react';
import { Button, Dialog } from '../components/ui';
import { setFamiliarity } from '../db/database';
import type { Word } from '../domain/models';
import { useApp } from '../app/context';
import { useStudyTime } from '../study/useStudyTime';

export function Familiarization({ words, onClose }: { words: Word[]; onClose: () => void }) {
  const { run } = useApp();
  const [index, setIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const lock = useRef(false);
  const word = words[index];
  useStudyTime(word ? { exercise: 'introduction' } : undefined);
  const audio = useIntroductionAudio(word, revealed, {
    showShortcut: false,
    upcoming: words.slice(index + 1, index + 5).map((next) => ({ word: next })),
  });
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
  useShortcuts(
    {
      next: word && !revealed ? () => setRevealed(true) : undefined,
      unknown: word && revealed ? () => void mark('unfamiliar') : undefined,
      partial: word && revealed ? () => void mark('partial') : undefined,
      known: word && revealed ? () => void mark('familiar') : undefined,
      skip: word
        ? () => {
            setIndex(index + 1);
            setRevealed(false);
          }
        : undefined,
    },
    { dialog: true },
  );
  return (
    <Dialog open onOpenChange={onClose} title="Quick familiarization">
      <p>
        Optional library placement · {Math.min(index + 1, words.length)} / {words.length} selected
        words
      </p>
      <small>Familiarity is self-reported, separate from checked recall.</small>
      {word ? (
        <div className="stack">
          <div className="question-prompt ja-with-audio" lang="ja">
            <PromptWord audio={audio(vocabularySpeech(word), 'word')}>
              <h2>{word.japanese}</h2>
            </PromptWord>
          </div>
          {revealed ? (
            <>
              <VocabularyFeedback word={word} />
              <div className="inline">
                {familiarities.map((value, i) => (
                  <Button key={value} onClick={() => mark(value)}>
                    {familiarityLabels[value]}{' '}
                    <ShortcutKey action={['unknown', 'partial', 'known'][i]} />
                  </Button>
                ))}
              </div>
              <Button variant="ghost" onClick={() => mark(undefined)}>
                Clear familiarity & continue
              </Button>
            </>
          ) : (
            <Button data-practice-primary onClick={() => setRevealed(true)}>
              Continue <ShortcutKey action="next" />
            </Button>
          )}
          <Button
            variant="ghost"
            onClick={() => {
              setIndex(index + 1);
              setRevealed(false);
            }}
          >
            Skip without changing <ShortcutKey action="skip" />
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
