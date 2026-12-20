import { useState } from 'react';
import { Pencil } from 'lucide-react';
import { useApp } from '../app/context';
import { Button, Dialog, IconButton } from '../components/ui';
import { WordForm } from '../components/WordForm';
import { SentenceForm } from '../components/SentenceForm';
import type { Session } from '../domain/models';
import { protectedAnswers } from './readings';
import { refreshFutureQuestions, savePracticeWord } from './editing';
import { speech } from '../pronunciation/speech';
import { useConfirm } from '../components/ConfirmDialog';
import { isPackPractice } from '../progression/skills';
import { excludeFromPack } from '../vocabulary/exclusions';

/** The one pack an in-practice exclusion applies to: the guided or pack session's pack. */
export function sessionPack(session?: Session) {
  if (!session) return undefined;
  return (
    session.guided?.packId ??
    (isPackPractice(session.config) ? session.config.packIds[0] : undefined)
  );
}

export function PracticeEditor({
  wordId,
  exampleId,
  session,
  packId = sessionPack(session),
  onOpenChange,
  compact = false,
}: {
  wordId: string;
  exampleId?: string;
  session?: Session;
  /** The pack whose practice Exclude from practice leaves (D38); none hides the action. */
  packId?: string;
  onOpenChange?: (open: boolean) => void;
  compact?: boolean;
}) {
  const { words, examples, packs, run, notify } = useApp();
  const [mode, setMode] = useState<'word' | 'sentence'>();
  const [confirm, confirmation] = useConfirm();
  const word = words.find((w) => w.id === wordId);
  const example = examples.find((e) => e.id === exampleId);
  const pack = packs.find((p) => p.id === packId);
  if (!word || (session && protectedAnswers(session.config))) return confirmation;
  const exclude = () => {
    if (!pack) return;
    open();
    void confirm({
      title: `Exclude ${word.japanese} from practice?`,
      message: `It leaves ${pack.name}'s introductions, practice and exams. Its progress, sentences and history are kept, and you can restore it in Vocabulary with Show excluded.`,
      confirmLabel: 'Exclude',
      action: () =>
        run(async () => {
          await excludeFromPack(word.id, pack.id);
          notify(`${word.japanese} is excluded from ${pack.name}.`);
        }),
    });
  };
  const open = (next?: typeof mode) => {
    speech.cancel();
    setMode(next);
    onOpenChange?.(!!next);
  };
  return (
    <div className="inline practice-edit">
      {compact ? (
        <IconButton
          variant="ghost"
          tooltip="Edit word"
          aria-label={`Edit ${word.japanese}`}
          onClick={() => open('word')}
        >
          <Pencil size={16} />
        </IconButton>
      ) : (
        <Button variant="ghost" onClick={() => open('word')}>
          <Pencil size={16} /> Edit word
        </Button>
      )}
      {example && (
        <Button variant="ghost" onClick={() => open('sentence')}>
          <Pencil size={16} /> Edit sentence
        </Button>
      )}
      <Dialog
        open={!!mode}
        onOpenChange={(value) => {
          if (!value) open();
        }}
        title={mode === 'sentence' ? 'Edit sentence' : 'Edit word'}
      >
        <p className="muted">
          Submitted and revealed questions keep their saved content. Future questions use your
          edits.
        </p>
        {mode === 'word' && <WordForm word={word} save={savePracticeWord} onClose={() => open()} />}
        {mode === 'word' && pack && word.packIds.includes(pack.id) && (
          <div className="exclude-word">
            <Button variant="ghost" onClick={exclude}>
              Exclude from practice
            </Button>
            <p className="muted">Only in {pack.name}. Progress is kept.</p>
          </div>
        )}
        {mode === 'sentence' && example && (
          <SentenceForm
            example={example}
            afterSave={refreshFutureQuestions}
            onClose={() => open()}
          />
        )}
      </Dialog>
      {confirmation}
    </div>
  );
}
