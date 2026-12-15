import { Flag } from 'lucide-react';
import { useId, useState } from 'react';
import { useApp, useWordMetrics } from '../app/context';
import { db } from '../db/database';
import { now, skillLabels, type Skill } from '../domain/models';
import { manualDifficulty } from '../analytics/metrics';
import { Button, Dialog, IconButton } from './ui';

export function DifficultyButton({ wordId }: { wordId: string }) {
  const { words, run } = useApp();
  const metrics = useWordMetrics(wordId);
  const [choosing, setChoosing] = useState(false);
  const describedBy = useId();
  const word = words.find((w) => w.id === wordId);
  if (!word) return null;
  const marked = manualDifficulty(word, metrics);
  // Automatic difficulty (amber) is shown apart from the manual mark (violet) (v0.16.0).
  const weak = Object.entries(metrics?.weakSkills ?? {})
    .filter(([, value]) => value)
    .map(([skill]) => skillLabels[skill as Skill]);
  const automatic = weak.length > 0;
  const automaticText = automatic ? `Automatically difficult: ${weak.join(', ')}` : '';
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
        aria-describedby={automatic ? describedBy : undefined}
        aria-pressed={marked}
        data-automatic={automatic || undefined}
        tooltip={
          (marked ? 'Remove difficult marking' : 'Mark as difficult') +
          (automatic ? ` · ${automaticText}` : '')
        }
        onClick={() => (marked ? update() : setChoosing(true))}
      >
        <Flag size={18} fill={marked ? 'currentColor' : 'none'} />
      </IconButton>
      {automatic && (
        <span id={describedBy} className="sr-only">
          {automaticText}
        </span>
      )}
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
