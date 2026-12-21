import { useApp } from '../app/context';
import { Button } from '../components/ui';
import { useConfirm } from '../components/ConfirmDialog';
import type { Word } from '../domain/models';
import { excludeFromPack } from './exclusions';

/**
 * Exclude from practice (v0.16.5, D38): a low-emphasis action in the word editor's Packs &
 * practice view (v0.16.7) for one pack: one confirmation above the editor; `onDone` closes the editor after excluding.
 */
export function ExcludeAction({
  word,
  packId,
  onDone,
  disabled = false,
}: {
  word: Word;
  packId?: string;
  onDone: () => void;
  disabled?: boolean;
}) {
  const { packs, run, notify } = useApp();
  const [confirm, confirmation] = useConfirm();
  const pack = packs.find((p) => p.id === packId);
  return (
    <>
      {pack && word.packIds.includes(pack.id) && (
        <div className="exclude-word">
          <Button
            variant="ghost"
            disabled={disabled}
            onClick={() => {
              void confirm({
                title: `Exclude ${word.japanese} from practice?`,
                message: `It leaves ${pack.name}'s introductions, practice and exams. Its progress, sentences and history are kept, and you can restore it from the pack's Overview (Excluded) or in Vocabulary with Show excluded.`,
                confirmLabel: 'Exclude',
                action: () =>
                  run(async () => {
                    await excludeFromPack(word.id, pack.id);
                    onDone();
                    notify(`${word.japanese} is excluded from ${pack.name}.`);
                  }),
              });
            }}
          >
            Exclude from practice
          </Button>
          <p className="muted">Only in {pack.name}. Progress is kept.</p>
        </div>
      )}
      {confirmation}
    </>
  );
}
