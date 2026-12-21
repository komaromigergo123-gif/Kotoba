import { useRef, useState } from 'react';
import { useApp } from '../app/context';
import { Button } from '../components/ui';
import { useConfirm } from '../components/ConfirmDialog';
import type { Pack, Word } from '../domain/models';
import { excludeFromPack, restoreToPack } from './exclusions';

/**
 * Exclude from practice / Include in practice (v0.16.5, D38; in the Edit word footer since
 * v0.16.8, owner issue #20): pack-specific, never global. The pack is the editor's context pack;
 * without one, the word's only pack, or a choice when it belongs to several (never a guess).
 * Excluding asks first and closes the editor; including restores the word to the pack and keeps
 * the editor open with the saved word. Unsaved edits must be saved or cancelled first.
 */
export function practiceAction(
  word: Word,
  packs: Pack[],
  exclusions: { wordId: string; packId: string }[],
  contextPackId?: string,
): { mode: 'exclude' | 'include'; packs: Pack[] } | undefined {
  const live = (id: string) => packs.find((pack) => pack.id === id);
  const member = word.packIds.map(live).filter((pack): pack is Pack => !!pack);
  const excluded = exclusions
    .filter((row) => row.wordId === word.id && !word.packIds.includes(row.packId))
    .map((row) => live(row.packId))
    .filter((pack): pack is Pack => !!pack);
  if (contextPackId) {
    const context = live(contextPackId);
    if (!context) return undefined;
    if (excluded.some((pack) => pack.id === contextPackId))
      return { mode: 'include', packs: [context] };
    if (word.packIds.includes(contextPackId)) return { mode: 'exclude', packs: [context] };
    return undefined;
  }
  if (member.length) return { mode: 'exclude', packs: member };
  if (excluded.length) return { mode: 'include', packs: excluded };
  return undefined;
}

export function PracticeAction({
  word,
  packId,
  disabled = false,
  onExcluded,
  onIncluded,
}: {
  word: Word;
  /** The pack the editor was opened from. */
  packId?: string;
  disabled?: boolean;
  onExcluded: () => void;
  onIncluded: () => void;
}) {
  const { packs, exclusions, run, notify } = useApp();
  const [confirm, confirmation] = useConfirm();
  const choice = useRef<string>(undefined);
  const action = practiceAction(word, packs, exclusions, packId);
  if (!action) return confirmation;
  const several = action.packs.length > 1;
  const chosen = () => action.packs.find((pack) => pack.id === choice.current);
  const exclude = (pack: Pack) =>
    run(async () => {
      await excludeFromPack(word.id, pack.id);
      onExcluded();
      notify(`${word.japanese} is excluded from ${pack.name}.`);
    });
  const include = (pack: Pack) =>
    run(async () => {
      await restoreToPack(word.id, pack.id);
      onIncluded();
      notify(`${word.japanese} is back in practice in ${pack.name}.`);
    });
  const picker = several && (
    <PackChoice packs={action.packs} onChange={(id) => (choice.current = id)} />
  );
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        className={action.mode === 'exclude' ? 'editor-delete' : 'editor-include'}
        disabled={disabled}
        onClick={() => {
          choice.current = action.packs[0].id;
          if (action.mode === 'include' && !several) return void include(action.packs[0]);
          const only = action.packs[0];
          void confirm(
            action.mode === 'exclude'
              ? {
                  title: `Exclude ${word.japanese} from practice?`,
                  message: several
                    ? `${word.japanese} is in several packs. Choose the pack whose introductions, practice and exams it leaves. Its progress, sentences and history are kept, and you can include it again here, in the pack's Overview (Excluded) or in Vocabulary with Show excluded.`
                    : `It leaves ${only.name}'s introductions, practice and exams. Its progress, sentences and history are kept, and you can include it again here, in the pack's Overview (Excluded) or in Vocabulary with Show excluded.`,
                  children: picker,
                  confirmLabel: 'Exclude',
                  action: () => {
                    const pack = chosen();
                    if (pack) return exclude(pack);
                  },
                }
              : {
                  title: `Include ${word.japanese} in practice?`,
                  message: 'Choose the pack to include it in again.',
                  children: picker,
                  confirmLabel: 'Include',
                  action: () => {
                    const pack = chosen();
                    if (pack) return include(pack);
                  },
                },
          );
        }}
      >
        {action.mode === 'exclude' ? 'Exclude from practice' : 'Include in practice'}
      </Button>
      {confirmation}
    </>
  );
}

function PackChoice({ packs, onChange }: { packs: Pack[]; onChange: (id: string) => void }) {
  const [value, setValue] = useState(packs[0].id);
  return (
    <fieldset className="pack-checks pack-choice">
      <legend className="field-label">Pack</legend>
      {packs.map((pack) => (
        <label key={pack.id} className="check-line">
          <input
            type="radio"
            name="practice-pack"
            checked={value === pack.id}
            onChange={() => {
              setValue(pack.id);
              onChange(pack.id);
            }}
          />
          {pack.name}
        </label>
      ))}
    </fieldset>
  );
}
