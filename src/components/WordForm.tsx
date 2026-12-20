import { TagEditor } from '../vocabulary/TagEditor';
import { listTags } from '../vocabulary/tags';
import { WordExamples } from './WordExamples';
import { useId, useMemo, useRef, useState } from 'react';
import { useApp } from '../app/context';
import { Button, Field } from './ui';
import {
  english,
  exampleSchema,
  now,
  uid,
  wordSchema,
  type Example,
  type Word,
} from '../domain/models';
import { meaningsOf } from '../domain/meanings';
import { db, saveWord } from '../db/database';
import { QuestionPreview } from './QuestionPreview';
import { wordPreviews } from './previews';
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
  const { packs, words, examples, settings, run } = useApp();
  const formId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const [newId] = useState(() => uid());
  // The uncontrolled fields as typed, for the live preview (v0.16.6).
  const [values, setValues] = useState<Record<string, string>>(() => ({
    japanese: word?.japanese ?? '',
    reading: word?.reading ?? '',
    readings: word?.readings.join('\n') ?? '',
    variants: word?.acceptedJapanese.join('\n') ?? '',
    notes: word?.notes ?? '',
    source: word?.source ?? '',
  }));
  const [tags, setTags] = useState(word?.tags ?? []);
  const [selected, setSelected] = useState(word?.packIds ?? []);
  const [error, setError] = useState('');
  const [definitions, setDefinitions] = useState(word?.meanings.join('\n') ?? '');
  const [alternatives, setAlternatives] = useState<Record<string, string>>({});
  const [sentenceDraft, setSentence] = useState({ japanese: '', translation: '' });
  const sentence = sentenceDraft;
  const hasMore =
    !!word &&
    (!!word.acceptedJapanese.length ||
      !!word.readings.length ||
      !!word.tags.length ||
      !!word.notes ||
      !!word.source);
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

  /** The word as it would be saved; throws a learner-facing reason when incomplete. */
  function build(get: (key: string) => string, fresh = false) {
    const t = fresh ? now() : (word?.updatedAt ?? '2000-01-01T00:00:00.000Z');
    if (new Set(current.map(english)).size !== current.length)
      throw new Error('Each English meaning must be distinct.');
    const meaningDetails = meaningEditor.map((sense) => ({
      id: sense.id ?? (fresh ? uid() : `${newId}-${sense.key}`),
      meaning: sense.meaning,
      acceptedAnswers: lines(sense.value),
    }));
    return wordSchema.parse({
      id: word?.id ?? newId,
      japanese: get('japanese'),
      reading: get('reading'),
      readings: lines(get('readings')),
      meanings: current,
      meaningDetails,
      acceptedJapanese: lines(get('variants')),
      notes: get('notes'),
      source: get('source'),
      tags,
      packIds: selected,
      createdAt: word?.createdAt ?? t,
      updatedAt: t,
      archived: word?.archived ?? false,
      familiarity: word?.familiarity,
      manuallyDifficult: word?.manuallyDifficult,
      difficultyRecovery: word?.difficultyRecovery,
    });
  }
  const draft = (() => {
    try {
      return build((key) => values[key] ?? '');
    } catch {
      return undefined;
    }
  })();
  const draftKey = draft && JSON.stringify(draft);
  const previews = useMemo(() => {
    if (!draft) return [];
    const sentence: Example[] =
      !word && sentenceDraft.japanese.trim() && sentenceDraft.translation.trim()
        ? [
            {
              id: `${newId}-example`,
              japanese: sentenceDraft.japanese.trim(),
              translation: sentenceDraft.translation.trim(),
              vocabularyIds: [draft.id],
              segments: [],
            },
          ]
        : [];
    return wordPreviews(draft, words, [...sentence, ...examples], !!word);
    // The draft is compared by content: a new object each render.
  }, [draftKey, words, examples, sentenceDraft.japanese, sentenceDraft.translation]);
  const hint = (text: string) => <p className="muted field-hint">{text}</p>;
  return (
    <div className="editor-shell">
      <div className="editor-layout">
        <form
          id={formId}
          ref={formRef}
          onChange={(e) => {
            const f = new FormData(e.currentTarget);
            setValues(Object.fromEntries([...f].map(([k, v]) => [k, String(v)])));
          }}
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const get = (s: string) => String(f.get(s) ?? '');
            try {
              const next = build(get, true);
              const example =
                !word && (sentence.japanese.trim() || sentence.translation.trim())
                  ? exampleSchema.parse({
                      id: uid(),
                      japanese: sentence.japanese.trim(),
                      translation: sentence.translation.trim(),
                      vocabularyIds: [next.id],
                      segments: [],
                    })
                  : undefined;
              if (example && (!example.japanese || !example.translation))
                throw new Error('An example sentence needs both Japanese and a translation.');
              void run(async () => {
                await save(next, word);
                if (example) await db.examples.put(example);
                onClose();
              });
            } catch (err) {
              setError(err instanceof Error ? err.message : 'Invalid vocabulary.');
            }
          }}
          className="form-grid editor-form"
        >
          <div className="field-with-hint">
            <Field label="Japanese written form *">
              <input name="japanese" required defaultValue={word?.japanese} lang="ja" />
            </Field>
            {hint('As usually written, such as 救う. English → Japanese questions expect it.')}
          </div>
          <div className="field-with-hint">
            <Field label="Kana reading *">
              <input name="reading" required defaultValue={word?.reading} lang="ja" />
            </Field>
            {hint('Asked in Type the reading and shown with the word.')}
          </div>
          <div className="full field-with-hint">
            <Field label="English meanings · one per line *">
              <textarea
                name="meanings"
                required
                value={definitions}
                onChange={(event) => setDefinitions(event.target.value)}
              />
            </Field>
            {hint(
              'Each line is one meaning. The first is shown in choices and Matching pairs; English → Japanese asks for any of them.',
            )}
          </div>
          {meaningEditor.length > 0 && (
            <fieldset className="full stack meaning-alternatives">
              <legend>Also accepted when typing the meaning</legend>
              {hint(
                'Other English answers counted as correct in Type the meaning. They are never shown as the question. One per line.',
              )}
              {meaningEditor.map((sense, i) => (
                <Field key={i} label={`Also accept for “${sense.meaning}”`}>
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
          <fieldset className="full">
            <legend>Packs</legend>
            {packs.length ? (
              <div className="checks">
                {packs.map((p) => (
                  <label key={p.id}>
                    <input
                      type="checkbox"
                      checked={selected.includes(p.id)}
                      onChange={(e) =>
                        setSelected(
                          e.target.checked
                            ? [...selected, p.id]
                            : selected.filter((id) => id !== p.id),
                        )
                      }
                    />
                    {p.name}
                  </label>
                ))}
              </div>
            ) : (
              <p className="muted field-hint">
                Optional. Words without a pack are practiced from Practice with All vocabulary.
              </p>
            )}
          </fieldset>
          {!word && (
            // A first example sentence with the new word (v0.16.0); more in the editor later.
            <details className="full form-more" open={!!sentence.japanese || undefined}>
              <summary>Example sentence</summary>
              <div className="form-grid">
                <p className="full muted field-hint">
                  Optional. A basic example appears in the word’s details and when the word is
                  introduced. To practice it in sentence exercises, edit the word after saving and
                  choose the text to hide under Example sentences.
                </p>
                <Field label="Japanese sentence">
                  <textarea
                    lang="ja"
                    value={sentence.japanese}
                    onChange={(e) => setSentence({ ...sentence, japanese: e.target.value })}
                  />
                </Field>
                <Field label="English translation">
                  <textarea
                    value={sentence.translation}
                    onChange={(e) => setSentence({ ...sentence, translation: e.target.value })}
                  />
                </Field>
              </div>
            </details>
          )}
          {/* Written variants, readings, notes and tags (v0.16.0): open when the word already
              has them, so nothing authored is out of sight; closed fields are saved unchanged. */}
          <details className="full form-more" open={hasMore || undefined}>
            <summary>More options</summary>
            <div className="form-grid">
              <Field label="Accepted Japanese variants · one per line">
                <textarea name="variants" defaultValue={word?.acceptedJapanese.join('\n')} />
              </Field>
              <Field label="Alternate readings · one per line">
                <textarea name="readings" defaultValue={word?.readings.join('\n')} />
              </Field>
              <p className="full muted field-hint">
                Variants are other written forms accepted in Japanese answers. Alternate readings
                are other kana readings accepted in reading answers and shown in feedback.
              </p>
              <TagEditor
                value={tags}
                onChange={setTags}
                options={listTags(words, settings.vocabularyTags).map(({ name }) => name)}
              />
              <Field label="Notes">
                <textarea name="notes" defaultValue={word?.notes} />
              </Field>
              <Field label="Source">
                <input name="source" defaultValue={word?.source} />
              </Field>
              <p className="full muted field-hint">
                Notes appear in answer feedback and word details, and are searchable. Source is for
                your reference in word details and exports. Neither changes which exercises appear.
              </p>
            </div>
          </details>
          {error && <p className="error full">{error}</p>}
        </form>
        {draft ? (
          <QuestionPreview title="Question preview" entries={previews} />
        ) : (
          <section className="editor-preview" aria-label="Question preview">
            <div className="editor-preview-heading">
              <h3>Question preview</h3>
              <p className="muted field-hint">
                Enter the written form, kana reading and a meaning to see the questions.
              </p>
            </div>
          </section>
        )}
        <div className="dialog-actions editor-actions">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={formId}>
            Save word
          </Button>
        </div>
        {word && <WordExamples wordId={word.id} />}
      </div>
    </div>
  );
}
