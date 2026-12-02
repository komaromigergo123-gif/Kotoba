import { WordExamples } from './WordExamples';
import { useState } from 'react';
import { useApp } from '../app/context';
import { Button, Field } from './ui';
import { english, now, uid, wordSchema, type Word } from '../domain/models';
import { meaningsOf } from '../domain/meanings';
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
  const [definitions, setDefinitions] = useState(word?.meanings.join('\n') ?? '');
  const [alternatives, setAlternatives] = useState<Record<string, string>>({});
  const original = word ? meaningsOf(word) : [];
  const current = lines(definitions);
  const remaining = original.filter(
    (sense) => !current.some((meaning) => english(meaning) === english(sense.meaning)),
  );
  const newDefinitions = current.filter(
    (meaning) => !original.some((sense) => english(sense.meaning) === english(meaning)),
  );
  const meaningEditor = current.map((meaning) => {
    const saved =
      original.find((sense) => english(sense.meaning) === english(meaning)) ??
      (remaining.length === newDefinitions.length
        ? remaining[newDefinitions.indexOf(meaning)]
        : undefined);
    const key = saved?.id ?? String(current.indexOf(meaning));
    return {
      meaning,
      key,
      id: saved?.id,
      value: alternatives[key] ?? saved?.acceptedAnswers.join('\n') ?? '',
    };
  });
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
            if (new Set(current.map(english)).size !== current.length)
              throw new Error('Each English meaning must be distinct.');
            const meaningDetails = meaningEditor.map((sense) => ({
              id: sense.id ?? uid(),
              meaning: sense.meaning,
              acceptedAnswers: lines(sense.value),
            }));
            const next = wordSchema.parse({
              id: word?.id ?? uid(),
              japanese: get('japanese'),
              reading: get('reading'),
              readings: lines(get('readings')),
              meanings: current,
              meaningDetails,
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
          <textarea
            name="meanings"
            required
            value={definitions}
            onChange={(event) => setDefinitions(event.target.value)}
          />
        </Field>
        {meaningEditor.length > 0 && (
          <fieldset className="full stack">
            <legend>Accepted English alternatives</legend>
            {meaningEditor.map((sense, i) => (
              <Field key={i} label={`Alternatives for “${sense.meaning}” · one per line`}>
                <textarea
                  rows={2}
                  value={sense.value}
                  onChange={(event) =>
                    setAlternatives({ ...alternatives, [sense.key]: event.target.value })
                  }
                />
              </Field>
            ))}
          </fieldset>
        )}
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
