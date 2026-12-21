import { useState } from 'react';
import { Pencil, Plus } from 'lucide-react';
import { useApp } from '../app/context';
import { meaningsOf } from '../domain/meanings';
import type { Example } from '../domain/models';
import { SentenceEditorDialog } from './SentenceEditor';
import { PronunciationButton } from '../pronunciation/Pronunciation';
import { Button } from './ui';
import { SentenceText } from '../furigana/SentenceText';

/**
 * A word's example sentences in its details (v0.16.7): Edit sentence and Add sentence open the
 * sentence editor directly, which also deletes a sentence (or removes a shared one from this word).
 */
export function WordExamples({ wordId }: { wordId: string }) {
  const { examples, words } = useApp();
  const word = words.find((item) => item.id === wordId);
  const meanings = word ? meaningsOf(word) : [];
  const [editing, setEditing] = useState<Example | 'new'>();
  return (
    <section className="stack word-examples">
      <h3>Example sentences</h3>
      {examples
        .filter((e) => e.vocabularyIds.includes(wordId))
        .map((e) => (
          <blockquote key={e.id}>
            <p lang="ja" className="learning-sentence">
              <SentenceText text={e.japanese} referenced={e.vocabularyIds} />
              <PronunciationButton text={e.japanese} label="Pronounce sentence" />
            </p>
            <p>{e.translation}</p>
            {e.meaningId && e.targetVocabularyId === wordId && (
              <p className="muted">
                {meanings.find((sense) => sense.id === e.meaningId)?.meaning ??
                  'Linked meaning removed. Edit the sentence to relink it.'}
              </p>
            )}
            <div className="inline">
              <Button variant="ghost" onClick={() => setEditing(e)}>
                <Pencil size={16} /> Edit sentence
              </Button>
            </div>
          </blockquote>
        ))}
      <Button variant="secondary" onClick={() => setEditing('new')}>
        <Plus size={16} /> Add sentence
      </Button>
      <SentenceEditorDialog
        key={editing === 'new' ? 'new' : editing?.id}
        open={!!editing}
        wordId={wordId}
        example={editing === 'new' ? undefined : editing}
        onClose={() => setEditing(undefined)}
      />
    </section>
  );
}
