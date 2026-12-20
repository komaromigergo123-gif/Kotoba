import { TagEditor } from '../vocabulary/TagEditor';
import { listTags } from '../vocabulary/tags';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useApp } from '../app/context';
import { Button, Dialog, Field } from '../components/ui';
import { JapaneseInput, finalizeKana } from '../components/JapaneseInput';
import { WordForm } from '../components/WordForm';
import { exampleSchema, now, uid, wordSchema, type Word } from '../domain/models';
import { db } from '../db/database';
import { captureCandidates, saveCapture } from './service';
import { savePracticeWord } from '../practice/editing';
import { useLocation } from 'react-router-dom';
import { protectedAnswers } from '../practice/readings';
import { speech } from '../pronunciation/speech';
import { QuestionPreview } from '../components/QuestionPreview';
import { wordPreviews } from '../components/previews';

export const openQuickCapture = (packId?: string) =>
  window.dispatchEvent(new CustomEvent('kotoba-quick-add', { detail: packId }));
const lines = (s: FormDataEntryValue | null) =>
  String(s ?? '')
    .split('\n')
    .map((v) => v.trim())
    .filter(Boolean);
export function QuickCapture() {
  const { packs, words, examples, settings, sessions, notify, run } = useApp();
  const formId = useId();
  // The fields as typed, for the live preview (v0.16.6).
  const [values, setValues] = useState<Record<string, string>>({});
  const location = useLocation();
  const protectedPractice = sessions.some(
    (s) =>
      s.status === 'active' &&
      protectedAnswers(s.config) &&
      (s.guided
        ? location.pathname === `/packs/${s.guided.packId}/learn`
        : location.pathname === '/practice' ||
          location.pathname === `/packs/${s.officialExam?.packId}/session`),
  );
  const [open, setOpen] = useState(false);
  const [pack, setPack] = useState('');
  const [reading, setReading] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [candidates, setCandidates] = useState<Word[]>([]);
  const [pending, setPending] = useState<Word>();
  const [sentence, setSentence] = useState<{ japanese: string; translation: string }>();
  const [edit, setEdit] = useState<Word>();
  const [another, setAnother] = useState(false);
  const [busy, setBusy] = useState(false);
  const [newPack, setNewPack] = useState('');
  const [formKey, setFormKey] = useState(0);
  const first = useRef<HTMLInputElement>(null);
  const readingInput = useRef<HTMLInputElement>(null);
  const lock = useRef(false);
  const launch = (packId?: string) => {
    if (protectedPractice) return;
    speech.cancel();
    setPack(packId ?? settings.lastCapturePackId ?? '');
    setReading('');
    setTags([]);
    setPending(undefined);
    setCandidates([]);
    setEdit(undefined);
    setNewPack('');
    setValues({});
    setFormKey((n) => n + 1);
    setOpen(true);
  };
  useEffect(() => {
    const handler = (event: Event) => launch((event as CustomEvent<string>).detail);
    window.addEventListener('kotoba-quick-add', handler);
    return () => window.removeEventListener('kotoba-quick-add', handler);
  });
  useEffect(() => {
    if (open) first.current?.focus();
  }, [open, formKey]);
  async function save(
    word: Word,
    more: boolean,
    existingId?: string,
    example: typeof sentence = sentence,
  ) {
    const result = await saveCapture(word, pack, newPack, existingId);
    // The optional first example sentence of the new or chosen entry (v0.16.0).
    if (example)
      await db.examples.put(
        exampleSchema.parse({
          id: uid(),
          ...example,
          vocabularyIds: [result.word.id],
          segments: [],
        }),
      );
    setSentence(undefined);
    notify(existingId ? 'Existing entry added to pack.' : 'Word saved.');
    setPack(result.packId);
    setNewPack('');
    setPending(undefined);
    setCandidates([]);
    if (more) {
      setReading('');
      setTags([]);
      setValues({});
      setFormKey((n) => n + 1);
    } else setOpen(false);
  }
  const resolve = (existingId?: string) =>
    void run(async () => {
      if (!pending || lock.current) return;
      lock.current = true;
      setBusy(true);
      try {
        await save(pending, another, existingId);
      } finally {
        lock.current = false;
        setBusy(false);
      }
    });
  const preview = useMemo(() => {
    const parsed = wordSchema.safeParse({
      id: `preview-${formKey}`,
      japanese: values.japanese ?? '',
      reading: finalizeKana(reading, settings.kanaInput?.reading ?? true),
      meanings: lines(values.meanings ?? ''),
      readings: lines(values.readings ?? ''),
      acceptedJapanese: lines(values.variants ?? ''),
      tags,
      createdAt: '2000-01-01T00:00:00.000Z',
      updatedAt: '2000-01-01T00:00:00.000Z',
    });
    if (!parsed.success) return undefined;
    const japanese = (values.sentence ?? '').trim();
    const translation = (values.translation ?? '').trim();
    const own =
      japanese && translation
        ? [
            {
              id: `preview-${formKey}-example`,
              japanese,
              translation,
              vocabularyIds: [parsed.data.id],
              segments: [],
            },
          ]
        : [];
    return wordPreviews(parsed.data, words, [...own, ...examples], false);
  }, [values, reading, tags, formKey, words, examples, settings.kanaInput?.reading]);
  if (protectedPractice) return null;
  return (
    <>
      <Dialog className="editor-dialog" open={open} onOpenChange={setOpen} title="Add word">
        {edit ? (
          <WordForm word={edit} save={savePracticeWord} onClose={() => setEdit(undefined)} />
        ) : (
          <div className="editor-shell" key={formKey}>
            <div className="editor-layout">
              <form
                id={formId}
                className="stack editor-form"
                onChange={(event) => {
                  const form = new FormData(event.currentTarget);
                  setValues(Object.fromEntries([...form].map(([k, v]) => [k, String(v)])));
                }}
                onSubmit={(event) => {
                  event.preventDefault();
                  if (lock.current || pending) return;
                  const form = new FormData(event.currentTarget);
                  const more =
                    (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') ===
                    'another';
                  void run(async () => {
                    lock.current = true;
                    setBusy(true);
                    try {
                      const word = wordSchema.parse({
                        id: uid(),
                        japanese: form.get('japanese'),
                        reading: finalizeKana(reading, settings.kanaInput?.reading ?? true),
                        meanings: lines(form.get('meanings')),
                        notes: form.get('notes') ?? '',
                        source: form.get('source') ?? '',
                        readings: lines(form.get('readings')),
                        acceptedJapanese: lines(form.get('variants')),
                        tags,
                        createdAt: now(),
                        updatedAt: now(),
                      });
                      const japanese = String(form.get('sentence') ?? '').trim();
                      const translation = String(form.get('translation') ?? '').trim();
                      if (!!japanese !== !!translation)
                        throw new Error(
                          'An example sentence needs both Japanese and a translation.',
                        );
                      const example = japanese ? { japanese, translation } : undefined;
                      setSentence(example);
                      const found = await captureCandidates(word);
                      if (found.length) {
                        setCandidates(found);
                        setPending(word);
                        setAnother(more);
                      } else await save(word, more, undefined, example);
                    } finally {
                      lock.current = false;
                      setBusy(false);
                    }
                  });
                }}
              >
                <div className="field-with-hint">
                  <Field label="Japanese written form *">
                    <input ref={first} name="japanese" required lang="ja" autoFocus />
                  </Field>
                  <p className="muted field-hint">
                    As usually written, such as 救う. English → Japanese questions expect it.
                  </p>
                </div>
                <Field label="Kana reading *">
                  <JapaneseInput
                    inputRef={readingInput}
                    onToggle={() => {}}
                    aria-label="Kana reading"
                    enabled={settings.kanaInput?.reading ?? true}
                    value={reading}
                    onValueChange={setReading}
                    required
                    lang="ja"
                  />
                </Field>
                <div className="field-with-hint">
                  <Field label="English meanings · one per line *">
                    <textarea name="meanings" required />
                  </Field>
                  <p className="muted field-hint">
                    Each line is one meaning. The first is shown in choices and Matching pairs. Add
                    other accepted answers by editing the word after saving.
                  </p>
                </div>
                <Field label="Destination pack">
                  <select
                    value={pack}
                    onChange={(e) => {
                      setPack(e.target.value);
                      setNewPack('');
                    }}
                  >
                    <option value="">No pack</option>
                    {packs.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                    <option value="new">Create new pack…</option>
                  </select>
                </Field>
                {pack === 'new' && (
                  <Field label="New pack name">
                    <input required value={newPack} onChange={(e) => setNewPack(e.target.value)} />
                  </Field>
                )}
                <details className="form-more">
                  <summary>Example sentence</summary>
                  <div className="stack">
                    <p className="muted field-hint">
                      Optional. A basic example appears in the word’s details and when the word is
                      introduced. To practice it in sentence exercises, edit the word after saving
                      and choose the text to hide under Example sentences.
                    </p>
                    <Field label="Japanese sentence">
                      <textarea name="sentence" lang="ja" />
                    </Field>
                    <Field label="English translation">
                      <textarea name="translation" />
                    </Field>
                  </div>
                </details>
                <details className="form-more">
                  <summary>More options</summary>
                  <div className="stack">
                    <Field label="Accepted Japanese variants · one per line">
                      <textarea name="variants" />
                    </Field>
                    <Field label="Alternate readings · one per line">
                      <textarea name="readings" />
                    </Field>
                    <p className="muted field-hint">
                      Variants are other written forms accepted in Japanese answers. Alternate
                      readings are other kana readings accepted in reading answers and shown in
                      feedback.
                    </p>
                    <TagEditor
                      value={tags}
                      onChange={setTags}
                      options={listTags(words, settings.vocabularyTags).map(({ name }) => name)}
                    />
                    <Field label="Notes">
                      <textarea name="notes" />
                    </Field>
                    <Field label="Source">
                      <input name="source" />
                    </Field>
                    <p className="muted field-hint">
                      Notes appear in answer feedback and word details, and are searchable. Source
                      is for your reference in word details and exports. Neither changes which
                      exercises appear.
                    </p>
                  </div>
                </details>
                {!!candidates.length && (
                  <div className="stack" role="status">
                    <p>Matching written form and reading. Choose the intended sense.</p>
                    {candidates.map((w) => (
                      <div key={w.id}>
                        <p>
                          {w.japanese} · {w.reading} · {w.meanings.join(' / ')} ·{' '}
                          {w.archived ? 'Archived' : 'Active'}
                        </p>
                        <div className="inline">
                          <Button type="button" disabled={busy} onClick={() => resolve(w.id)}>
                            {w.archived ? 'Restore & add to pack' : 'Use existing entry'}
                          </Button>
                          <Button type="button" variant="ghost" onClick={() => setEdit(w)}>
                            Edit existing entry
                          </Button>
                        </div>
                      </div>
                    ))}
                    <Button
                      type="button"
                      disabled={busy}
                      variant="secondary"
                      onClick={() => resolve()}
                    >
                      Create separate entry
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => {
                        setPending(undefined);
                        setCandidates([]);
                      }}
                    >
                      Back to form
                    </Button>
                  </div>
                )}
              </form>
              {preview ? (
                <QuestionPreview title="Question preview" entries={preview} />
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
              {!pending && (
                <div className="dialog-actions editor-actions">
                  <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
                    Cancel
                  </Button>
                  <Button type="submit" form={formId} disabled={busy} value="another">
                    Save and add another
                  </Button>
                  <Button type="submit" form={formId} disabled={busy} value="close">
                    Save and close
                  </Button>
                </div>
              )}
            </div>
          </div>
        )}
      </Dialog>
    </>
  );
}
