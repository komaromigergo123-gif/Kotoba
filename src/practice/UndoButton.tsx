import { ShortcutKey } from './ShortcutKey';
import { useRef } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Undo2 } from 'lucide-react';
import { useApp } from '../app/context';
import { db } from '../db/database';
import { Button } from '../components/ui';
import { useShortcuts } from './shortcuts';
import { undoAnswer, canUndo } from './undo';
import { speech } from '../pronunciation/speech';

export function UndoButton({
  scope,
  disabled = false,
  answerInput = false,
}: {
  scope: string;
  disabled?: boolean;
  answerInput?: boolean;
}) {
  const { run, notify } = useApp();
  const button = useRef<HTMLButtonElement>(null);
  const checkpoint = useLiveQuery(async () => {
    const value = await db.undoCheckpoints.get(scope);
    return value ? { value, available: await canUndo(value) } : undefined;
  }, [scope]);
  const undo = () =>
    void run(async () => {
      speech.cancel();
      if (!(await undoAnswer(scope)))
        notify('Undo unavailable because the session or vocabulary changed.');
    });
  const available = !!checkpoint?.available && !disabled;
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
