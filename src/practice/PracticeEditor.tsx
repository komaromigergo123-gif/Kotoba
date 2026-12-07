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

export function PracticeEditor({
  wordId,
  exampleId,
  session,
  onOpenChange,
  compact = false,
}: {
  wordId: string;
  exampleId?: string;
  session?: Session;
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
          className="btn btn-ghost"
          tooltip="Edit word"
          aria-label={`Edit ${word.japanese}`}
          onClick={() => open('word')}
        >
          <Pencil size={16} />
        </IconButton>
      ) : (
        <Button variant="ghost" aria-label="Edit vocabulary" onClick={() => open('word')}>
          <Pencil size={16} /> Edit word
        </Button>
      )}
      {example && (
        <Button variant="ghost" onClick={() => open('sentence')}>
          Edit sentence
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
        {mode === 'sentence' && example && (
          <SentenceForm
            example={example}
            afterSave={refreshFutureQuestions}
            onClose={() => open()}
          />
        )}
      </Dialog>
    </div>
  );
}
