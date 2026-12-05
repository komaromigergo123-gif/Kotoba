import { ShortcutKey } from './ShortcutKey';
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
  useShortcuts({ undo: checkpoint?.available && !disabled ? undo : undefined });
  if (!checkpoint) return null;
  return (
    <Button
      variant="ghost"
      disabled={disabled || !checkpoint.available}
      title={
        checkpoint.available ? 'Undo the last answer' : 'Undo unavailable after conflicting changes'
      }
      onClick={undo}
    >
      <Undo2 size={16} />
      Undo{' '}
      <ShortcutKey
        action="undo"
        active={!disabled && checkpoint.available}
        answerInput={answerInput}
      />
    </Button>
  );
}
