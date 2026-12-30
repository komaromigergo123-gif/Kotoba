import { exampleFor } from '../practice/wordExample';
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronRight, Layers, NotebookPen, Pencil, Plus, Type } from 'lucide-react';
import { useApp } from '../app/context';
import { Button, Field } from './ui';
import { useConfirm } from './ConfirmDialog';
import { ChipList } from './ChipList';
import { EditorFrame, EditorWindow, restoreScroll, useEditorChrome } from './EditorWindow';
import { JapaneseInput, finalizeKana } from './JapaneseInput';
import { FeedbackPreview, QuestionPreview } from './QuestionPreview';
import { NoteField, SentenceEditor } from './SentenceEditor';
import {
  fieldExercise,
  highlightExercises,
  wordPreviews,
  type EditedField,
  type PreviewId,
  type PreviewNeed,
} from './previews';
import { editFocusOf, pulse, type EditFocus, type EditTarget } from './editHighlight';
import { detachSentence } from './sentenceDraft';
import { clearEditorDraft, readEditorDraft, writeEditorDraft } from './editorDrafts';
import { DraftNotice } from './DraftNotice';
import { DuplicateComparison, type DuplicateChoice } from './DuplicateComparison';
import { useReadingSuggestion } from './useReadingSuggestion';
import {
  acceptedList,
  addAnswers,
  addMeanings,
  answerProblem,
  draftFromWord,
  editAnswer,
  hintProblem,
  setHint,
  entries as splitEntries,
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
import { useLiveQuery } from 'dexie-react-hooks';
import { PROMPT_HINT_LIMIT } from '../domain/meanings';
import { packLabels } from '../domain/packLabels';
import { captureCandidates, findPackByName, saveCapture } from '../capture/service';
import { db } from '../db/database';
import { uid, type Example, type Word } from '../domain/models';

type View =
  | 'word'
  | 'packs'
  | 'spellings'
  | 'notes'
  | { sentence: string; cue?: PreviewNeed; exercise?: PreviewId };

/** What is typed but not saved, kept in this tab for a reload (v0.17.0). */
interface WordJournal {
  /** The new word's ID, which its new sentences refer to. */
  wordId: string;
  draft: WordDraft;
  changes: Record<string, Example | null>;
  meaningInput?: string;
  answerInput?: string;
  variantInput?: string;
  readingInput?: string;
}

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
  const folders = useLiveQuery(() => db.folders.toArray(), []) ?? [];
  // Packs may share a name: they are told apart by their folder (v0.17.0).
  const packNamesById = packLabels(packs, folders);
  const id = useId();
  const [original, setOriginal] = useState(initialWord);
  const adding = !original;
  // Unsaved changes of this tab, restored after a reload (v0.17.0).
  const journalKey = `word:${original?.id ?? 'new'}`;
  const journalBase = original ? JSON.stringify(original) : '';
  const [saved, setSaved] = useState(() => readEditorDraft<WordJournal>(journalKey));
  const restored = saved?.base === journalBase ? saved.value : undefined;
  const [newId] = useState(() => (adding && restored?.wordId) || uid());
  const wordId = original?.id ?? newId;
  const defaultPacks = () => {
    if (packId !== undefined) return packId ? [packId] : [];
    const last = settings.lastCapturePackId;
    return last && packs.some((pack) => pack.id === last) ? [last] : [];
  };
  const [initial, setInitial] = useState(() => draftFromWord(original, defaultPacks()));
  const [draft, setDraft] = useState<WordDraft>(restored?.draft ?? initial);
  // Sentence changes kept with the draft: a value replaces or adds, null removes.
  const [changes, setChanges] = useState<Record<string, Example | null>>(restored?.changes ?? {});
  const [view, setView] = useState<View>('word');
  const [snapshot, setSnapshot] = useState<WordDraft>();
  const [meaningInput, setMeaningInput] = useState<string | undefined>(
    restored?.meaningInput ?? (adding && !restored?.draft.senses.length ? '' : undefined),
  );
  const [answerInput, setAnswerInput] = useState(restored?.answerInput);
  const [variantInput, setVariantInput] = useState(restored?.variantInput);
  const [readingInput, setReadingInput] = useState(restored?.readingInput);
  const [packInput, setPackInput] = useState(false);
  // A chip being edited, before it is committed (v0.16.9): the preview shows it already.
  const [chipEdit, setChipEdit] = useState<{ key: string; value: string }>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [candidates, setCandidates] = useState<{ typed: Word; found: Word[] }>();
  // The sentence need a preview led to, named beside Add sentence until it is used (v0.17.0).
  const [cueSentence, setCueSentence] = useState(false);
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
  // Unsaved changes, with text not added yet and a chip being edited (v0.17.0, 35A).
  const chipChanged =
    !!chipEdit &&
    chipEdit.value.trim() !==
      (draft.senses.find((sense) => sense.key === chipEdit.key)?.meaning ?? chipEdit.key);
  const viewPending = !!variantInput?.trim() || !!readingInput?.trim() || chipChanged;
  const pending = viewPending || !!meaningInput?.trim() || !!answerInput?.trim();
  const dirty =
    JSON.stringify(draft) !== JSON.stringify(initial) || !!Object.keys(changes).length || pending;
  // A focused view's own changes, lost if it is cancelled.
  const viewDirty =
    !!snapshot && (JSON.stringify(draft) !== JSON.stringify(snapshot) || viewPending);
  const update = (next: WordDraft, field?: EditedField) => {
    setDraft(next);
    setError('');
    if (field && !chosen.current) setExercise(fieldExercise[field]);
  };
  // —— Live draft (v0.16.9): text typed but not yet added and chip edits not yet committed are
  // previewed; the draft itself changes only on Enter, Add, Done or Save. ——
  const live = useMemo(
    () => liveDraft(draft, { meaningInput, answerInput, variantInput, readingInput, chipEdit }),
    [draft, meaningInput, answerInput, variantInput, readingInput, chipEdit],
  );
  const journal = JSON.stringify({
    wordId,
    draft: chipChanged ? live : draft,
    changes,
    // The live draft already holds what is typed in the lists.
    ...(chipChanged
      ? {}
      : Object.fromEntries(
          Object.entries({ meaningInput, answerInput, variantInput, readingInput }).filter(
            ([, text]) => text?.trim(),
          ),
        )),
  } satisfies WordJournal);
  // A draft kept from another version of the word stays until the learner decides.
  const outdated = !!saved && !restored;
  useEffect(() => {
    if (outdated) return;
    if (dirty) writeEditorDraft(journalKey, journalBase, JSON.parse(journal));
    else clearEditorDraft(journalKey);
  }, [dirty, journal, outdated, journalKey]);
  function resetTo(value: WordJournal | undefined) {
    setDraft(value?.draft ?? initial);
    setChanges(value?.changes ?? {});
    setMeaningInput(
      value?.meaningInput ?? (adding && !value?.draft.senses.length ? '' : undefined),
    );
    setAnswerInput(value?.answerInput);
    setVariantInput(value?.variantInput);
    setReadingInput(value?.readingInput);
    setChipEdit(undefined);
    setSaved(undefined);
    setError('');
  }
  const forget = () => clearEditorDraft(journalKey);
  const preview = useMemo(() => {
    try {
      return wordFromDraft(draft, original, { id: wordId });
    } catch {
      return undefined;
    }
  }, [draft, original, wordId]);
  const livePreview = useMemo(() => {
    if (live === draft) return preview;
    try {
      return wordFromDraft(live, original, { id: wordId });
    } catch {
      return preview;
    }
  }, [live, draft, preview, original, wordId]);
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
  const feedbackExample = livePreview ? exampleFor(livePreview, library) : undefined;
  const sentenceView = typeof view === 'object' ? view.sentence : undefined;
  // After answering shows from focusing the note until another field is focused (v0.16.9).
  const [noteEditing, setNoteEditing] = useState(false);
  /** The focused field (v0.16.8); focusing another field ends the note's After answering. */
  const focusField = (element: Element | null) => {
    const focus = editFocusOf(element);
    setEditing(focus);
    if (element && focus?.field !== 'hide-note') setNoteEditing(focus?.field === 'word-note');
  };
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
    // Spellings and readings show in exercises; the note shows After answering while edited.
    preview: !candidates && (view === 'word' || view === 'spellings'),
    wide: view === 'notes' && noteEditing,
    back: focused ? leaveFocused : candidates ? () => setCandidates(undefined) : undefined,
    dirty,
    discard: forget,
    active: !sentenceView,
  });
  // Every exercise is generated from the draft only while the preview is open.
  // While a hint is edited, English prompts ask for its meaning.
  const hinted =
    editing?.field === 'prompt-hint'
      ? live.senses.find((sense) => sense.key === editing.key)
      : undefined;
  const entries = useMemo(
    () =>
      chrome.previewOpen && livePreview
        ? wordPreviews(livePreview, words, library, hinted?.meaning)
        : [],
    [chrome.previewOpen, livePreview, words, library, hinted?.meaning],
  );
  // A reading to accept for a new word (32A); never filled in by itself.
  const readingOffer = useReadingSuggestion(draft.japanese, adding && !draft.reading.trim());

  const highlight = ((): EditTarget | undefined => {
    if (!editing) return undefined;
    const edited = chipEdit?.key === editing.key ? chipEdit?.value.trim() : undefined;
    const last = (text?: string) => splitEntries(text ?? '').at(-1);
    const item = (field: EditTarget['field'], text?: string) =>
      text ? { field, text } : undefined;
    switch (editing.field) {
      case 'japanese':
        return item('japanese', draft.japanese.trim());
      case 'reading':
        // The reading field itself, or an alternate reading (pending or edited).
        if (editing.key === 'pending') return item('reading', last(readingInput));
        if (editing.key) return item('reading', edited || editing.key);
        return item('reading', draft.reading.trim());
      case 'variant':
        return editing.key === 'pending'
          ? item('variant', last(variantInput))
          : item('variant', edited || editing.key);
      case 'meaning': {
        if (editing.key === 'pending') return item('meaning', last(meaningInput));
        const sense = draft.senses.find((value) => value.key === editing.key);
        return item('meaning', edited || sense?.meaning.trim());
      }
      case 'answer':
        return editing.key === 'pending'
          ? item('answer', last(answerInput))
          : item('answer', edited || editing.key);
      case 'prompt-hint':
        return hinted?.hint?.trim() ? { field: 'prompt-hint' } : undefined;
      case 'word-note':
      case 'hide-note':
        return live.notes.trim() ? { field: 'word-note' } : undefined;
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
        !tried.current.ids.has(id) &&
        entries.some(
          (entry) =>
            entry.id === id && (entry.question || (id === 'after-answering' && !!livePreview)),
        ),
    );
    if (next) setTemporary(next === exercise ? undefined : next);
  }

  /**
   * Lead from a preview to what an exercise needs (v0.16.9): Add sentence, or the sentence's own
   * Fill in the blank or Customize choices, opened with the draft kept and a way back.
   */
  function guide(need: PreviewNeed, sentence?: string, wanted: PreviewId = exercise) {
    const narrow = window.matchMedia('(max-width: 880px)').matches;
    if (sentence) return open({ sentence, cue: need, exercise: wanted });
    if (narrow && chrome.previewOpen) chrome.setPreviewOpen(false);
    setCueSentence(true);
    window.setTimeout(
      () => {
        const add = anchor.current?.querySelector<HTMLElement>('.add-sentence');
        add?.focus({ preventScroll: true });
        pulse(add);
      },
      narrow ? 250 : 0,
    );
  }
  /** The note cue in After answering: show the note with its Hide note choice. */
  function findHideNote() {
    if (view !== 'notes') open('notes');
    window.setTimeout(() => {
      const control = anchor.current?.querySelector<HTMLElement>('.hide-note input');
      control?.focus({ preventScroll: true });
      pulse(control?.closest('.hide-note'));
    }, 250);
  }
  const hiddenNote = live.notes.trim() && live.notesHidden ? findHideNote : undefined;
  // Written with Hide note checked: the note shows here at once, never in practice (v0.17.0).
  const draftNote =
    noteEditing && hiddenNote
      ? { field: 'word-note' as const, text: live.notes.trim() }
      : undefined;
  const previewPanel = chrome.previewOpen && (
    <QuestionPreview
      entries={entries}
      word={livePreview}
      feedbackExample={feedbackExample}
      selected={temporary ?? exercise}
      highlight={highlight}
      hiddenNote={hiddenNote}
      onMissing={showEdited}
      editingField={editing?.field}
      onGuide={(need, sentence) => guide(need, sentence)}
      sentenceOf={(sentenceId) => library.find((example) => example.id === sentenceId)}
      onSelect={(value) => {
        chosen.current = true;
        setTemporary(undefined);
        setExercise(value);
        // One place to go: straight there. Several sentences are listed in the preview.
        const entry = entries.find((item) => item.id === value);
        if (entry?.needs && (entry.sentences?.length ?? 0) < 2)
          guide(entry.needs, entry.sentences?.[0], value);
      }}
      onAcceptAnswer={(answer) => update(addAnswers(draft, [answer]), 'answers')}
      onReturn={() => chrome.setPreviewOpen(false)}
    />
  );

  function open(next: View) {
    const content = anchor.current?.closest('.dialog-content');
    if (content) scroll.current = content.scrollTop;
    // Text still in an add field or a chip is kept with the draft; what a list refuses stays in
    // its field for the way back.
    const refused = (text?: string) =>
      splitEntries(text ?? '').some((value) => answerProblem(draft, value));
    setDraft(live);
    if (!refused(meaningInput)) setMeaningInput(undefined);
    if (!refused(answerInput)) setAnswerInput(undefined);
    if (next !== 'word' && typeof next === 'string') setSnapshot(live);
    setEditing(undefined);
    setNoteEditing(false);
    setChipEdit(undefined);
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
  /** Leave a focused view, asking before changes made in it are lost (v0.17.0). */
  function leaveFocused() {
    if (!viewDirty) return cancelFocused();
    void confirm({
      title: 'Discard changes?',
      message: 'Your changes on this screen are not kept.',
      confirmLabel: 'Discard changes',
      destructive: true,
    }).then((discard) => discard && cancelFocused());
  }
  function cancelFocused() {
    setChipEdit(undefined);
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

  /** The draft with the chip still being edited; undefined when its text is refused. */
  function commitChip(): WordDraft | undefined {
    if (!chipEdit || !chipChanged || !chipEdit.value.trim()) return draft;
    const next = liveDraft(draft, { chipEdit });
    if (next !== draft) return next;
    const label = draft.senses.find((sense) => sense.key === chipEdit.key)?.meaning ?? chipEdit.key;
    setError(answerProblem(draft, chipEdit.value.trim(), label) ?? `Finish editing “${label}”.`);
    return undefined;
  }

  /** Commit text left in an add field; false when it cannot be added (its message shows). */
  function commitPending(): WordDraft | undefined {
    const edited = commitChip();
    if (!edited) return undefined;
    let next = edited;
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

  function persist(another = false, choice?: DuplicateChoice, separate = false) {
    const existing = choice?.existing;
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
        if (adding && !existing && !separate) {
          const found = await captureCandidates(value);
          if (found.length) {
            setCandidates({ typed: value, found });
            return;
          }
        }
        const saved = await db.transaction('rw', db.library, async () => {
          for (const key of Object.keys(changes)) {
            const before = examples.find((e) => e.id === key);
            if (before && JSON.stringify(await db.examples.get(key)) !== JSON.stringify(before))
              throw new Error(
                'A sentence changed elsewhere. Close and reopen the editor before saving.',
              );
          }
          let result = value;
          if (adding)
            result = (
              await saveCapture(
                value,
                next.packIds,
                next.newPack,
                existing?.id,
                choice && { compared: choice.existing, merged: choice.merged },
              )
            ).word;
          else {
            if (next.newPack.trim()) {
              const found = await findPackByName(next.newPack);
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
            // Only the sentences chosen in the comparison go to an existing entry (52A).
            if (change && choice && !choice.sentences.includes(change.id)) continue;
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
        forget();
        onSaved?.(saved, !!existing);
        if (adding) notify(existing ? 'Existing entry updated.' : 'Word saved.');
        if (another && onAnother) onAnother(saved.packIds);
        else onClose();
      } finally {
        setBusy(false);
      }
    });
  }

  /** Open the existing entry instead: what was typed for the new one is given up only on confirm. */
  function editExisting(existing: Word) {
    void confirm({
      title: 'Edit the existing entry instead?',
      message: 'What you typed for the new word is not kept.',
      confirmLabel: 'Edit existing entry',
      destructive: true,
    }).then((ok) => {
      if (!ok) return;
      forget();
      onEditExisting?.(existing);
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
          initialPreview={
            typeof view === 'object' && view.cue
              ? view.exercise === 'sentence-choice' || view.cue === 'choices'
                ? 'sentence-choice'
                : 'sentence-completion'
              : undefined
          }
          initialCue={typeof view === 'object' ? view.cue : undefined}
          nested
          dirty={dirty}
          onDiscard={forget}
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
      <Button type="button" variant="secondary" onClick={leaveFocused}>
        Cancel
      </Button>
      <Button
        type="button"
        onClick={() => {
          const edited = commitChip();
          if (!edited) return;
          setDraft(edited);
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
                  {packNamesById.get(pack.id)}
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
        <EditorFrame actions={focusedActions} onEditing={focusField} preview={previewPanel}>
          <ChipList
            id={`${id}-variants`}
            edit="variant"
            onDraft={setChipEdit}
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
              if (!chosen.current) setExercise('word-building');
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
            edit="reading"
            onDraft={setChipEdit}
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
          {confirmation}
        </EditorFrame>
      </div>
    );

  if (view === 'notes')
    return (
      <div ref={anchor} className="editor-view">
        <EditorFrame
          actions={focusedActions}
          onEditing={focusField}
          previewKind="feedback"
          preview={
            noteEditing && (
              <FeedbackPreview
                word={livePreview}
                example={feedbackExample}
                contextual={false}
                reason={livePreview ? undefined : 'Add the Japanese, its reading and a meaning.'}
                highlight={highlight}
                hiddenNote={hiddenNote}
                draftNote={draftNote}
              />
            )
          }
        >
          <NoteField
            id={`${id}-word-note`}
            edit="word-note"
            label="Notes"
            hint="Add a tip about this word, such as how it differs from a similar word."
            divider={false}
            value={draft.notes}
            hidden={draft.notesHidden}
            onChange={(notes) => update({ ...draft, notes })}
            onHidden={(notesHidden) => {
              setNoteEditing(true);
              update({ ...draft, notesHidden });
            }}
          />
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
          {confirmation}
        </EditorFrame>
      </div>
    );

  // —— Duplicate check before adding (Add word): compare, then choose (v0.17.0, 52A). ——
  if (candidates)
    return (
      <div ref={anchor} className="editor-view">
        <EditorFrame
          actions={
            <>
              <Button type="button" variant="secondary" onClick={() => setCandidates(undefined)}>
                Back to form
              </Button>
              <Button
                type="button"
                variant="secondary"
                disabled={busy}
                onClick={() => persist(false, undefined, true)}
              >
                Create separate entry
              </Button>
            </>
          }
        >
          <p role="status">
            {candidates.found.length > 1
              ? 'These entries have the same written form and reading.'
              : 'An entry with the same written form and reading exists.'}{' '}
            Nothing saved in it is removed.
          </p>
          {candidates.found.map((existing) => (
            <DuplicateComparison
              key={existing.id}
              existing={existing}
              typed={candidates.typed}
              sentences={Object.values(changes).filter((value) => value !== null)}
              busy={busy}
              onUse={(choice) => persist(false, choice)}
              onEditExisting={onEditExisting && (() => editExisting(existing))}
            />
          ))}
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          {confirmation}
        </EditorFrame>
      </div>
    );

  const packNames = draft.packIds.map((pid) => packNamesById.get(pid)).filter(Boolean) as string[];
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
        onEditing={focusField}
        preview={
          chrome.previewOpen &&
          (entries.length ? (
            previewPanel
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
        {saved && (
          <DraftNotice
            subject="word"
            outdated={outdated}
            onKeep={() => (restored ? setSaved(undefined) : resetTo(saved.value))}
            onDiscard={() => {
              forget();
              resetTo(undefined);
            }}
          />
        )}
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
        {readingOffer && (
          <p className="reading-suggestion">
            Suggested reading: <span lang="ja">{readingOffer}</span>
            <Button
              type="button"
              variant="ghost"
              onClick={() => update({ ...draft, reading: readingOffer }, 'reading')}
            >
              Use reading
            </Button>
          </p>
        )}
        <ChipList
          id={`${id}-meanings`}
          edit="meaning"
          label="English meanings"
          items={draft.senses.map((sense) => ({
            key: sense.key,
            label: sense.meaning,
            note: sense.hint?.trim() ? 'hint' : undefined,
          }))}
          addLabel="Add meaning"
          inputLabel="New meaning"
          onDraft={setChipEdit}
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
          editExtra={(key, commit) => {
            const sense = draft.senses.find((item) => item.key === key);
            return (
              <>
                {draft.senses[0]?.key !== key && (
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
                )}
                <PromptHintField
                  value={sense?.hint ?? ''}
                  problem={hintProblem(draft, sense?.hint)}
                  onChange={(hint) => {
                    setDraft((current) => setHint(current, key, hint));
                    setError('');
                  }}
                  onDone={commit}
                />
              </>
            );
          }}
        />
        <ChipList
          id={`${id}-answers`}
          edit="answer"
          label="Other accepted answers"
          emptyAdd
          items={others.map((value) => ({ key: value, label: value }))}
          addLabel="Add accepted answer"
          inputLabel="Accepted answer"
          onDraft={setChipEdit}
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
              className="link-button add-sentence"
              // A typed first meaning counts before Enter or Add: opening keeps it with the draft.
              disabled={!livePreview}
              onClick={() => {
                setCueSentence(false);
                open({ sentence: `new-${uid()}` });
              }}
            >
              <Plus size={16} /> Add sentence
            </Button>
          </div>
          {cueSentence && !sentences.length && (
            <p className="edit-cue">Add a sentence to use this word in sentence exercises.</p>
          )}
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
            [
              draft.notes.trim() && (draft.notesHidden ? 'Note (hidden)' : 'Note'),
              draft.tags.join(', '),
              draft.source.trim(),
            ]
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

/**
 * A meaning's prompt hint (#26), shown while its chip is edited. It is part of the draft as it is
 * typed; Enter finishes, Escape puts back what the field held when it opened.
 */
function PromptHintField({
  value,
  problem,
  onChange,
  onDone,
}: {
  value: string;
  problem?: string;
  onChange: (value: string) => void;
  onDone: () => void;
}) {
  const [before] = useState(value);
  const id = useId();
  return (
    <div className="chip-hint">
      <label htmlFor={id}>Prompt hint</label>
      <input
        id={id}
        data-edit="prompt-hint"
        value={value}
        maxLength={PROMPT_HINT_LIMIT}
        placeholder="Shown when this meaning is the prompt"
        autoComplete="off"
        aria-invalid={!!problem || undefined}
        aria-describedby={problem && `${id}-problem`}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
          if (event.key !== 'Enter' && event.key !== 'Escape') return;
          event.preventDefault();
          if (event.key === 'Escape') onChange(before);
          onDone();
        }}
      />
      {problem && (
        <p className="error" id={`${id}-problem`} role="alert">
          {problem}
        </p>
      )}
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

/**
 * The draft with what is typed but not yet added, and a chip edit not yet committed (v0.16.9),
 * for the preview only. Values a list would refuse are left out.
 */
export function liveDraft(
  draft: WordDraft,
  pending: {
    meaningInput?: string;
    answerInput?: string;
    variantInput?: string;
    readingInput?: string;
    chipEdit?: { key: string; value: string };
  },
): WordDraft {
  let next = draft;
  const { chipEdit } = pending;
  const value = chipEdit?.value.trim();
  if (chipEdit && value) {
    const sense = next.senses.find((item) => item.key === chipEdit.key);
    if (sense && !answerProblem(next, value, sense.meaning))
      next = renameMeaning(next, chipEdit.key, value);
    else if (acceptedList(next).includes(chipEdit.key) && !answerProblem(next, value, chipEdit.key))
      next = editAnswer(next, chipEdit.key, value);
    else if (next.variants.includes(chipEdit.key))
      next = {
        ...next,
        variants: [...new Set(next.variants.map((v) => (v === chipEdit.key ? value : v)))],
      };
    else if (next.readings.includes(chipEdit.key))
      next = {
        ...next,
        readings: [...new Set(next.readings.map((v) => (v === chipEdit.key ? value : v)))],
      };
  }
  const typed = (text?: string) => splitEntries(text ?? '');
  const meanings = typed(pending.meaningInput);
  if (meanings.length && !meanings.some((v) => answerProblem(next, v)))
    next = addMeanings(next, meanings);
  const answers = typed(pending.answerInput);
  if (answers.length && !answers.some((v) => answerProblem(next, v)))
    next = addAnswers(next, answers);
  const variants = typed(pending.variantInput).filter(
    (v) => !next.variants.includes(v) && v !== next.japanese,
  );
  if (variants.length) next = { ...next, variants: [...next.variants, ...variants] };
  const readings = typed(pending.readingInput).filter(
    (v) => !next.readings.includes(v) && v !== next.reading,
  );
  if (readings.length) next = { ...next, readings: [...next.readings, ...readings] };
  return next;
}
