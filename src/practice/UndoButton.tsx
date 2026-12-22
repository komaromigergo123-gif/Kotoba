import { ShortcutKey } from './ShortcutKey';
import { useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Undo2 } from 'lucide-react';
import { useApp } from '../app/context';
import { db } from '../db/database';
import { Button } from '../components/ui';
import { useShortcuts } from './shortcuts';
import { undoAnswer, canUndo } from './undo';
import { speech } from '../pronunciation/speech';
import { freshness } from '../sync/service';

export function UndoButton({
  scope,
  disabled = false,
  answerInput = false,
}: {
  scope: string;
  disabled?: boolean;
  answerInput?: boolean;
}) {
  const { run, notify, words, packs, examples } = useApp();
  const button = useRef<HTMLButtonElement>(null);
  const checkpoint = useLiveQuery(async () => {
    const value = await db.undoCheckpoints.get(scope);
    return value ? { value, available: await canUndo(value) } : undefined;
    // The guard may come from memory (v0.17.0), so content changes are named here.
  }, [scope, words, packs, examples]);
  // The checkpoint this button already undid, or is undoing, until its query catches up.
  const [consumed, setConsumed] = useState<object>();
  const undo = () => {
    // A24: release focus before the restored question renders. Otherwise this button keeps
    // focus until its availability query catches up, and the dispatcher leaves Enter to the
    // focused button, so the learner's next submit would activate Undo a second time.
    button.current?.blur();
    const current = checkpoint?.value;
    if (!current || consumed === current) return;
    setConsumed(current);
    void run(async () => {
      speech.cancel();
      await freshness.ready();
      const undone = await undoAnswer(scope);
      if (!undone) notify('Undo unavailable because the session or vocabulary changed.', 'warning');
      return undone;
    }).then((undone) => {
      // A failed attempt leaves nothing consumed; a retained checkpoint stays usable.
      if (!undone) setConsumed(undefined);
    });
  };
  const available = !!checkpoint?.available && !disabled && consumed !== checkpoint.value;
  useShortcuts({ undo: available ? () => button.current?.click() : undefined });
  if (!checkpoint) return null;
  return (
    <Button
      ref={button}
      type="button"
      variant="ghost"
      disabled={!available}
      title={
        !checkpoint.available
          ? 'Undo unavailable after conflicting changes'
          : answerInput
            ? 'Undo the last answer. Editing keys keep their usual behavior while typing.'
            : 'Undo the last answer'
      }
      onClick={undo}
    >
      <Undo2 size={16} />
      Undo <ShortcutKey action="undo" active={available} />
    </Button>
  );
}
