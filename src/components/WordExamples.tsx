import { useState } from 'react';
import { useApp } from '../app/context';
import { db } from '../db/database';
import { meaningsOf } from '../domain/meanings';
import type { Example } from '../domain/models';
import { SentenceForm } from './SentenceForm';
import { PronunciationButton } from '../pronunciation/Pronunciation';
import { refreshFutureQuestions } from '../practice/editing';
import { Button } from './ui';
import { useConfirm } from './ConfirmDialog';
import { SentenceText } from '../furigana/SentenceText';

export function WordExamples({ wordId }: { wordId: string }) {
  const { examples, words, run } = useApp();
  const word = words.find((item) => item.id === wordId);
  const meanings = word ? meaningsOf(word) : [];
  const [editing, setEditing] = useState<Example | 'new'>();
  const [confirm, confirmation] = useConfirm();
  return (
    <section className="stack word-examples">
      {confirmation}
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
                Edit sentence
              </Button>
              <Button
                variant="ghost"
                onClick={() =>
                  void confirm({
                    ...(e.vocabularyIds.length > 1
                      ? {
                          title: 'Remove this sentence from this word?',
                          message: 'Other associations and historical snapshots are preserved.',
                          confirmLabel: 'Remove association',
                        }
                      : {
                          title: 'Delete this sentence?',
                          message: 'Historical snapshots are preserved.',
                          confirmLabel: 'Delete sentence',
                        }),
                    destructive: true,
                    action: () =>
                      run(() =>
                        db.transaction('rw', db.tables, async () => {
                          const live = await db.examples.get(e.id);
                          if (JSON.stringify(live) !== JSON.stringify(e))
                            throw new Error('Sentence changed. Review it again.');
                          const ids = e.vocabularyIds.filter((id) => id !== wordId);
                          if (!ids.length) await db.examples.delete(e.id);
                          else {
                            const {
                              targetVocabularyId,
                              targetSurface,
                              contextMeanings,
                              meaningId,
                              japaneseOnly,
                              ...rest
                            } = e;
                            await db.examples.put(
                              targetVocabularyId === wordId
                                ? { ...rest, vocabularyIds: ids, segments: [] }
                                : { ...e, vocabularyIds: ids },
                            );
                          }
                          await refreshFutureQuestions();
                        }),
                      ),
                  })
                }
              >
                {e.vocabularyIds.length > 1 ? 'Remove association' : 'Delete sentence'}
              </Button>
            </div>
          </blockquote>
        ))}
      {!editing && (
        <Button variant="secondary" onClick={() => setEditing('new')}>
          Add example sentence
        </Button>
      )}
      {editing && editing !== 'new' && editing.vocabularyIds.length > 1 && (
        <p className="muted">
          This sentence is shared with {editing.vocabularyIds.length} vocabulary entries. Edits
          update all associations.
        </p>
      )}
      {editing && (
        <SentenceForm
          key={editing === 'new' ? 'new' : editing.id}
          wordId={wordId}
          example={editing === 'new' ? undefined : editing}
          afterSave={refreshFutureQuestions}
          onClose={() => setEditing(undefined)}
        />
      )}
    </section>
  );
}
