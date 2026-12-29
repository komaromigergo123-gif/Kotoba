import { sentenceForm } from '../practice/conjugation';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { clearEditorDraft, readEditorDraft, writeEditorDraft } from './editorDrafts';
import { DraftNotice } from './DraftNotice';
import { KanaSuggestion } from './KanaSuggestion';
import { missingKana as lacksKana, suggestKana } from '../domain/kanaSuggestion';
import { useApp } from '../app/context';
import { Button, Field } from './ui';
import { useConfirm } from './ConfirmDialog';
import { ChipList, type ChipItem } from './ChipList';
import { EditorFrame, EditorWindow, useEditorChrome } from './EditorWindow';
import { db } from '../db/database';
import { refreshFutureQuestions } from '../practice/editing';
import { FeedbackPreview, QuestionPreview } from './QuestionPreview';
import { japanese as japaneseKey, type Example, type Word } from '../domain/models';
import { meaningsOf, unresolvedSense } from '../domain/meanings';
import {
  blankStart,
  detachSentence,
  draftFromExample,
  exactBlank,
  exampleFromDraft,
  followBlank,
  occurrences,
  placeBlank,
  sentenceShape,
  type SentenceDraft,
} from './sentenceDraft';
import {
  fieldExercise,
  highlightExercises,
  sentencePreviews,
  type PreviewId,
  type PreviewNeed,
} from './previews';
import { entries } from './wordDraft';
import { BLANK_GAP, editFocusOf, pulse, type EditFocus, type EditTarget } from './editHighlight';
import {
  pickerCharacters,
  pickerDrag,
  pickerSpan,
  pickerTap,
  spanOf,
  trimRange,
  type PickerState,
} from './blankPicker';

const lines = (s: string) =>
  s
    .split('\n')
    .map((v) => v.trim())
    .filter(Boolean);
const unique = (values: string[]) => [...new Set(values)];
const MAX_WRONG = 3;

/**
 * What is typed but not saved, kept in this tab for a reload (v0.17.0). */
interface SentenceJournal {
  draft: SentenceDraft;
  answerInput?: string;
  wrongInput?: string;
}

/**
 * The sentence editor (v0.16.7, owner issue #19; one screen since v0.16.9, issue #21): the whole
 * Japanese sentence, editable, with the blank highlighted in it, its translation, Fill in the
 * blank with its accepted answers and optional multiple choice, then the optional note with Hide
 * note. It replaces the word editor while open; `onDone` receives the sentence as it would be
 * stored (lossless, `sentenceDraft.ts`).
 */
export function SentenceEditor({
  example,
  wordId,
  target: draftTarget,
  doneLabel = 'Done',
  dirty = false,
  nested = false,
  onDone,
  onCancel,
  onDelete,
  onDiscard,
  initialPreview,
  initialCue,
}: {
  /** The sentence to edit (as stored, or as already changed in this editor). */
  example?: Example;
  wordId?: string;
  /** The word being edited, in its draft state (inside the word editor). */
  target?: Word;
  doneLabel?: string;
  /** Unsaved changes outside this view (the word editor's). */
  dirty?: boolean;
  /** Inside the word editor: Escape returns to it. */
  nested?: boolean;
  onDone: (value: Example) => unknown;
  onCancel: () => void;
  onDelete?: () => unknown;
  /** The whole window's changes were discarded (the word editor forgets its draft). */
  onDiscard?: () => void;
  initialPreview?: PreviewId;
  /** Opened from a word preview's guidance: cue this control once it is shown (v0.16.9). */
  initialCue?: PreviewNeed;
}) {
  const [stored] = useState(example);
  const [newId] = useState(() => crypto.randomUUID());
  const { words, examples } = useApp();
  const id = useId();
  const [confirm, confirmation] = useConfirm();
  const shape = sentenceShape(stored);
  const locked = shape.kind === 'protected';
  const library = useMemo(
    () => (draftTarget ? [draftTarget, ...words.filter((w) => w.id !== draftTarget.id)] : words),
    [draftTarget, words],
  );
  const [initial] = useState(() =>
    draftFromExample(
      stored,
      wordId,
      library.find((w) => w.id === (stored?.targetVocabularyId ?? wordId)),
    ),
  );
  // Unsaved changes of this tab, restored after a reload (v0.17.0).
  const journalKey = `sentence:${stored?.id ?? `new:${wordId ?? ''}`}`;
  const journalBase = stored ? JSON.stringify(stored) : '';
  const [saved, setSaved] = useState(() => readEditorDraft<SentenceJournal>(journalKey));
  const restored = saved?.base === journalBase ? saved.value : undefined;
  const [draft, setDraft] = useState<SentenceDraft>(restored?.draft ?? initial);
  const [choicesOpen, setChoicesOpen] = useState(
    !!lines(restored?.draft.distractors ?? initial.distractors).length || !!restored?.wrongInput,
  );
  // A new sentence preselects its only exact blank until the learner decides (v0.17.0, 32A).
  const [suggesting, setSuggesting] = useState(!stored && !restored);
  // A suggested kana answer declined for this blank (v0.17.0, 30A).
  const [declined, setDeclined] = useState('');
  // The control a preview led to, named beside it until it is used (v0.17.0).
  const [cue, setCue] = useState<PreviewNeed>();
  const [picking, setPicking] = useState(false);
  const [selection, setSelection] = useState<[number, number]>();
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [answerInput, setAnswerInput] = useState(restored?.answerInput);
  const [wrongInput, setWrongInput] = useState(restored?.wrongInput);
  // A chip being edited, before it is committed (v0.16.9): the preview shows it already.
  const [chipEdit, setChipEdit] = useState<{ key: string; value: string }>();
  const [exercise, setExercise] = useState<PreviewId>(initialPreview ?? 'example');
  // The blank being chosen in the picker, previewed live before Use selection (v0.16.8).
  const [picked, setPicked] = useState<[number, number]>();
  // The field being edited and a preview shown only while it is edited (v0.16.8).
  const [editing, setEditing] = useState<EditFocus>();
  const [temporary, setTemporary] = useState<PreviewId>();
  const tried = useRef<{ key: string; text?: string; ids: Set<PreviewId> }>({
    key: '',
    ids: new Set(),
  });
  // The need last cued (v0.16.9), so a cue is not repeated while typing.
  const cuedNeed = useRef('');
  const pointBack = useRef(false);
  const frame = useRef<HTMLDivElement>(null);
  const chosen = useRef(false);
  const target = library.find((w) => w.id === draft.targetId);
  const update = (patch: Partial<SentenceDraft>, field?: keyof typeof fieldExercise) => {
    setDraft((d) => ({ ...d, ...patch }));
    setError('');
    if (field && !chosen.current) setExercise(fieldExercise[field]);
  };
  const start = blankStart(draft);
  const build = (value: SentenceDraft) => {
    try {
      return exampleFromDraft(value, stored, { wordId, target, id: newId, initial });
    } catch (err) {
      return err instanceof Error ? err : new Error('Invalid sentence');
    }
  };
  const built = useMemo(() => build(draft), [JSON.stringify(draft), stored, wordId, target, newId]);
  const others = lines(draft.answers);
  const form = target && sentenceForm(target, draft.surface);
  const review = others.filter((answer) => form?.dictionary.includes(japaneseKey(answer, true)));
  const wrong = lines(draft.distractors);

  // —— Live draft (v0.16.9): text typed but not yet added, and chip edits not yet committed,
  // are previewed; nothing of it is stored until Enter, Add, Done or Save. ——
  const answerProblem = (values: string[]) =>
    values.filter((v) => v !== draft.surface && !others.includes(v)).length
      ? undefined
      : 'Already accepted.';
  /** An accepted answer in any spelling: never a wrong choice. */
  const isCorrect = (value: string) =>
    [
      draft.surface,
      ...others,
      ...(target && japaneseKey(draft.surface) === japaneseKey(target.japanese)
        ? [target.reading, ...target.readings, ...target.acceptedJapanese]
        : []),
    ].some((answer) => japaneseKey(answer, true) === japaneseKey(value, true));
  const wrongProblem = (values: string[], list = wrong) => {
    const fresh = values.filter((v) => !list.includes(v));
    if (!fresh.length) return 'Already a choice.';
    if (values.some(isCorrect)) return 'A wrong choice must differ from the accepted answers.';
    if (list.length + fresh.length > MAX_WRONG) return `Up to ${MAX_WRONG} wrong choices.`;
  };
  const live = ((): SentenceDraft => {
    let answers = others;
    let distractors = wrong;
    if (chipEdit?.key.startsWith('answer:') && chipEdit.value.trim()) {
      const from = chipEdit.key.slice('answer:'.length);
      answers = unique(answers.map((v) => (v === from ? chipEdit.value.trim() : v)));
    }
    if (chipEdit?.key.startsWith('wrong:') && chipEdit.value.trim()) {
      const from = chipEdit.key.slice('wrong:'.length);
      const value = chipEdit.value.trim();
      if (![draft.surface, ...answers].includes(value))
        distractors = unique(distractors.map((v) => (v === from ? value : v)));
    }
    const typed = entries(answerInput ?? '');
    if (typed.length && !answerProblem(typed))
      answers = unique([...answers, ...typed.filter((v) => v !== draft.surface)]);
    const choices = entries(wrongInput ?? '');
    if (choices.length && !wrongProblem(choices, distractors))
      distractors = unique([...distractors, ...choices]);
    if (answers === others && distractors === wrong) return draft;
    return { ...draft, answers: answers.join('\n'), distractors: distractors.join('\n') };
  })();
  const pendingLive = live !== draft;
  const liveBuilt = useMemo(
    () => (pendingLive ? build(live) : built),
    [built, pendingLive, JSON.stringify(live)],
  );
  // The preview follows the picker's range while it is open; the draft changes on Use selection.
  const pickedRange = picking && picked ? trimRange(draft.japanese, picked) : undefined;
  const previewDraft = pickedRange
    ? { ...live, ...placeBlank(draft.japanese, pickedRange[0], pickedRange[1]), practice: true }
    : live;
  const shownBuilt = useMemo(
    () => (pickedRange ? build(previewDraft) : liveBuilt),
    [liveBuilt, JSON.stringify(pickedRange), JSON.stringify(previewDraft)],
  );
  const changed =
    !stored || built instanceof Error || JSON.stringify(built) !== JSON.stringify(stored);
  const blankMissing = (d: SentenceDraft) => !locked && d.practice && blankStart(d) < 0;
  // After answering shows from focusing the note until another field is focused (v0.16.9), so a
  // tap on Save, Cancel or the preview never lands on a control that moved away.
  const [noteEditing, setNoteEditing] = useState(false);
  /** The focused field (v0.16.8); focusing another field ends the note's After answering. */
  const focusField = (element: Element | null) => {
    const focus = editFocusOf(element);
    setEditing(focus);
    if (element && focus?.field !== 'hide-note') setNoteEditing(focus?.field === 'note');
  };
  // —— Unsaved changes (v0.17.0, 35A): also text not added yet, a chip being edited and a blank
  // being chosen. Leaving this view asks first; the rest is kept in this tab for a reload. ——
  const chipChanged =
    !!chipEdit && chipEdit.value.trim() !== chipEdit.key.slice(chipEdit.key.indexOf(':') + 1);
  const viewDirty =
    (changed && JSON.stringify(draft) !== JSON.stringify(initial)) ||
    !!answerInput?.trim() ||
    !!wrongInput?.trim() ||
    chipChanged ||
    (picking && !!picked);
  const journal = JSON.stringify(
    // The live draft already holds what is typed in the lists.
    chipChanged
      ? { draft: live }
      : {
          draft,
          answerInput: answerInput?.trim() ? answerInput : undefined,
          wrongInput: wrongInput?.trim() ? wrongInput : undefined,
        },
  );
  // A draft kept from another version of the sentence stays until the learner decides.
  const outdated = saved && !restored;
  useEffect(() => {
    if (outdated) return;
    if (viewDirty) writeEditorDraft(journalKey, journalBase, JSON.parse(journal));
    else clearEditorDraft(journalKey);
  }, [viewDirty, journal, outdated]);
  function resetTo(value: SentenceJournal | undefined) {
    const next = value?.draft ?? initial;
    setDraft(next);
    setAnswerInput(value?.answerInput);
    setWrongInput(value?.wrongInput);
    setChoicesOpen(!!lines(next.distractors).length || !!value?.wrongInput);
    closePicker();
    setSaved(undefined);
    setError('');
  }
  /** Leave this view for the word editor, asking before changes made here are lost. */
  function leave() {
    if (!viewDirty) return onCancel();
    void confirm({
      title: 'Discard changes?',
      message: 'Your changes to this sentence are not kept.',
      confirmLabel: 'Discard changes',
      destructive: true,
    }).then((discard) => {
      if (!discard) return;
      clearEditorDraft(journalKey);
      onCancel();
    });
  }
  const chrome = useEditorChrome({
    title: stored ? 'Edit sentence' : 'Add sentence',
    preview: true,
    // While the note is edited with the preview closed, After answering shows beside it.
    wide: noteEditing,
    back: picking ? leavePicker : nested ? leave : undefined,
    dirty: dirty || viewDirty,
    discard: () => {
      clearEditorDraft(journalKey);
      onDiscard?.();
    },
  });
  const entryList = useMemo(
    () => sentencePreviews(target, library, shownBuilt, blankMissing(previewDraft), examples),
    [target, library, shownBuilt, blankMissing(previewDraft), examples],
  );
  /** No library word is a clearly different answer, so only the learner's own choices work. */
  const noAutomatic =
    entryList.find((entry) => entry.id === 'sentence-choice')?.needs === 'choices';
  const unresolved =
    !!stored?.meaningId &&
    draft.meaningId === stored.meaningId &&
    draft.targetId === stored.targetVocabularyId &&
    !!target &&
    unresolvedSense(target, stored);
  const repair =
    !locked &&
    !!stored?.meaningId &&
    draft.targetId === stored.targetVocabularyId &&
    !!target &&
    unresolvedSense(target, stored);
  const chooseWord =
    !locked && (!wordId || (!!stored?.targetVocabularyId && stored.targetVocabularyId !== wordId));
  const leading =
    !(stored?.segments ?? []).some((s) => s.blank) ||
    (stored?.segments ?? []).find((s) => s.blank)?.acceptedAnswers[0] ===
      (stored?.segments ?? []).find((s) => s.blank)?.text;
  const literal =
    !!target && !!draft.surface && japaneseKey(draft.surface) === japaneseKey(target.japanese);
  const missingKana =
    draft.practice && !!draft.surface && !(built instanceof Error) && lacksKana(built, target);
  const kanaOffer =
    missingKana && target && declined !== draft.surface
      ? suggestKana(draft.surface, target)
      : undefined;
  const correctChoice = leading || !others.length ? draft.surface : others[0];

  /** Move the blank to `[from, to)` of the current sentence. */
  function hideRange(from: number, to: number) {
    setSuggesting(false);
    const range = trimRange(draft.japanese, [from, to]);
    if (!range) return;
    update({ ...placeBlank(draft.japanese, range[0], range[1]), practice: true }, 'blank');
    closePicker();
    setSelection(undefined);
  }
  function openPicker() {
    setPicking(true);
    setPicked(undefined);
    setNotice('');
    // The blank exercise shows the range as it changes (unless the learner chose a preview).
    if (!chosen.current) setExercise(fieldExercise.blank);
  }
  /** Back from the picker: the previous blank stays, asking first when a new one was chosen. */
  function leavePicker() {
    if (!picked) return closePicker();
    void confirm({
      title: 'Discard this selection?',
      message: 'The blank stays as it was.',
      confirmLabel: 'Discard selection',
      destructive: true,
    }).then((discard) => discard && closePicker());
  }
  function closePicker() {
    setPicking(false);
    setPicked(undefined);
    setNotice('');
  }

  // —— Live highlights (v0.16.8) ——
  const shownStart = blankStart(previewDraft);
  const shownBlank: [number, number] | undefined =
    previewDraft.practice && shownStart >= 0
      ? [shownStart, shownStart + previewDraft.surface.length]
      : undefined;
  const typedLast = (text?: string) => entries(text ?? '').at(-1);
  const noteText = draft.explanation.trim();
  const highlight = ((): EditTarget | undefined => {
    if (!editing) return undefined;
    const edited = chipEdit?.key === editing.key ? chipEdit?.value.trim() : undefined;
    switch (editing.field) {
      case 'sentence':
        return draft.japanese.trim() ? { field: 'sentence' } : undefined;
      case 'translation':
        return draft.translation.trim() ? { field: 'translation' } : undefined;
      case 'blank':
        return shownBlank ? { field: 'blank', range: shownBlank } : undefined;
      case 'typed': {
        const value =
          editing.key === 'pending'
            ? typedLast(answerInput)
            : editing.key === 'surface'
              ? draft.surface
              : editing.key === 'reading'
                ? target?.reading
                : edited || editing.key?.slice('answer:'.length);
        return value ? { field: 'typed', text: value } : undefined;
      }
      case 'choice': {
        const value =
          editing.key === 'pending'
            ? typedLast(wrongInput)
            : editing.key === 'correct'
              ? correctChoice
              : edited || editing.key?.slice('wrong:'.length);
        return value ? { field: 'choice', text: value } : undefined;
      }
      case 'linked-meaning':
        return { field: 'linked-meaning' };
      case 'note':
        return noteText ? { field: 'note' } : undefined;
      case 'hide-note':
        return noteText ? { field: 'note' } : undefined;
      default:
        return undefined;
    }
  })();
  const editingKey = editing ? `${editing.field}:${editing.key ?? ''}` : '';
  if (tried.current.key !== editingKey) tried.current = { key: editingKey, ids: new Set() };
  useEffect(() => {
    // Editing the note shows After answering (v0.16.9); leaving it restores the preview.
    if (noteEditing && chrome.previewOpen) setTemporary('after-answering');
    else if (!editingKey || temporary === 'after-answering') setTemporary(undefined);
  }, [editingKey, noteEditing]);
  useEffect(() => {
    if (chrome.previewOpen) return;
    if (!frame.current?.querySelector('.editor-fields')?.contains(document.activeElement))
      setEditing(undefined);
  }, [chrome.previewOpen]);
  /** The shown exercise cannot show the edit: show the next one that can, while editing. */
  function showEdited() {
    if (!highlight) return;
    const text = JSON.stringify(highlight);
    tried.current.text ??= text;
    if (tried.current.text !== text && editing?.field !== 'blank') return;
    const shown = temporary ?? exercise;
    tried.current.ids.add(shown);
    const next = [exercise, ...(highlightExercises[highlight.field] ?? [])].find(
      (id) =>
        !tried.current.ids.has(id) &&
        entryList.some(
          (entry) =>
            entry.id === id &&
            (entry.question || id === 'example' || (id === 'after-answering' && !entry.reason)),
        ),
    );
    if (next) setTemporary(next === exercise ? undefined : next);
  }

  /**
   * Lead to the control an exercise needs (v0.16.8, extended in v0.16.9): Fill in the blank, the
   * blank picker, or the wrong choices, brought into view, named beside it and pulsed. Chosen by
   * the learner (`direct`, v0.17.0) it goes all the way: the picker opens, the wrong-choice field
   * expands, and the control takes focus.
   */
  function guide(need: PreviewNeed, direct = true) {
    const narrow = window.matchMedia('(max-width: 880px)').matches;
    if (narrow && chrome.previewOpen) chrome.setPreviewOpen(false);
    setCue(need);
    if (need === 'choices') pointBack.current = true;
    if (direct && need === 'choices') {
      setChoicesOpen(true);
      setWrongInput((value) => value ?? '');
    }
    if (direct && need === 'picker' && !picking) openPicker();
    // After the editor is shown again (phones) and its scroll restored.
    window.setTimeout(
      () => {
        const find = (selector: string) => frame.current?.querySelector<HTMLElement>(selector);
        const control =
          need === 'choices'
            ? (find('[data-edit="choice"] .chip-input') ??
              find('[data-edit="choice"] .chip-add button') ??
              find('.add-choices'))
            : need === 'picker'
              ? (find('.blank-picker') ?? find('.change-blank'))
              : find('.sentence-practice .switch');
        if (direct)
          (need === 'choices'
            ? control?.querySelector('input')
            : need === 'picker'
              ? control?.querySelector<HTMLElement>('.blank-character')
              : control
          )?.focus({ preventScroll: true });
        pulse(control);
      },
      narrow ? 250 : 0,
    );
  }
  const cued = (need: PreviewNeed) =>
    cue === need &&
    (need === 'choices' ? !wrong.length : need === 'blank' ? !draft.practice : start < 0);
  // Cue a need when it appears for the shown exercise: on opening, after the final wrong choice is
  // removed, after the blank is lost, and when the preview reopens on it. Never while its own
  // control is being typed in, and never repeated for the same need.
  const shownEntry = entryList.find((entry) => entry.id === (temporary ?? exercise));
  const committedNeed = pendingLive
    ? sentencePreviews(target, library, built, blankMissing(draft), examples).find(
        (entry) => entry.id === shownEntry?.id,
      )?.needs
    : shownEntry?.needs;
  const needKey = committedNeed ? `${shownEntry?.id}:${committedNeed}` : '';
  const firstCue = useRef(true);
  useEffect(() => {
    const narrow = window.matchMedia('(max-width: 880px)').matches;
    const first = firstCue.current;
    firstCue.current = false;
    if (first && initialCue) {
      cuedNeed.current = needKey;
      return guide(initialCue);
    }
    if (!needKey) {
      cuedNeed.current = '';
      return;
    }
    if (cuedNeed.current === needKey) return;
    // Phones show the preview instead of the editor: its guidance button leads back.
    if (narrow && chrome.previewOpen) return;
    // Wide screens with the preview closed: cued when it opens, unless the editor just opened.
    if (!narrow && !chrome.previewOpen && !first) return;
    cuedNeed.current = needKey;
    guide(committedNeed!, false);
  }, [needKey, chrome.previewOpen]);
  useEffect(() => {
    if (!chrome.previewOpen && !window.matchMedia('(max-width: 880px)').matches)
      cuedNeed.current = '';
  }, [chrome.previewOpen]);
  const wrongCount = wrong.length;
  const previousWrong = useRef(wrongCount);
  useEffect(() => {
    // The first wrong choice after the cue: on phones, point back to the updated preview.
    if (pointBack.current && previousWrong.current === 0 && wrongCount > 0) {
      pointBack.current = false;
      if (!chrome.previewOpen)
        pulse(frame.current?.closest('.dialog-content')?.querySelector('.preview-toggle'));
    }
    previousWrong.current = wrongCount;
  }, [wrongCount]);
  function editSentence(value: string) {
    const next = followBlank(draft.japanese, value, start, draft.surface.length);
    const patch: Partial<SentenceDraft> = { japanese: value };
    if (draft.surface && start >= 0 && next < 0) {
      patch.surface = '';
      patch.occurrence = -1;
      if (draft.practice && !suggesting) setNotice('The blank was edited. Choose the blank again.');
    } else if (draft.surface && next >= 0)
      patch.occurrence = occurrences(value, draft.surface).indexOf(next);
    if (suggesting) {
      const blank = exactBlank(target, value);
      Object.assign(patch, blank ?? { surface: '', occurrence: -1 }, { practice: !!blank });
    }
    update(patch, 'sentence');
    setSelection(undefined);
  }
  function togglePractice() {
    setSuggesting(false);
    if (draft.practice) return update({ practice: false }, 'sentence');
    if (draft.surface && start >= 0) return update({ practice: true }, 'blank');
    const blank = exactBlank(target, draft.japanese);
    if (blank) return update({ practice: true, ...blank }, 'blank');
    update({ practice: true, surface: '', occurrence: -1 }, 'blank');
    openPicker();
  }
  /** Commit text left in an add field; false keeps the view open with its message. */
  function commitPending() {
    if (answerInput?.trim() && addAnswers(lines(answerInput))) return false;
    if (wrongInput?.trim() && addWrong(lines(wrongInput))) return false;
    setAnswerInput(undefined);
    setWrongInput(undefined);
    return true;
  }
  function addAnswers(values: string[]) {
    const problem = answerProblem(values);
    if (problem) return problem;
    const fresh = values.filter((v) => v !== draft.surface && !others.includes(v));
    update({ answers: unique([...others, ...fresh]).join('\n') }, 'blank');
  }
  function addWrong(values: string[]) {
    const problem = wrongProblem(values);
    if (problem) return problem;
    update({ distractors: unique([...wrong, ...values]).join('\n') }, 'choices');
  }
  function done() {
    if (!commitPending()) return;
    if (chipChanged && chipEdit?.value.trim() && !pendingLive) {
      setError(`Finish editing “${chipEdit.key.slice(chipEdit.key.indexOf(':') + 1)}”.`);
      return;
    }
    if (picking && picked) {
      setError('Use the selected blank or cancel the selection first.');
      return;
    }
    const value = pendingLive ? liveBuilt : built;
    if (value instanceof Error) return setError(value.message);
    if (nested) clearEditorDraft(journalKey);
    void onDone(value);
  }
  /** The note cue in the preview: bring Hide note into view. */
  function findHideNote() {
    const narrow = window.matchMedia('(max-width: 880px)').matches;
    if (narrow && chrome.previewOpen) chrome.setPreviewOpen(false);
    window.setTimeout(
      () => {
        const control = frame.current?.querySelector<HTMLElement>('.hide-note input');
        control?.focus({ preventScroll: true });
        pulse(control?.closest('.hide-note'));
      },
      narrow ? 250 : 0,
    );
  }
  const senses = target ? meaningsOf(target).filter((sense) => sense.id) : [];
  const shownExample = shownBuilt instanceof Error ? undefined : shownBuilt;
  const hiddenNote = noteText && draft.explanationHidden ? findHideNote : undefined;
  // Written with Hide note checked: the note shows here at once, never in practice (v0.17.0).
  const draftNote =
    noteEditing && hiddenNote ? { field: 'note' as const, text: noteText } : undefined;

  return (
    <div ref={frame} className="editor-view">
      <EditorFrame
        onEditing={focusField}
        previewKind={chrome.previewOpen ? 'open' : 'feedback'}
        preview={
          chrome.previewOpen ? (
            <QuestionPreview
              entries={entryList}
              word={target}
              example={shownExample}
              selected={temporary ?? exercise}
              highlight={highlight}
              hiddenNote={hiddenNote}
              draftNote={draftNote}
              editingField={editing?.field}
              onMissing={showEdited}
              onGuide={(need) => guide(need)}
              onSelect={(value) => {
                chosen.current = true;
                setTemporary(undefined);
                setExercise(value);
                const need = entryList.find((entry) => entry.id === value)?.needs;
                if (need) {
                  cuedNeed.current = `${value}:${need}`;
                  guide(need);
                }
              }}
              onReturn={() => chrome.setPreviewOpen(false)}
            />
          ) : (
            noteEditing && (
              <FeedbackPreview
                word={target}
                example={shownExample}
                reason={shownBuilt instanceof Error ? shownBuilt.message : undefined}
                highlight={highlight}
                hiddenNote={hiddenNote}
                draftNote={draftNote}
              />
            )
          )
        }
        actions={
          <>
            {onDelete && stored && (
              <Button
                type="button"
                variant="ghost"
                className="editor-delete"
                onClick={() =>
                  void confirm({
                    ...(stored.vocabularyIds.length > 1 && wordId
                      ? {
                          title: 'Remove this sentence from this word?',
                          message: 'Other words keep it. Historical snapshots are preserved.',
                          confirmLabel: 'Remove sentence',
                        }
                      : {
                          title: 'Delete this sentence?',
                          message: 'Historical snapshots are preserved.',
                          confirmLabel: 'Delete sentence',
                        }),
                    destructive: true,
                    action: () => {
                      if (nested) clearEditorDraft(journalKey);
                      return onDelete();
                    },
                  })
                }
              >
                {stored.vocabularyIds.length > 1 && wordId ? 'Remove sentence' : 'Delete sentence'}
              </Button>
            )}
            <Button type="button" variant="secondary" onClick={nested ? leave : chrome.close}>
              Cancel
            </Button>
            <Button type="button" onClick={done}>
              {doneLabel}
            </Button>
          </>
        }
      >
        {saved && (
          <DraftNotice
            subject="sentence"
            outdated={!restored}
            onKeep={() => (restored ? setSaved(undefined) : resetTo(saved.value))}
            onDiscard={() => {
              clearEditorDraft(journalKey);
              resetTo(undefined);
            }}
          />
        )}
        {chooseWord && (
          <div className="editor-pair">
            <Field label="Find a word">
              <input value={search} onChange={(e) => setSearch(e.target.value)} />
            </Field>
            <Field label="Word practiced in this sentence">
              <select
                required
                value={draft.targetId}
                onChange={(e) => update({ targetId: e.target.value, meaningId: '' })}
              >
                <option value="">Choose a word</option>
                {[
                  ...new Map(
                    [
                      ...(target ? [target] : []),
                      ...library
                        .filter(
                          (w) =>
                            !w.archived &&
                            `${w.japanese} ${w.reading} ${w.meanings.join(' ')}`
                              .toLowerCase()
                              .includes(search.toLowerCase()),
                        )
                        .slice(0, 50),
                    ].map((w) => [w.id, w]),
                  ).values(),
                ].map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.japanese} · {w.reading} · {w.meanings[0]}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        )}
        {locked ? (
          <div className="stack sentence-locked">
            <p className="field-label">Japanese sentence</p>
            <p lang="ja" className="sentence-segments">
              {(stored!.segments ?? []).length
                ? (stored!.segments ?? []).map((part, i) =>
                    part.blank ? (
                      <mark key={i}>{part.text}</mark>
                    ) : (
                      <span key={i}>{part.text}</span>
                    ),
                  )
                : stored!.japanese}
            </p>
            <p className="muted field-hint">{shape.reason}</p>
          </div>
        ) : (
          <div className="sentence-block">
            <div className="field-heading">
              <label className="field-label" htmlFor={`${id}-japanese`}>
                Japanese sentence
              </label>
              {draft.japanese.trim() && (
                <Button
                  type="button"
                  variant="ghost"
                  className="link-button change-blank"
                  data-edit="blank"
                  aria-expanded={picking}
                  onClick={() => (picking ? closePicker() : openPicker())}
                >
                  Change blank
                </Button>
              )}
            </div>
            <SentenceField
              id={`${id}-japanese`}
              edit="sentence"
              value={draft.japanese}
              blank={
                draft.practice && start >= 0 ? [start, start + draft.surface.length] : undefined
              }
              onChange={editSentence}
              onSelection={setSelection}
            />
            {selection && (
              <Button
                type="button"
                variant="secondary"
                data-edit="blank"
                className="hide-selection"
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => hideRange(selection[0], selection[1])}
              >
                Hide selection
              </Button>
            )}
            {notice && (
              <p className="muted field-hint" role="status">
                {notice}
              </p>
            )}
            {suggesting && draft.practice && start >= 0 && (
              <p className="muted field-hint" role="status">
                Suggested blank: <strong lang="ja">{draft.surface}</strong>. Check it, change it or
                turn it off below.
              </p>
            )}
            {picking && (
              <BlankPicker
                japanese={draft.japanese}
                current={start >= 0 ? [start, start + draft.surface.length] : undefined}
                onChange={setPicked}
                onUse={hideRange}
                onCancel={closePicker}
              />
            )}
          </div>
        )}
        <Field label="English translation">
          <textarea
            rows={2}
            data-edit="translation"
            value={draft.translation}
            onChange={(e) => update({ translation: e.target.value }, 'sentence')}
          />
        </Field>
        {!locked && (
          <div className="sentence-practice">
            <div className="switch-row">
              <span className="field-label" id={`${id}-blank`}>
                Fill in the blank
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={draft.practice}
                aria-labelledby={`${id}-blank`}
                data-edit="blank"
                className="switch"
                disabled={!draft.japanese.trim()}
                onClick={togglePractice}
              >
                <span className="switch-thumb" />
              </button>
            </div>
            {cued('blank') && (
              <p className="edit-cue">
                Turn on Fill in the blank to use this sentence in exercises.
              </p>
            )}
            {draft.practice && (
              <>
                {!!review.length && (
                  <p role="status">
                    Review {review.join(' / ')}. These dictionary forms are saved but won’t count
                    for this blank. Check the sentence and edit the answers below.
                  </p>
                )}
                <ChipList
                  id={`${id}-answers`}
                  edit="typed"
                  label="Accepted when typing"
                  lang="ja"
                  items={[
                    ...(leading && draft.surface
                      ? [{ key: 'surface', label: draft.surface, locked: true } as ChipItem]
                      : []),
                    ...(literal &&
                    target &&
                    !others.includes(target.reading) &&
                    target.reading !== draft.surface
                      ? [
                          {
                            key: 'reading',
                            label: target.reading,
                            locked: true,
                            note: 'reading',
                          } as ChipItem,
                        ]
                      : []),
                    ...others.map((value) => ({ key: `answer:${value}`, label: value })),
                  ]}
                  addLabel="Add accepted answer"
                  inputLabel="Accepted answer"
                  pending={answerInput}
                  onPending={setAnswerInput}
                  onDraft={setChipEdit}
                  onAdd={addAnswers}
                  onEdit={(key, value) => {
                    const from = key.slice('answer:'.length);
                    update(
                      { answers: unique(others.map((v) => (v === from ? value : v))).join('\n') },
                      'blank',
                    );
                    return undefined;
                  }}
                  onRemove={(key) =>
                    update(
                      {
                        answers: others.filter((v) => `answer:${v}` !== key).join('\n'),
                      },
                      'blank',
                    )
                  }
                />
                {kanaOffer && (
                  <KanaSuggestion
                    key={draft.surface}
                    surface={draft.surface}
                    suggestion={kanaOffer}
                    onAccept={(value) => addAnswers([value])}
                    onDecline={() => setDeclined(draft.surface)}
                  />
                )}
                {missingKana && !kanaOffer && (
                  <p className="muted field-hint">
                    Add the kana spelling to accept it when typing.
                  </p>
                )}
                {cued('choices') && (
                  <p className="edit-cue">
                    Add a wrong choice to use this sentence in Sentence choice.
                  </p>
                )}
                {!(choicesOpen || wrong.length) && (
                  // Automatic by default (v0.17.1, D47): nothing to fill in.
                  <div className="choice-source">
                    <p>
                      <span className="field-label">Multiple choice</span>
                      <span className="muted">
                        {noAutomatic
                          ? 'Automatic · not enough different words yet'
                          : 'Automatic · from your vocabulary'}
                      </span>
                    </p>
                    <Button
                      type="button"
                      variant="secondary"
                      className="add-choices"
                      onClick={() => {
                        setChoicesOpen(true);
                        setWrongInput('');
                        if (!chosen.current) setExercise('sentence-choice');
                      }}
                    >
                      Customize choices
                    </Button>
                  </div>
                )}
                {(choicesOpen || wrong.length > 0) && (
                  <ChipList
                    id={`${id}-choices`}
                    edit="choice"
                    label="Multiple choice"
                    lang="ja"
                    items={[
                      ...(correctChoice
                        ? [
                            {
                              key: 'correct',
                              label: correctChoice,
                              locked: true,
                              icon: (
                                <Check size={14} aria-label="Correct" className="chip-correct" />
                              ),
                            } as ChipItem,
                          ]
                        : []),
                      ...wrong.map((value) => ({ key: `wrong:${value}`, label: value })),
                    ]}
                    addLabel="Add wrong choice"
                    inputLabel="Wrong choice"
                    max={MAX_WRONG}
                    pending={wrongInput ?? (wrong.length ? undefined : '')}
                    onPending={(value) => {
                      setWrongInput(value);
                      if (value === undefined && !wrong.length) setChoicesOpen(false);
                    }}
                    onDraft={setChipEdit}
                    onAdd={addWrong}
                    onEdit={(key, value) => {
                      const from = key.slice('wrong:'.length);
                      if (isCorrect(value))
                        return 'A wrong choice must differ from the accepted answers.';
                      update(
                        {
                          distractors: unique(wrong.map((v) => (v === from ? value : v))).join(
                            '\n',
                          ),
                        },
                        'choices',
                      );
                      return undefined;
                    }}
                    onRemove={(key) => {
                      const rest = wrong.filter((v) => `wrong:${v}` !== key);
                      update({ distractors: rest.join('\n') }, 'choices');
                      if (!rest.length) setChoicesOpen(false);
                    }}
                  />
                )}
                {/* Without usable words there is nothing automatic to go back to. */}
                {(wrong.length > 0 || (choicesOpen && !noAutomatic)) && (
                  <div className="choice-source">
                    <p className="muted">
                      {wrong.length
                        ? 'Your choices replace the automatic ones.'
                        : 'Choices stay automatic until you add one.'}
                    </p>
                    <Button
                      type="button"
                      variant="secondary"
                      className="automatic-choices"
                      onClick={() => {
                        setWrongInput(undefined);
                        setChipEdit(undefined);
                        setChoicesOpen(false);
                        update({ distractors: '' }, 'choices');
                      }}
                    >
                      Use automatic choices
                    </Button>
                  </div>
                )}
              </>
            )}
          </div>
        )}
        {repair && (
          // A focused repair, shown only for a link to a removed meaning (v0.16.9); it stays
          // while this editor is open so the choice can be changed.
          <div className="sentence-repair">
            <Field label="Linked meaning">
              <select
                value={draft.meaningId}
                data-edit="linked-meaning"
                onChange={(event) => update({ meaningId: event.target.value })}
              >
                <option value={stored!.meaningId}>Removed meaning (choose again)</option>
                <option value="">Any meaning</option>
                {senses.map((sense) => (
                  <option key={sense.id} value={sense.id}>
                    {sense.meaning}
                  </option>
                ))}
              </select>
            </Field>
            {unresolved && (
              <p className="error field-hint">
                The meaning linked to this sentence was removed. Sentence exercises skip it until
                you choose a meaning or Any meaning.
              </p>
            )}
          </div>
        )}
        <NoteField
          id={`${id}-note`}
          edit="note"
          label="Note (optional)"
          hint="Add a grammar tip or explain how the word is used here."
          value={draft.explanation}
          hidden={draft.explanationHidden}
          onChange={(explanation) => update({ explanation })}
          onHidden={(explanationHidden) => {
            // After the change, so the checkbox does not move under the pointer.
            setNoteEditing(true);
            update({ explanationHidden });
          }}
        />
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
 * An optional note with its Hide note choice on the right (v0.16.9, D43): checked, practice
 * feedback leaves the note out; unchecked, it shows exactly as written. The note stays editable
 * either way and toggling never changes its text.
 */
export function NoteField({
  id,
  edit,
  label,
  hint,
  value,
  hidden,
  divider = true,
  onChange,
  onHidden,
}: {
  id: string;
  edit: 'note' | 'word-note';
  label: string;
  hint: string;
  value: string;
  hidden: boolean;
  divider?: boolean;
  onChange: (value: string) => void;
  onHidden: (hidden: boolean) => void;
}) {
  return (
    <div className={`note-field${divider ? ' note-divided' : ''}`} data-edit={edit}>
      <div className="field-heading">
        <label className="field-label" htmlFor={id}>
          {label}
        </label>
        <label className="check-line hide-note" data-edit="hide-note">
          <input
            type="checkbox"
            checked={hidden}
            onChange={(event) => onHidden(event.target.checked)}
          />
          Hide note
        </label>
      </div>
      <textarea
        id={id}
        rows={3}
        value={value}
        aria-describedby={`${id}-hint`}
        onChange={(event) => onChange(event.target.value)}
      />
      <p id={`${id}-hint`} className="muted field-hint">
        {hint}
      </p>
    </div>
  );
}

/**
 * The editable sentence with its blank highlighted: a transparent textarea over a backdrop that
 * draws the same text with the blank marked, so native editing, selection and IME are untouched.
 */
function SentenceField({
  id,
  edit,
  value,
  blank,
  onChange,
  onSelection,
}: {
  id: string;
  edit: string;
  value: string;
  blank?: [number, number];
  onChange: (value: string) => void;
  onSelection: (range: [number, number] | undefined) => void;
}) {
  const area = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const node = area.current;
    if (!node) return;
    node.style.height = 'auto';
    node.style.height = `${node.scrollHeight}px`;
  });
  const report = () => {
    const node = area.current;
    if (!node) return;
    const { selectionStart: a, selectionEnd: b } = node;
    onSelection(a !== b && value.slice(a, b).trim() ? [a, b] : undefined);
  };
  return (
    <div className="sentence-field">
      <div className="sentence-backdrop" aria-hidden lang="ja">
        {blank ? (
          <>
            {value.slice(0, blank[0])}
            <mark>{value.slice(blank[0], blank[1])}</mark>
            {value.slice(blank[1])}
          </>
        ) : (
          value
        )}
        {'\n'}
      </div>
      <textarea
        ref={area}
        id={id}
        data-edit={edit}
        lang="ja"
        rows={1}
        value={value}
        aria-describedby={blank ? `${id}-blank` : undefined}
        onChange={(event) => onChange(event.target.value)}
        onSelect={report}
        onKeyUp={report}
        onPointerUp={report}
      />
      {blank && (
        <span id={`${id}-blank`} className="sr-only">
          Blank: {value.slice(blank[0], blank[1])}
        </span>
      )}
    </div>
  );
}

/**
 * Select the characters to hide (v0.16.8, owner issue #20): the first tap sets the start and each
 * further tap selects from it to the tapped character (`blankPicker.ts`); mouse and touch can drag
 * across characters, including wrapped rows. Keyboard: each character is a button. The range is
 * reported as it changes so the preview follows it; Use selection applies it, Cancel keeps the
 * blank as it was.
 */
function BlankPicker({
  japanese,
  current,
  onChange,
  onUse,
  onCancel,
}: {
  japanese: string;
  current?: [number, number];
  onChange: (range: [number, number] | undefined) => void;
  onUse: (from: number, to: number) => void;
  onCancel: () => void;
}) {
  const characters = useMemo(() => pickerCharacters(japanese), [japanese]);
  const [state, setState] = useState<PickerState>(() => ({ span: spanOf(characters, current) }));
  // The cue stays until the learner starts selecting; it then fades without moving anything.
  const [started, setStarted] = useState(false);
  const drag = useRef<{ from: number; moved: boolean }>(undefined);
  const suppressClick = useRef(false);
  const range = pickerSpan(characters, state.span);
  const select = (next: PickerState) => {
    setState(next);
    setStarted(true);
    onChange(pickerSpan(characters, next.span));
  };
  const indexAt = (x: number, y: number) => {
    const element = document.elementFromPoint(x, y)?.closest<HTMLElement>('.blank-character');
    const index = element?.dataset.index;
    return index === undefined ? undefined : Number(index);
  };
  return (
    <div className="blank-picker cue-enter" data-escape-local>
      <p className="edit-cue" data-done={started || undefined}>
        Select the characters you want to hide.
      </p>
      <div
        className="blank-characters"
        lang="ja"
        role="group"
        aria-label="Sentence characters"
        onPointerDown={(event) => {
          const index = indexAt(event.clientX, event.clientY);
          if (index === undefined || event.button > 0) return;
          drag.current = { from: index, moved: false };
        }}
        onPointerMove={(event) => {
          const current = drag.current;
          if (!current) return;
          if (event.pointerType === 'mouse' && !(event.buttons & 1)) {
            drag.current = undefined;
            return;
          }
          const index = indexAt(event.clientX, event.clientY);
          if (index === undefined || (index === current.from && !current.moved)) return;
          current.moved = true;
          select(pickerDrag(current.from, index));
        }}
        onPointerUp={() => {
          if (drag.current?.moved) {
            suppressClick.current = true;
            window.setTimeout(() => (suppressClick.current = false), 0);
          }
          drag.current = undefined;
        }}
        onPointerCancel={() => (drag.current = undefined)}
      >
        {characters.map((char, i) => {
          const inside = !!state.span && i >= state.span[0] && i <= state.span[1];
          return (
            <button
              type="button"
              key={char.start}
              data-index={i}
              data-edit="blank"
              className="blank-character"
              aria-pressed={inside}
              data-anchor={state.anchor === i || undefined}
              data-space={/\s/u.test(char.text) || undefined}
              onClick={() => {
                if (suppressClick.current) return;
                select(pickerTap(state, i));
              }}
            >
              {char.text}
            </button>
          );
        })}
      </div>
      {range && (
        <p className="blank-result" lang="ja">
          {japanese.slice(0, range[0])}
          <span className="blank-gap">{BLANK_GAP}</span>
          {japanese.slice(range[1])}
        </p>
      )}
      <div className="inline blank-actions">
        <Button
          type="button"
          variant="ghost"
          data-edit="blank"
          disabled={!state.span}
          onClick={() => select({})}
        >
          Clear selection
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          type="button"
          variant="secondary"
          data-edit="blank"
          disabled={!range}
          onClick={() => range && onUse(range[0], range[1])}
        >
          Use selection
        </Button>
      </div>
    </div>
  );
}

/**
 * Edit sentence opened directly (practice feedback, introductions, word details): the sentence
 * view alone, saved on its own with the existing conflict check.
 */
export function SentenceEditorDialog({
  open,
  example,
  wordId,
  onClose,
  initialPreview,
}: {
  open: boolean;
  example?: Example;
  wordId?: string;
  onClose: () => void;
  initialPreview?: PreviewId;
}) {
  return (
    <EditorWindow open={open} title={example ? 'Edit sentence' : 'Add sentence'} onClose={onClose}>
      <DirectSentence
        example={example}
        wordId={wordId}
        onClose={onClose}
        initialPreview={initialPreview}
      />
    </EditorWindow>
  );
}

function DirectSentence({
  example,
  wordId,
  onClose,
  initialPreview,
}: {
  example?: Example;
  wordId?: string;
  onClose: () => void;
  initialPreview?: PreviewId;
}) {
  const { run } = useApp();
  const [stored] = useState(example);
  const unchanged = async () =>
    !stored || JSON.stringify(await db.examples.get(stored.id)) === JSON.stringify(stored);
  const changedElsewhere =
    'This sentence changed elsewhere. Close and reopen the editor before saving.';
  const forget = () => clearEditorDraft(`sentence:${stored?.id ?? `new:${wordId ?? ''}`}`);
  return (
    <SentenceEditor
      example={stored}
      wordId={wordId}
      doneLabel="Save sentence"
      initialPreview={initialPreview}
      onCancel={onClose}
      onDone={(value) =>
        run(async () => {
          await db.transaction('rw', db.library, async () => {
            if (!(await unchanged())) throw new Error(changedElsewhere);
            if (!(await db.words.get(value.targetVocabularyId ?? value.vocabularyIds[0] ?? '')))
              throw new Error('Choose an existing word.');
            await db.examples.put(value);
            await refreshFutureQuestions();
          });
          forget();
          onClose();
        })
      }
      onDelete={
        stored &&
        (() =>
          run(async () => {
            await db.transaction('rw', db.library, async () => {
              if (!(await unchanged())) throw new Error(changedElsewhere);
              const kept = wordId ? detachSentence(stored, wordId) : undefined;
              if (kept) await db.examples.put(kept);
              else await db.examples.delete(stored.id);
              await refreshFutureQuestions();
            });
            forget();
            onClose();
          }))
      }
    />
  );
}
