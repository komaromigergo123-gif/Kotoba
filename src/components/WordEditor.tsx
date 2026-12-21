import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronRight, Layers, NotebookPen, Pencil, Plus, Type } from 'lucide-react';
import { useApp } from '../app/context';
import { Button, Field } from './ui';
import { useConfirm } from './ConfirmDialog';
import { ChipList } from './ChipList';
import { EditorFrame, EditorWindow, restoreScroll, useEditorChrome } from './EditorWindow';
import { JapaneseInput, finalizeKana } from './JapaneseInput';
import { QuestionPreview } from './QuestionPreview';
import { SentenceEditor } from './SentenceEditor';
import {
  fieldExercise,
  highlightExercises,
  wordPreviews,
  type EditedField,
  type PreviewId,
} from './previews';
import { editFocusOf, type EditFocus, type EditTarget } from './editHighlight';
import { detachSentence } from './sentenceDraft';
import {
  acceptedList,
  addAnswers,
  addMeanings,
  answerProblem,
  draftFromWord,
  editAnswer,
  makeFirst,
  meaningRemoval,
  removeAnswer,
  removeMeaning,
  renameMeaning,
  wordFromDraft,
  type WordDraft,
} from './wordDraft';
import { TagEditor } from '../vocabulary/TagEditor';
import { listTags } from '../vocabulary/tags';
import { PracticeAction, practiceAction } from '../vocabulary/ExcludeAction';
import { PronunciationButton } from '../pronunciation/Pronunciation';
import { refreshFutureQuestions } from '../practice/editing';
import { captureCandidates, saveCapture } from '../capture/service';
import { db } from '../db/database';
import { uid, type Example, type Word } from '../domain/models';

type View = 'word' | 'packs' | 'spellings' | 'notes' | { sentence: string };

export interface WordEditorProps {
  /** The word to edit; none adds a word. */
  word?: Word;
  /** The pack the editor was opened from: Add word's default, Exclude/Include in practice. */
  packId?: string;
  /** Persist an edited word (`saveWord` or `savePracticeWord`); Add word uses `saveCapture`. */
  save?: (word: Word, original?: Word) => Promise<unknown>;
  onClose: () => void;
  onSaved?: (word: Word, existing: boolean) => void;
  /** Add word: open the matching existing entry in the editor instead. */
  onEditExisting?: (word: Word) => void;
  /** Add word: start again for another word in the same packs. */
  onAnother?: (packIds: string[]) => void;
  /** The exercise the preview opens on (from practice feedback). */
  initialExercise?: PreviewId;
}

/** The Add word / Edit word window (v0.16.7, owner issue #19). */
export function WordEditorDialog({ open, ...props }: WordEditorProps & { open: boolean }) {
  return (
    <EditorWindow open={open} title={props.word ? 'Edit word' : 'Add word'} onClose={props.onClose}>
      <WordEditor key={props.word?.id ?? 'new'} {...props} />
    </EditorWindow>
  );
}

/**
 * The word editor (v0.16.7): Japanese and Reading, the ordered English meanings and the word's
 * other accepted answers as two flat chip lists, example sentence rows that open the sentence
 * editor in place, and three focused views (Packs & practice, Other spellings & readings, Notes,
 * tags & source). Sentence edits are part of the draft: Save changes stores the word and its
 * sentences together, and Cancel stores nothing.
 */
export function WordEditor({
  word: initialWord,
  packId,
  save,
  onClose,
  onSaved,
  onEditExisting,
  onAnother,
  initialExercise,
}: WordEditorProps) {
  const { packs, words, examples, settings, exclusions, run, notify } = useApp();
  const id = useId();
  const [original, setOriginal] = useState(initialWord);
  const adding = !original;
  const [newId] = useState(() => uid());
  const wordId = original?.id ?? newId;
  const defaultPacks = () => {
    if (packId !== undefined) return packId ? [packId] : [];
    const last = settings.lastCapturePackId;
    return last && packs.some((pack) => pack.id === last) ? [last] : [];
  };
  const [initial, setInitial] = useState(() => draftFromWord(original, defaultPacks()));
  const [draft, setDraft] = useState<WordDraft>(initial);
  // Sentence changes kept with the draft: a value replaces or adds, null removes.
  const [changes, setChanges] = useState<Record<string, Example | null>>({});
  const [view, setView] = useState<View>('word');
  const [snapshot, setSnapshot] = useState<WordDraft>();
  const [meaningInput, setMeaningInput] = useState<string | undefined>(adding ? '' : undefined);
  const [answerInput, setAnswerInput] = useState<string>();
  const [variantInput, setVariantInput] = useState<string>();
  const [readingInput, setReadingInput] = useState<string>();
  const [packInput, setPackInput] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [candidates, setCandidates] = useState<Word[]>([]);
  const [exercise, setExercise] = useState<PreviewId>(initialExercise ?? 'introduction');
  // The field being edited and a preview shown only while it is edited (v0.16.8).
  const [editing, setEditing] = useState<EditFocus>();
  const [temporary, setTemporary] = useState<PreviewId>();
  // Previews tried for the current edit; switching happens before typing changes it, never during.
  const tried = useRef<{ key: string; text?: string; ids: Set<PreviewId> }>({
    key: '',
    ids: new Set(),
  });
  const chosen = useRef(false);
  const scroll = useRef(0);
  const anchor = useRef<HTMLDivElement>(null);
  const readingRef = useRef<HTMLInputElement>(null);
  const [confirm, confirmation] = useConfirm();
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial) || !!Object.keys(changes).length;
  const update = (next: WordDraft, field?: EditedField) => {
    setDraft(next);
    setError('');
    if (field && !chosen.current) setExercise(fieldExercise[field]);
  };
  const preview = useMemo(() => {
    try {
      return wordFromDraft(draft, original, { id: wordId });
    } catch {
      return undefined;
    }
  }, [draft, original, wordId]);
  // The word's sentences with this editor's changes, in their stored order, then new ones.
  const stored = examples.filter((e) => e.vocabularyIds.includes(wordId));
  const sentences = [
    ...stored.flatMap((e) => (changes[e.id] === null ? [] : [changes[e.id] ?? e])),
    ...Object.entries(changes).flatMap(([key, value]) =>
      value && !stored.some((e) => e.id === key) ? [value] : [],
    ),
  ];
  const library = useMemo(
    () => [
      ...examples.flatMap((e) => (changes[e.id] === null ? [] : [changes[e.id] ?? e])),
      ...Object.values(changes).filter(
        (value): value is Example => !!value && !examples.some((e) => e.id === value.id),
      ),
    ],
    [examples, changes],
  );
  const entries = useMemo(
    () => (preview ? wordPreviews(preview, words, library) : []),
    [preview, words, library],
  );
  const sentenceView = typeof view === 'object' ? view.sentence : undefined;
  const focused = view !== 'word' && !sentenceView;
  const chrome = useEditorChrome({
    title:
      view === 'packs'
        ? 'Packs & practice'
        : view === 'spellings'
          ? 'Other spellings & readings'
          : view === 'notes'
            ? 'Notes, tags & source'
            : adding
              ? 'Add word'
              : 'Edit word',
    preview: view === 'word',
    back: focused ? cancelFocused : undefined,
    dirty,
    active: !sentenceView,
  });

  const highlight = ((): EditTarget | undefined => {
    if (!editing) return undefined;
    switch (editing.field) {
      case 'japanese':
        return draft.japanese.trim()
          ? { field: 'japanese', text: draft.japanese.trim() }
          : undefined;
      case 'reading':
        return draft.reading.trim() ? { field: 'reading', text: draft.reading.trim() } : undefined;
      case 'meaning': {
        const sense = draft.senses.find((item) => item.key === editing.key);
        return sense?.meaning.trim() ? { field: 'meaning', text: sense.meaning.trim() } : undefined;
      }
      case 'answer':
        return editing.key ? { field: 'answer', text: editing.key } : undefined;
      default:
        return undefined;
    }
  })();
  const editingKey = editing ? `${editing.field}:${editing.key ?? ''}` : '';
  // A new edit starts fresh (before the preview reports); when editing ends the learner's own
  // preview selection returns.
  if (tried.current.key !== editingKey) tried.current = { key: editingKey, ids: new Set() };
  useEffect(() => {
    if (!editingKey) setTemporary(undefined);
  }, [editingKey]);
  // Phones: leaving the preview ends the remembered edit unless a field has focus again.
  useEffect(() => {
    if (chrome.previewOpen) return;
    if (!anchor.current?.querySelector('.editor-fields')?.contains(document.activeElement))
      setEditing(undefined);
  }, [chrome.previewOpen]);
  /** The shown exercise cannot show the edit: show the next one that can, while editing. */
  function showEdited() {
    if (!highlight) return;
    const text = JSON.stringify(highlight);
    tried.current.text ??= text;
    if (tried.current.text !== text) return;
    const shown = temporary ?? exercise;
    tried.current.ids.add(shown);
    const next = [exercise, ...(highlightExercises[highlight.field] ?? [])].find(
      (id) =>
        !tried.current.ids.has(id) && entries.some((entry) => entry.id === id && entry.question),
    );
    if (next) setTemporary(next === exercise ? undefined : next);
  }

  function open(next: View) {
    const content = anchor.current?.closest('.dialog-content');
    if (content) scroll.current = content.scrollTop;
    if (next !== 'word' && typeof next === 'string') setSnapshot(draft);
    setEditing(undefined);
    setView(next);
    requestAnimationFrame(() => content?.scrollTo({ top: 0 }));
  }
  /** Back to the word view with its draft, scroll and focus as they were. */
  function back(focus?: string) {
    setView('word');
    setSnapshot(undefined);
    const content = anchor.current?.closest('.dialog-content');
    requestAnimationFrame(() => {
      if (focus) document.getElementById(focus)?.focus({ preventScroll: true });
      if (content) restoreScroll(content, scroll.current);
    });
  }
  function cancelFocused() {
    if (snapshot) setDraft(snapshot);
    setVariantInput(undefined);
    setReadingInput(undefined);
    setPackInput(false);
    back(`${id}-${view}`);
  }

  function removeMeaningConfirmed(key: string) {
    const effects = meaningRemoval(draft, key, sentences);
    const sense = draft.senses.find((item) => item.key === key);
    if (!sense) return;
    if (!effects.answers.length && !effects.sentences)
      return update(removeMeaning(draft, key), 'meanings');
    void confirm({
      title: `Remove “${sense.meaning}”?`,
      message: [
        effects.answers.length
          ? `${effects.answers.map((a) => `“${a}”`).join(', ')} ${effects.answers.length > 1 ? 'stay' : 'stays'} in Other accepted answers.`
          : '',
        effects.sentences
          ? `${effects.sentences === 1 ? 'One sentence uses' : `${effects.sentences} sentences use`} this meaning: sentence exercises skip ${effects.sentences === 1 ? 'it' : 'them'} until you link another meaning.`
          : '',
      ]
        .filter(Boolean)
        .join(' '),
      confirmLabel: 'Remove meaning',
      destructive: true,
      action: () => update(removeMeaning(draft, key), 'meanings'),
    });
  }

  /** Commit text left in an add field; false when it cannot be added (its message shows). */
  function commitPending(): WordDraft | undefined {
    let next = draft;
    for (const [text, add, close] of [
      [meaningInput, addMeanings, setMeaningInput],
      [answerInput, addAnswers, setAnswerInput],
    ] as const) {
      const values = (text ?? '')
        .split(/[\n;]/)
        .map((v) => v.trim())
        .filter(Boolean);
      if (!values.length) continue;
      const problem = values.map((value) => answerProblem(next, value)).find(Boolean);
      if (problem) {
        setError(problem);
        return undefined;
      }
      next = add(next, values);
      close(undefined);
    }
    setDraft(next);
    return next;
  }

  function persist(another = false, existing?: Word) {
    const next = commitPending();
    if (!next) return;
    let value: Word;
    try {
      value = wordFromDraft(next, original, {
        id: wordId,
        fresh: true,
        time: new Date().toISOString(),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid vocabulary.');
      return;
    }
    void run(async () => {
      if (busy) return;
      setBusy(true);
      try {
        if (adding && !existing && !candidates.length) {
          const found = await captureCandidates(value);
          if (found.length) {
            setCandidates(found);
            return;
          }
        }
        const saved = await db.transaction('rw', db.tables, async () => {
          for (const key of Object.keys(changes)) {
            const before = examples.find((e) => e.id === key);
            if (before && JSON.stringify(await db.examples.get(key)) !== JSON.stringify(before))
              throw new Error(
                'A sentence changed elsewhere. Close and reopen the editor before saving.',
              );
          }
          let result = value;
          if (adding)
            result = (await saveCapture(value, next.packIds, next.newPack, existing?.id)).word;
          else {
            if (next.newPack.trim()) {
              const found = await db.packs.where('name').equals(next.newPack.trim()).first();
              const created = found?.id ?? uid();
              if (!found)
                await db.packs.add({
                  id: created,
                  name: next.newPack.trim(),
                  description: '',
                  starter: false,
                  wordOrder: [value.id],
                });
              result = { ...value, packIds: [...new Set([...value.packIds, created])] };
            }
            await (save ?? (async () => undefined))(result, original);
          }
          const remap = (example: Example): Example =>
            result.id === wordId
              ? example
              : {
                  ...example,
                  vocabularyIds: [
                    ...new Set(example.vocabularyIds.map((v) => (v === wordId ? result.id : v))),
                  ],
                  ...(example.targetVocabularyId === wordId
                    ? { targetVocabularyId: result.id }
                    : {}),
                };
          for (const [key, change] of Object.entries(changes)) {
            const before = examples.find((e) => e.id === key);
            if (change) await db.examples.put(remap(change));
            else if (before) {
              const kept = detachSentence(before, wordId);
              if (kept) await db.examples.put(kept);
              else await db.examples.delete(key);
            }
          }
          if (Object.keys(changes).length) await refreshFutureQuestions();
          return result;
        });
        onSaved?.(saved, !!existing);
        if (adding) notify(existing ? 'Existing entry added to pack.' : 'Word saved.');
        if (another && onAnother) onAnother(saved.packIds);
        else onClose();
      } finally {
        setBusy(false);
      }
    });
  }

  // —— Sentence view: replaces the word view. ——
  if (sentenceView) {
    const current = sentences.find((e) => e.id === sentenceView);
    return (
      <div ref={anchor} className="editor-view">
        <SentenceEditor
          key={sentenceView}
          example={current}
          wordId={wordId}
          target={preview}
          nested
          dirty={dirty}
          onCancel={() => back(`${id}-sentence-${sentenceView}`)}
          onDone={(value) => {
            const before = examples.find((e) => e.id === value.id);
            setChanges((all) => {
              const rest = { ...all };
              if (before && JSON.stringify(before) === JSON.stringify(value)) delete rest[value.id];
              else rest[value.id] = value;
              return rest;
            });
            back(`${id}-sentence-${value.id}`);
          }}
          onDelete={
            current
              ? () => {
                  setChanges((all) => {
                    const rest = { ...all };
                    if (examples.some((e) => e.id === current.id)) rest[current.id] = null;
                    else delete rest[current.id];
                    return rest;
                  });
                  back();
                }
              : undefined
          }
        />
      </div>
    );
  }

  const focusedActions = (
    <>
      <Button type="button" variant="secondary" onClick={cancelFocused}>
        Cancel
      </Button>
      <Button
        type="button"
        onClick={() => {
          for (const [text, field, set] of [
            [variantInput, 'variants', setVariantInput],
            [readingInput, 'readings', setReadingInput],
          ] as const) {
            const values = (text ?? '')
              .split(/[\n;]/)
              .map((v) => v.trim())
              .filter(Boolean);
            if (values.length)
              setDraft((d) => ({ ...d, [field]: [...new Set([...d[field], ...values])] }));
            set(undefined);
          }
          setPackInput(false);
          back(`${id}-${view}`);
        }}
      >
        Done
      </Button>
    </>
  );

  if (view === 'packs') {
    return (
      <div ref={anchor} className="editor-view">
        <EditorFrame actions={focusedActions}>
          {packs.length ? (
            <fieldset className="pack-checks">
              <legend className="field-label">Packs</legend>
              {packs.map((pack) => (
                <label key={pack.id} className="check-line">
                  <input
                    type="checkbox"
                    checked={draft.packIds.includes(pack.id)}
                    onChange={(event) =>
                      update({
                        ...draft,
                        packIds: event.target.checked
                          ? [...draft.packIds, pack.id]
                          : draft.packIds.filter((item) => item !== pack.id),
                      })
                    }
                  />
                  {pack.name}
                </label>
              ))}
            </fieldset>
          ) : (
            <p className="muted field-hint">
              Optional. Words without a pack are practiced with All vocabulary.
            </p>
          )}
          {packInput || draft.newPack ? (
            <Field label="New pack name">
              <input
                autoFocus
                value={draft.newPack}
                onChange={(event) => update({ ...draft, newPack: event.target.value })}
              />
            </Field>
          ) : (
            <Button
              type="button"
              variant="ghost"
              className="chip-add-text"
              onClick={() => setPackInput(true)}
            >
              <Plus size={16} /> Create new pack
            </Button>
          )}
          {confirmation}
        </EditorFrame>
      </div>
    );
  }

  if (view === 'spellings')
    return (
      <div ref={anchor} className="editor-view">
        <EditorFrame actions={focusedActions}>
          <ChipList
            id={`${id}-variants`}
            label="Accepted Japanese variants"
            lang="ja"
            items={draft.variants.map((value) => ({ key: value, label: value }))}
            addLabel="Add variant"
            inputLabel="Accepted Japanese variant"
            pending={variantInput}
            onPending={setVariantInput}
            onAdd={(values) => {
              const fresh = values.filter(
                (v) => !draft.variants.includes(v) && v !== draft.japanese,
              );
              if (!fresh.length) return 'Already accepted.';
              update({ ...draft, variants: [...draft.variants, ...fresh] });
            }}
            onEdit={(key, value) => {
              update({
                ...draft,
                variants: [...new Set(draft.variants.map((v) => (v === key ? value : v)))],
              });
              return undefined;
            }}
            onRemove={(key) =>
              update({ ...draft, variants: draft.variants.filter((v) => v !== key) })
            }
          />
          <ChipList
            id={`${id}-readings`}
            label="Alternate readings"
            lang="ja"
            items={draft.readings.map((value) => ({ key: value, label: value }))}
            addLabel="Add reading"
            inputLabel="Alternate reading"
            pending={readingInput}
            onPending={setReadingInput}
            onAdd={(values) => {
              const fresh = values.filter(
                (v) => !draft.readings.includes(v) && v !== draft.reading,
              );
              if (!fresh.length) return 'Already accepted.';
              update({ ...draft, readings: [...draft.readings, ...fresh] }, 'reading');
            }}
            onEdit={(key, value) => {
              update(
                {
                  ...draft,
                  readings: [...new Set(draft.readings.map((v) => (v === key ? value : v)))],
                },
                'reading',
              );
              return undefined;
            }}
            onRemove={(key) =>
              update({ ...draft, readings: draft.readings.filter((v) => v !== key) }, 'reading')
            }
          />
        </EditorFrame>
      </div>
    );

  if (view === 'notes')
    return (
      <div ref={anchor} className="editor-view">
        <EditorFrame actions={focusedActions}>
          <Field label="Notes">
            <textarea
              rows={3}
              value={draft.notes}
              onChange={(event) => update({ ...draft, notes: event.target.value })}
            />
          </Field>
          <TagEditor
            value={draft.tags}
            onChange={(tags) => update({ ...draft, tags })}
            options={listTags(words, settings.vocabularyTags).map(({ name }) => name)}
          />
          <Field label="Source">
            <input
              value={draft.source}
              onChange={(event) => update({ ...draft, source: event.target.value })}
            />
          </Field>
        </EditorFrame>
      </div>
    );

  // —— Duplicate check before adding (Add word). ——
  if (candidates.length)
    return (
      <div ref={anchor} className="editor-view">
        <EditorFrame
          actions={
            <Button type="button" variant="secondary" onClick={() => setCandidates([])}>
              Back to form
            </Button>
          }
        >
          <div className="stack" role="status">
            <p>Matching written form and reading. Choose the intended sense.</p>
            {candidates.map((w) => (
              <div key={w.id} className="stack candidate">
                <p>
                  {w.japanese} · {w.reading} · {w.meanings.join(' / ')} ·{' '}
                  {w.archived ? 'Archived' : 'Active'}
                </p>
                <div className="inline">
                  <Button type="button" disabled={busy} onClick={() => persist(false, w)}>
                    {w.archived ? 'Restore & add to pack' : 'Use existing entry'}
                  </Button>
                  {onEditExisting && (
                    <Button type="button" variant="ghost" onClick={() => onEditExisting(w)}>
                      Edit existing entry
                    </Button>
                  )}
                </div>
              </div>
            ))}
            <Button type="button" variant="secondary" disabled={busy} onClick={() => persist()}>
              Create separate entry
            </Button>
          </div>
        </EditorFrame>
      </div>
    );

  const packNames = draft.packIds
    .map((pid) => packs.find((pack) => pack.id === pid)?.name)
    .filter(Boolean) as string[];
  const packSummary = [...packNames, ...(draft.newPack.trim() ? [draft.newPack.trim()] : [])];
  const others = acceptedList(draft);
  const row = (
    key: Exclude<View, 'word' | { sentence: string }>,
    icon: ReactNode,
    label: string,
    summary: string,
  ) => (
    <button type="button" id={`${id}-${key}`} className="editor-row" onClick={() => open(key)}>
      {icon}
      <span className="editor-row-label">{label}</span>
      <span className="editor-row-summary">{summary}</span>
      <ChevronRight size={18} aria-hidden />
    </button>
  );
  return (
    <div ref={anchor} className="editor-view">
      <EditorFrame
        onEditing={(element) => setEditing(editFocusOf(element))}
        preview={
          chrome.previewOpen &&
          (entries.length ? (
            <QuestionPreview
              entries={entries}
              selected={temporary ?? exercise}
              highlight={highlight}
              onMissing={showEdited}
              onSelect={(value) => {
                chosen.current = true;
                setTemporary(undefined);
                setExercise(value);
              }}
              onAcceptAnswer={(answer) => update(addAnswers(draft, [answer]), 'answers')}
              onReturn={() => chrome.setPreviewOpen(false)}
            />
          ) : (
            <section className="editor-preview" aria-label="Preview">
              <Button
                type="button"
                variant="ghost"
                className="preview-return"
                onClick={() => chrome.setPreviewOpen(false)}
              >
                Back to editing
              </Button>
              <p className="muted">Add the Japanese, its reading and a meaning to preview it.</p>
            </section>
          ))
        }
        actions={
          <>
            {original && (
              <PracticeAction
                word={original}
                packId={packId}
                disabled={dirty}
                onExcluded={onClose}
                onIncluded={() =>
                  void db.words.get(original.id).then((fresh) => {
                    if (!fresh) return;
                    const reset = draftFromWord(fresh);
                    setOriginal(fresh);
                    setInitial(reset);
                    setDraft(reset);
                  })
                }
              />
            )}
            <Button type="button" variant="secondary" onClick={chrome.close}>
              Cancel
            </Button>
            {adding && onAnother && (
              <Button
                type="button"
                variant="secondary"
                disabled={busy}
                onClick={() => persist(true)}
              >
                Save and add another
              </Button>
            )}
            <Button type="button" disabled={busy} onClick={() => persist()}>
              {adding ? 'Add word' : 'Save changes'}
            </Button>
          </>
        }
      >
        <div className="editor-pair">
          <Field label="Japanese">
            <input
              lang="ja"
              data-edit="japanese"
              autoFocus={adding}
              value={draft.japanese}
              autoComplete="off"
              onChange={(event) => update({ ...draft, japanese: event.target.value })}
            />
          </Field>
          <div className="field">
            <label htmlFor={`${id}-reading`}>Reading</label>
            <JapaneseInput
              id={`${id}-reading`}
              data-edit="reading"
              inputRef={readingRef}
              showToggle={false}
              onToggle={() => {}}
              enabled={settings.kanaInput?.reading ?? true}
              value={draft.reading}
              onValueChange={(value) => update({ ...draft, reading: value }, 'reading')}
              onBlur={() =>
                update({
                  ...draft,
                  reading: finalizeKana(draft.reading, settings.kanaInput?.reading ?? true),
                })
              }
              autoComplete="off"
              lang="ja"
            />
          </div>
        </div>
        <ChipList
          id={`${id}-meanings`}
          edit="meaning"
          label="English meanings"
          items={draft.senses.map((sense) => ({ key: sense.key, label: sense.meaning }))}
          addLabel="Add meaning"
          inputLabel="New meaning"
          pending={meaningInput}
          onPending={setMeaningInput}
          onAdd={(values) => {
            const problem = values.map((value) => answerProblem(draft, value)).find(Boolean);
            if (problem) return problem;
            update(addMeanings(draft, values), 'meanings');
          }}
          onEdit={(key, value) => {
            const sense = draft.senses.find((item) => item.key === key);
            const problem = answerProblem(draft, value, sense?.meaning);
            if (problem) return problem;
            update(renameMeaning(draft, key, value), 'meanings');
          }}
          onRemove={removeMeaningConfirmed}
          editExtra={(key, commit) =>
            draft.senses[0]?.key !== key && (
              <Button
                type="button"
                variant="ghost"
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => {
                  if (!commit()) return;
                  setDraft((current) => makeFirst(current, key));
                  if (!chosen.current) setExercise(fieldExercise.meanings);
                }}
              >
                Make first
              </Button>
            )
          }
        />
        <ChipList
          id={`${id}-answers`}
          edit="answer"
          label="Other accepted answers"
          emptyAdd
          items={others.map((value) => ({ key: value, label: value }))}
          addLabel="Add accepted answer"
          inputLabel="Accepted answer"
          pending={answerInput}
          onPending={setAnswerInput}
          onAdd={(values) => {
            const problem = values.map((value) => answerProblem(draft, value)).find(Boolean);
            if (problem) return problem;
            update(addAnswers(draft, values), 'answers');
          }}
          onEdit={(key, value) => {
            const problem = answerProblem(draft, value, key);
            if (problem) return problem;
            update(editAnswer(draft, key, value), 'answers');
          }}
          onRemove={(key) => update(removeAnswer(draft, key), 'answers')}
        />
        <section className="editor-sentences" aria-labelledby={`${id}-sentences`}>
          <div className="field-heading">
            <span className="field-label" id={`${id}-sentences`}>
              {sentences.length > 1 ? 'Example sentences' : 'Example sentence'}
            </span>
            <Button
              type="button"
              variant="ghost"
              className="link-button"
              disabled={!preview}
              onClick={() => open({ sentence: `new-${uid()}` })}
            >
              <Plus size={16} /> Add sentence
            </Button>
          </div>
          {sentences.map((example) => (
            <div key={example.id} className="sentence-row">
              <button
                type="button"
                id={`${id}-sentence-${example.id}`}
                className="sentence-row-main"
                aria-label={`Edit sentence ${example.japanese}`}
                onClick={() => open({ sentence: example.id })}
              >
                <span className="sentence-row-text">
                  <span lang="ja" className="sentence-row-japanese">
                    <Practiced example={example} word={preview ?? original} />
                  </span>
                  <span className="sentence-row-translation">{example.translation}</span>
                </span>
                <Pencil size={16} aria-hidden className="sentence-row-pencil" />
              </button>
              <PronunciationButton text={example.japanese} label="Pronounce sentence" />
            </div>
          ))}
          {!preview && !sentences.length && (
            <p className="muted field-hint">Add the Japanese, its reading and a meaning first.</p>
          )}
        </section>
        <div className="editor-rows">
          {row(
            'packs',
            <Layers size={18} aria-hidden />,
            'Packs & practice',
            packSummary.length ? packSummary.join(', ') : 'No pack',
          )}
          {row(
            'spellings',
            <Type size={18} aria-hidden />,
            'Other spellings & readings',
            [...draft.variants, ...draft.readings].join(', '),
          )}
          {row(
            'notes',
            <NotebookPen size={18} aria-hidden />,
            'Notes, tags & source',
            [draft.notes.trim() && 'Note', draft.tags.join(', '), draft.source.trim()]
              .filter(Boolean)
              .join(' · '),
          )}
        </div>
        {dirty && original && practiceAction(original, packs, exclusions, packId) && (
          <p className="muted field-hint">Save or cancel your changes to change practice.</p>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {confirmation}
      </EditorFrame>
    </div>
  );
}

/** A sentence with its practiced text accented: the blank, or the word as it appears. */
function Practiced({ example, word }: { example: Example; word?: Word }) {
  const blank = (example.segments ?? []).some((s) => s.blank);
  if (blank)
    return (
      <>
        {(example.segments ?? []).map((part, i) =>
          part.blank ? (
            <mark key={i} className="practiced">
              {part.text}
            </mark>
          ) : (
            <span key={i}>{part.text}</span>
          ),
        )}
      </>
    );
  const surface = example.targetSurface ?? word?.japanese ?? '';
  const at = surface ? example.japanese.indexOf(surface) : -1;
  if (at < 0) return <>{example.japanese}</>;
  return (
    <>
      {example.japanese.slice(0, at)}
      <mark className="practiced">{surface}</mark>
      {example.japanese.slice(at + surface.length)}
    </>
  );
}
