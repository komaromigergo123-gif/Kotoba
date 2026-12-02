import { WordExamples } from './WordExamples';
import { useState } from 'react';
import { useApp } from '../app/context';
import { Button, Field } from './ui';
import { now, uid, wordSchema, type Word } from '../domain/models';
import { saveWord } from '../db/database';
const lines = (s: string) =>
  s
    .split('\n')
    .map((v) => v.trim())
    .filter(Boolean);
export function WordForm({
  word: initialWord,
  onClose,
  save = saveWord,
}: {
  word?: Word;
  onClose: () => void;
  save?: (word: Word, original?: Word) => Promise<unknown>;
}) {
  const [word] = useState(initialWord);
  const { packs, run } = useApp();
  const [selected, setSelected] = useState(word?.packIds ?? []);
  const [error, setError] = useState('');
  return (
    <>
      {' '}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const get = (s: string) => String(f.get(s) ?? '');
          try {
            const t = now();
            const next = wordSchema.parse({
              id: word?.id ?? uid(),
              japanese: get('japanese'),
              reading: get('reading'),
              readings: lines(get('readings')),
              meanings: lines(get('meanings')),
              acceptedJapanese: lines(get('variants')),
              partOfSpeech: get('pos'),
              jlpt: get('jlpt'),
              notes: get('notes'),
              source: get('source'),
              tags: get('tags')
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean),
              packIds: selected,
              createdAt: word?.createdAt ?? t,
              updatedAt: t,
              archived: word?.archived ?? false,
              familiarity: word?.familiarity,
              manuallyDifficult: word?.manuallyDifficult,
              difficultyRecovery: word?.difficultyRecovery,
            });
            void run(async () => {
              await save(next, word);
              onClose();
            });
          } catch (err) {
            setError(err instanceof Error ? err.message : 'Invalid vocabulary.');
          }
        }}
        className="form-grid"
      >
        <Field label="Japanese written form *">
          <input name="japanese" required defaultValue={word?.japanese} lang="ja" />
        </Field>
        <Field label="Kana reading *">
          <input name="reading" required defaultValue={word?.reading} lang="ja" />
        </Field>
        <Field label="English meanings · one per line *">
          <textarea name="meanings" required defaultValue={word?.meanings.join('\n')} />
        </Field>
        <Field label="Accepted Japanese variants · one per line">
          <textarea name="variants" defaultValue={word?.acceptedJapanese.join('\n')} />
        </Field>
        <Field label="Alternate readings · one per line">
          <textarea name="readings" defaultValue={word?.readings.join('\n')} />
        </Field>
        <Field label="Part of speech">
          <input
            name="pos"
            defaultValue={word?.partOfSpeech}
            placeholder="noun, verb, adjective…"
          />
        </Field>
        <Field label="JLPT level">
          <select name="jlpt" defaultValue={word?.jlpt}>
            <option value="">Unspecified</option>
            {['N5', 'N4', 'N3', 'N2', 'N1'].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </Field>
        <Field label="Tags · comma separated">
          <input name="tags" defaultValue={word?.tags.join(', ')} />
        </Field>
        <Field label="Source">
          <input name="source" defaultValue={word?.source} />
        </Field>
        <Field label="Notes">
          <textarea name="notes" defaultValue={word?.notes} />
        </Field>
        <fieldset className="full">
          <legend>Packs</legend>
          <div className="checks">
            {packs.map((p) => (
              <label key={p.id}>
                <input
                  type="checkbox"
                  checked={selected.includes(p.id)}
                  onChange={(e) =>
                    setSelected(
                      e.target.checked ? [...selected, p.id] : selected.filter((id) => id !== p.id),
                    )
                  }
                />
                {p.name}
              </label>
            ))}
          </div>
        </fieldset>
        {error && <p className="error full">{error}</p>}
        <div className="dialog-actions full">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit">Save word</Button>
        </div>
      </form>
      {word && <WordExamples wordId={word.id} />}
    </>
  );
}
