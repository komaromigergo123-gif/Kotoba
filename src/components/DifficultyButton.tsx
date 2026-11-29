import { Flag } from 'lucide-react';
import { useApp } from '../app/context';
import { db } from '../db/database';
import { now } from '../domain/models';
import { Button } from './ui';

export function DifficultyButton({ wordId }: { wordId: string }) {
  const { words, run } = useApp();
  const word = words.find((w) => w.id === wordId);
  if (!word) return null;
  return (
    <Button
      variant="ghost"
      className="difficulty-toggle"
      aria-label={`Mark ${word.japanese} as difficult`}
      aria-pressed={!!word.manuallyDifficult}
      title={word.manuallyDifficult ? 'Remove difficult marking' : 'Mark as difficult'}
      onClick={() =>
        run(() =>
          db.transaction('rw', db.words, async () => {
            const current = await db.words.get(wordId);
            if (current)
              await db.words.update(wordId, {
                manuallyDifficult: !current.manuallyDifficult,
                updatedAt: now(),
              });
          }),
        )
      }
    >
      <Flag size={18} fill={word.manuallyDifficult ? 'currentColor' : 'none'} />
    </Button>
  );
}
