import { useState } from 'react';
import { Pencil } from 'lucide-react';
import { useApp } from '../app/context';
import { Button, Dialog, IconButton } from '../components/ui';
import { WordForm } from '../components/WordForm';
import { SentenceForm } from '../components/SentenceForm';
import type { Example, Session, Word } from '../domain/models';
import { protectedAnswers } from './readings';
import { refreshFutureQuestions, savePracticeWord } from './editing';
import { speech } from '../pronunciation/speech';
import { isPackPractice } from '../progression/skills';
import { ExcludeAction } from '../vocabulary/ExcludeAction';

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
  const { words, examples } = useApp();
  const [mode, setMode] = useState<'word' | 'sentence'>();
  const word = words.find((w) => w.id === wordId);
  const example = examples.find((e) => e.id === exampleId);
  if (!word || (session && protectedAnswers(session.config))) return null;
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
      <EditorDialog
        mode={mode}
        word={word}
        example={example}
        packId={packId}
        onClose={() => open()}
      />
    </div>
  );
}

/**
 * The shared Edit word and Edit sentence window (practice, introductions and Overview's Word
 * readiness): the word form with Exclude from practice for `packId`, or the sentence form.
 */
export function EditorDialog({
  mode,
  word,
  example,
  packId,
  onClose,
  onSaved,
}: {
  mode?: 'word' | 'sentence';
  word: Word;
  example?: Example;
  packId?: string;
  onClose: () => void;
  onSaved?: (word: Word) => void;
}) {
  return (
    <Dialog
      className="editor-dialog"
      open={!!mode}
      onOpenChange={(value) => {
        if (!value) onClose();
      }}
      title={mode === 'sentence' ? 'Edit sentence' : 'Edit word'}
    >
      <p className="muted editor-note">
        Submitted and revealed questions keep their saved content. Future questions use your edits.
      </p>
      {mode === 'word' && (
        <WordForm
          word={word}
          save={async (next, original) => {
            await savePracticeWord(next, original);
            onSaved?.(next);
          }}
          onClose={onClose}
        />
      )}
      {mode === 'word' && <ExcludeAction word={word} packId={packId} onDone={onClose} />}
      {mode === 'sentence' && example && (
        <SentenceForm example={example} afterSave={refreshFutureQuestions} onClose={onClose} />
      )}
    </Dialog>
  );
}
