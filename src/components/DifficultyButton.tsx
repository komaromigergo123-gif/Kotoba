import { Flag } from 'lucide-react';
import { useState } from 'react';
import { useApp, useWordMetrics } from '../app/context';
import { db } from '../db/database';
import { now } from '../domain/models';
import { manualDifficulty } from '../analytics/metrics';
import { Button, Dialog, IconButton } from './ui';

export function DifficultyButton({ wordId }: { wordId: string }) {
  const { words, run } = useApp();
  const metrics = useWordMetrics(wordId);
  const [choosing, setChoosing] = useState(false);
  const word = words.find((w) => w.id === wordId);
  if (!word) return null;
  const marked = manualDifficulty(word, metrics);
  const update = (enabled?: boolean) => {
    setChoosing(false);
    void run(async () => {
      const markedAt = now();
      await db.words.update(wordId, {
        manuallyDifficult: enabled !== undefined,
        difficultyRecovery: enabled === undefined ? undefined : { enabled, markedAt },
        updatedAt: markedAt,
      });
    });
  };
  return (
    <>
      <IconButton
        variant="ghost"
        className="difficulty-toggle"
        aria-label={
          marked
            ? `Remove difficult marking for ${word.japanese}`
            : `Mark ${word.japanese} as difficult`
        }
        aria-pressed={marked}
        tooltip={marked ? 'Remove difficult marking' : 'Mark as difficult'}
        onClick={() => (marked ? update() : setChoosing(true))}
      >
        <Flag size={18} fill={marked ? 'currentColor' : 'none'} />
      </IconButton>
      <Dialog
        open={choosing}
        onOpenChange={setChoosing}
        title="Remove automatically after a correct-answer streak?"
        className="difficulty-dialog"
      >
        <div className="dialog-actions">
          <Button onClick={() => update(true)}>Yes</Button>
          <Button variant="secondary" onClick={() => update(false)}>
            No
          </Button>
        </div>
      </Dialog>
    </>
  );
}
