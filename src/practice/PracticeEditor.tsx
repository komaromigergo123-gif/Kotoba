import { useState } from 'react';
import { Pencil } from 'lucide-react';
import { useApp } from '../app/context';
import { Button, IconButton } from '../components/ui';
import { WordEditorDialog } from '../components/WordEditor';
import { SentenceEditorDialog } from '../components/SentenceEditor';
import type { Example, ExerciseId, Session, Word } from '../domain/models';
import { protectedAnswers } from './readings';
import { savePracticeWord } from './editing';
import { speech } from '../pronunciation/speech';
import { isPackPractice } from '../progression/skills';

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
  /**
   * The pack whose practice Exclude from practice leaves (D38). Without one, the word's only pack,
   * or a choice of its packs (v0.16.8).
   */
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
        exercise={session?.questions[session.index]?.exercise}
        onClose={() => open()}
      />
    </div>
  );
}

/**
 * The shared Edit word and Edit sentence window (practice, introductions and Overview's Word
 * readiness, v0.16.7): the word editor, with Exclude from practice for `packId` in its footer
 * (v0.16.8), or the sentence editor directly.
 */
export function EditorDialog({
  mode,
  word,
  example,
  packId,
  onClose,
  onSaved,
  exercise,
}: {
  mode?: 'word' | 'sentence';
  word: Word;
  example?: Example;
  packId?: string;
  onClose: () => void;
  onSaved?: (word: Word) => void;
  /** The exercise of the question being edited, for the preview. */
  exercise?: ExerciseId;
}) {
  return (
    <>
      <WordEditorDialog
        open={mode === 'word'}
        word={word}
        packId={packId}
        initialExercise={exercise}
        save={(next, original) => savePracticeWord(next, original)}
        onSaved={(next) => onSaved?.(next)}
        onClose={onClose}
      />
      <SentenceEditorDialog
        open={mode === 'sentence' && !!example}
        example={example}
        wordId={word.id}
        initialPreview={
          exercise === 'sentence-choice' || exercise === 'sentence-completion'
            ? exercise
            : undefined
        }
        onClose={onClose}
      />
    </>
  );
}
