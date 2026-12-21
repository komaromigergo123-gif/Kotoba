import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronRight, NotebookPen, Plus } from 'lucide-react';
import { useApp } from '../app/context';
import { Button, Field } from './ui';
import { useConfirm } from './ConfirmDialog';
import { ChipList, type ChipItem } from './ChipList';
import { EditorFrame, EditorWindow, useEditorChrome } from './EditorWindow';
import { db } from '../db/database';
import { refreshFutureQuestions } from '../practice/editing';
import { QuestionPreview } from './QuestionPreview';
import { japanese as japaneseKey, type Example, type Word } from '../domain/models';
import { meaningsOf, unresolvedSense } from '../domain/meanings';
import {
  blankStart,
  detachSentence,
  draftFromExample,
  exampleFromDraft,
  followBlank,
  occurrences,
  placeBlank,
  sentenceShape,
  suggestedSurface,
  type SentenceDraft,
} from './sentenceDraft';
import { fieldExercise, sentencePreviews, type PreviewId } from './previews';

const kanji = /\p{Script=Han}/u;
const kana = /^[\p{Script=Hiragana}\p{Script=Katakana}ー]+$/u;
const lines = (s: string) =>
  s
    .split('\n')
    .map((v) => v.trim())
    .filter(Boolean);
const unique = (values: string[]) => [...new Set(values)];
const MAX_WRONG = 3;

/**
 * The sentence editor (v0.16.7, owner issue #19): the whole Japanese sentence, editable, with the
 * blank highlighted in it, its translation, Fill in the blank with its accepted answers and
 * optional multiple choice, and Meaning & feedback in a focused view. It replaces the word editor
 * while open; `onDone` receives the sentence as it would be stored (lossless, `sentenceDraft.ts`).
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
  initialPreview,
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
  initialPreview?: PreviewId;
}) {
  const [stored] = useState(example);
  const [newId] = useState(() => crypto.randomUUID());
  const { words } = useApp();
  const id = useId();
  const [confirm, confirmation] = useConfirm();
  const shape = sentenceShape(stored);
  const locked = shape.kind === 'protected';
  const [initial] = useState(() => draftFromExample(stored, wordId));
  const [draft, setDraft] = useState<SentenceDraft>(initial);
  const [view, setView] = useState<'sentence' | 'meaning'>('sentence');
  const [meaningSnapshot, setMeaningSnapshot] = useState<SentenceDraft>();
  const [choicesOpen, setChoicesOpen] = useState(!!lines(initial.distractors).length);
  const [picking, setPicking] = useState(false);
  const [selection, setSelection] = useState<[number, number]>();
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [answerInput, setAnswerInput] = useState<string>();
  const [wrongInput, setWrongInput] = useState<string>();
  const [meaningInput, setMeaningInput] = useState<string>();
  const [exercise, setExercise] = useState<PreviewId>(initialPreview ?? 'example');
  const chosen = useRef(false);
  const library = useMemo(
    () => (draftTarget ? [draftTarget, ...words.filter((w) => w.id !== draftTarget.id)] : words),
    [draftTarget, words],
  );
  const target = library.find((w) => w.id === draft.targetId);
  const update = (patch: Partial<SentenceDraft>, field?: keyof typeof fieldExercise) => {
    setDraft((d) => ({ ...d, ...patch }));
    setError('');
    if (field && !chosen.current) setExercise(fieldExercise[field]);
  };
  const start = blankStart(draft);
  const built = useMemo(() => {
    try {
      return exampleFromDraft(draft, stored, { wordId, target, id: newId });
    } catch (err) {
      return err instanceof Error ? err : new Error('Invalid sentence');
    }
  }, [JSON.stringify(draft), stored, wordId, target, newId]);
  const changed =
    !stored || built instanceof Error || JSON.stringify(built) !== JSON.stringify(stored);
  const chrome = useEditorChrome({
    title: view === 'meaning' ? 'Meaning & feedback' : stored ? 'Edit sentence' : 'Add sentence',
    preview: view === 'sentence',
    back: view === 'meaning' ? cancelMeaning : nested ? onCancel : undefined,
    dirty: dirty || (changed && JSON.stringify(draft) !== JSON.stringify(initial)),
  });
  const entries = useMemo(() => sentencePreviews(target, library, built), [target, library, built]);
  const unresolved =
    !!stored?.meaningId &&
    draft.meaningId === stored.meaningId &&
    draft.targetId === stored.targetVocabularyId &&
    !!target &&
    unresolvedSense(target, stored);
  const chooseWord =
    !locked && (!wordId || (!!stored?.targetVocabularyId && stored.targetVocabularyId !== wordId));
  const leading =
    !(stored?.segments ?? []).some((s) => s.blank) ||
    (stored?.segments ?? []).find((s) => s.blank)?.acceptedAnswers[0] ===
      (stored?.segments ?? []).find((s) => s.blank)?.text;
  const others = lines(draft.answers);
  const literal =
    !!target && !!draft.surface && japaneseKey(draft.surface) === japaneseKey(target.japanese);
  const missingKana =
    draft.practice &&
    !!draft.surface &&
    kanji.test(draft.surface) &&
    !literal &&
    !others.some((line) => kana.test(line));
  const correctChoice = leading || !others.length ? draft.surface : others[0];
  const wrong = lines(draft.distractors);

  /** Move the blank to `[from, to)` of the current sentence. */
  function hideRange(from: number, to: number) {
    let a = from;
    let b = to;
    while (a < b && /\s/u.test(draft.japanese[a])) a++;
    while (b > a && /\s/u.test(draft.japanese[b - 1])) b--;
    if (a === b) return;
    update({ ...placeBlank(draft.japanese, a, b), practice: true }, 'blank');
    setPicking(false);
    setSelection(undefined);
    setNotice('');
  }
  function editSentence(value: string) {
    const next = followBlank(draft.japanese, value, start, draft.surface.length);
    const patch: Partial<SentenceDraft> = { japanese: value };
    if (draft.surface && start >= 0 && next < 0) {
      patch.surface = '';
      patch.occurrence = -1;
      if (draft.practice) setNotice('The blank was edited. Choose the blank again.');
    } else if (draft.surface && next >= 0)
      patch.occurrence = occurrences(value, draft.surface).indexOf(next);
    update(patch, 'sentence');
    setSelection(undefined);
  }
  function togglePractice() {
    if (draft.practice) return update({ practice: false }, 'sentence');
    if (draft.surface && start >= 0) return update({ practice: true }, 'blank');
    const suggestion = suggestedSurface(target, draft.japanese);
    const found = occurrences(draft.japanese, suggestion);
    if (found.length === 1)
      return update({ practice: true, surface: suggestion, occurrence: 0 }, 'blank');
    update({ practice: true, surface: '', occurrence: -1 }, 'blank');
    setPicking(true);
    setNotice(
      found.length > 1
        ? `“${suggestion}” appears ${found.length} times. Tap the first and last character of the blank.`
        : 'Tap the first and last character of the blank, or select it in the sentence.',
    );
  }
  /** Commit text left in an add field; false keeps the view open with its message. */
  function commitPending() {
    if (answerInput?.trim() && addAnswers(lines(answerInput))) return false;
    if (wrongInput?.trim() && addWrong(lines(wrongInput))) return false;
    if (meaningInput?.trim() && addContextMeanings(lines(meaningInput))) return false;
    setAnswerInput(undefined);
    setWrongInput(undefined);
    setMeaningInput(undefined);
    return true;
  }
  function addAnswers(values: string[]) {
    const fresh = values.filter((v) => v !== draft.surface && !others.includes(v));
    if (!fresh.length) return 'Already accepted.';
    update({ answers: unique([...others, ...fresh]).join('\n') }, 'blank');
  }
  function addWrong(values: string[]) {
    const fresh = values.filter((v) => !wrong.includes(v));
    if (!fresh.length) return 'Already a choice.';
    if (values.some((v) => [draft.surface, ...others].includes(v)))
      return 'A wrong choice must differ from the accepted answers.';
    if (wrong.length + fresh.length > MAX_WRONG) return `Up to ${MAX_WRONG} wrong choices.`;
    update({ distractors: [...wrong, ...fresh].join('\n') }, 'choices');
  }
  function addContextMeanings(values: string[]) {
    const current = lines(draft.contextMeanings);
    const fresh = values.filter((v) => !current.includes(v));
    if (!fresh.length) return 'Already listed.';
    update({ contextMeanings: [...current, ...fresh].join('\n') });
  }
  function openMeaning() {
    setMeaningSnapshot(draft);
    setView('meaning');
  }
  function cancelMeaning() {
    if (meaningSnapshot)
      setDraft((d) => ({
        ...d,
        meaningId: meaningSnapshot.meaningId,
        contextMeanings: meaningSnapshot.contextMeanings,
        explanation: meaningSnapshot.explanation,
      }));
    setMeaningInput(undefined);
    setView('sentence');
  }
  function done() {
    if (!commitPending()) return;
    if (built instanceof Error) return setError(built.message);
    void onDone(built);
  }
  const senses = target ? meaningsOf(target).filter((sense) => sense.id) : [];
  const linked = senses.find((sense) => sense.id === draft.meaningId)?.meaning;
  const summary =
    lines(draft.contextMeanings).join(' / ') ||
    linked ||
    (unresolved ? 'Removed meaning' : '') ||
    (draft.explanation.trim() ? 'Note' : 'Optional');

  if (view === 'meaning')
    return (
      <EditorFrame
        actions={
          <>
            <Button type="button" variant="secondary" onClick={cancelMeaning}>
              Cancel
            </Button>
            <Button
              type="button"
              onClick={() => {
                if (meaningInput?.trim() && addContextMeanings(lines(meaningInput))) return;
                setMeaningInput(undefined);
                setView('sentence');
              }}
            >
              Done
            </Button>
          </>
        }
      >
        {!locked && (senses.length > 0 || unresolved) && (
          <Field label="Linked meaning">
            <select
              value={draft.meaningId}
              onChange={(event) => update({ meaningId: event.target.value })}
            >
              {unresolved && (
                <option value={draft.meaningId}>Removed meaning (choose again)</option>
              )}
              <option value="">Any meaning</option>
              {senses.map((sense) => (
                <option key={sense.id} value={sense.id}>
                  {sense.meaning}
                </option>
              ))}
            </select>
          </Field>
        )}
        {unresolved && (
          <p className="error field-hint">
            The meaning linked to this sentence was removed. Sentence exercises skip it until you
            choose a meaning or Any meaning.
          </p>
        )}
        {!locked && draft.practice && (
          <ChipList
            id={`${id}-shown`}
            label="Meaning shown after answering"
            items={lines(draft.contextMeanings).map((value) => ({ key: value, label: value }))}
            addLabel="Add meaning shown"
            inputLabel="Meaning shown after answering"
            pending={meaningInput}
            onPending={setMeaningInput}
            onAdd={addContextMeanings}
            onEdit={(key, value) => {
              update({
                contextMeanings: unique(
                  lines(draft.contextMeanings).map((v) => (v === key ? value : v)),
                ).join('\n'),
              });
              return undefined;
            }}
            onRemove={(key) =>
              update({
                contextMeanings: lines(draft.contextMeanings)
                  .filter((v) => v !== key)
                  .join('\n'),
              })
            }
          />
        )}
        <Field label="Note (optional)">
          <textarea
            rows={3}
            value={draft.explanation}
            onChange={(event) => update({ explanation: event.target.value })}
          />
        </Field>
        {confirmation}
      </EditorFrame>
    );

  return (
    <EditorFrame
      preview={
        chrome.previewOpen && (
          <QuestionPreview
            entries={entries}
            word={target}
            example={built instanceof Error ? undefined : built}
            selected={exercise}
            onSelect={(value) => {
              chosen.current = true;
              setExercise(value);
            }}
            onReturn={() => chrome.setPreviewOpen(false)}
          />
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
                  action: () => onDelete(),
                })
              }
            >
              {stored.vocabularyIds.length > 1 && wordId ? 'Remove sentence' : 'Delete sentence'}
            </Button>
          )}
          <Button type="button" variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="button" onClick={done}>
            {doneLabel}
          </Button>
        </>
      }
    >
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
                  part.blank ? <mark key={i}>{part.text}</mark> : <span key={i}>{part.text}</span>,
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
                className="link-button"
                aria-expanded={picking}
                onClick={() => {
                  setPicking(!picking);
                  setNotice('');
                }}
              >
                Change blank
              </Button>
            )}
          </div>
          <SentenceField
            id={`${id}-japanese`}
            value={draft.japanese}
            blank={draft.practice && start >= 0 ? [start, start + draft.surface.length] : undefined}
            onChange={editSentence}
            onSelection={setSelection}
          />
          {selection && (
            <Button
              type="button"
              variant="secondary"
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
          {picking && (
            <BlankPicker
              japanese={draft.japanese}
              current={start >= 0 ? [start, start + draft.surface.length] : undefined}
              onUse={hideRange}
              onCancel={() => {
                setPicking(false);
                setNotice('');
              }}
            />
          )}
        </div>
      )}
      <Field label="English translation">
        <textarea
          rows={2}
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
              className="switch"
              disabled={!draft.japanese.trim()}
              onClick={togglePractice}
            >
              <span className="switch-thumb" />
            </button>
          </div>
          {draft.practice && (
            <>
              <ChipList
                id={`${id}-answers`}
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
              {missingKana && (
                <p className="muted field-hint">Add the kana spelling to accept it when typing.</p>
              )}
              {choicesOpen || wrong.length ? (
                <ChipList
                  id={`${id}-choices`}
                  label="Multiple choice"
                  lang="ja"
                  items={[
                    ...(correctChoice
                      ? [
                          {
                            key: 'correct',
                            label: correctChoice,
                            locked: true,
                            icon: <Check size={14} aria-label="Correct" className="chip-correct" />,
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
                  onAdd={addWrong}
                  onEdit={(key, value) => {
                    const from = key.slice('wrong:'.length);
                    if ([draft.surface, ...others].includes(value))
                      return 'A wrong choice must differ from the accepted answers.';
                    update(
                      {
                        distractors: unique(wrong.map((v) => (v === from ? value : v))).join('\n'),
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
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  className="chip-add-text"
                  onClick={() => {
                    setChoicesOpen(true);
                    setWrongInput('');
                    if (!chosen.current) setExercise('sentence-choice');
                  }}
                >
                  <Plus size={16} /> Add multiple choice
                </Button>
              )}
            </>
          )}
        </div>
      )}
      <button type="button" className="editor-row" onClick={openMeaning}>
        <NotebookPen size={18} aria-hidden />
        <span className="editor-row-label">Meaning & feedback</span>
        <span className="editor-row-summary">{summary}</span>
        <ChevronRight size={18} aria-hidden />
      </button>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {confirmation}
    </EditorFrame>
  );
}

/**
 * The editable sentence with its blank highlighted: a transparent textarea over a backdrop that
 * draws the same text with the blank marked, so native editing, selection and IME are untouched.
 */
function SentenceField({
  id,
  value,
  blank,
  onChange,
  onSelection,
}: {
  id: string;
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

/** Tap the first and last character of the blank (one tap for one character). */
function BlankPicker({
  japanese,
  current,
  onUse,
  onCancel,
}: {
  japanese: string;
  current?: [number, number];
  onUse: (from: number, to: number) => void;
  onCancel: () => void;
}) {
  const characters = useMemo(() => {
    const list: { text: string; start: number }[] = [];
    let offset = 0;
    for (const text of japanese) {
      list.push({ text, start: offset });
      offset += text.length;
    }
    return list;
  }, [japanese]);
  const [range, setRange] = useState<[number, number] | undefined>(current);
  const [anchor, setAnchor] = useState<number>();
  const tap = (index: number) => {
    const char = characters[index];
    if (anchor === undefined) {
      setAnchor(index);
      setRange([char.start, char.start + char.text.length]);
      return;
    }
    const first = characters[Math.min(anchor, index)];
    const last = characters[Math.max(anchor, index)];
    setRange([first.start, last.start + last.text.length]);
    setAnchor(undefined);
  };
  return (
    <div className="blank-picker" data-escape-local>
      <p className="muted field-hint">Tap the first and last character of the blank.</p>
      <div className="blank-characters" lang="ja" role="group" aria-label="Sentence characters">
        {characters.map((char, i) => {
          const inside = !!range && char.start >= range[0] && char.start < range[1];
          return (
            <button
              type="button"
              key={char.start}
              className="blank-character"
              aria-pressed={inside}
              data-space={/\s/u.test(char.text) || undefined}
              onClick={() => tap(i)}
            >
              {char.text}
            </button>
          );
        })}
      </div>
      {range && (
        <p className="blank-result" lang="ja">
          {japanese.slice(0, range[0])}
          <span className="blank-gap">＿＿＿</span>
          {japanese.slice(range[1])}
        </p>
      )}
      <div className="inline">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          type="button"
          variant="secondary"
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
  return (
    <SentenceEditor
      example={stored}
      wordId={wordId}
      doneLabel="Save sentence"
      initialPreview={initialPreview}
      onCancel={onClose}
      onDone={(value) =>
        run(async () => {
          await db.transaction('rw', db.tables, async () => {
            if (!(await unchanged())) throw new Error(changedElsewhere);
            if (!(await db.words.get(value.targetVocabularyId ?? value.vocabularyIds[0] ?? '')))
              throw new Error('Choose an existing word.');
            await db.examples.put(value);
            await refreshFutureQuestions();
          });
          onClose();
        })
      }
      onDelete={
        stored &&
        (() =>
          run(async () => {
            await db.transaction('rw', db.tables, async () => {
              if (!(await unchanged())) throw new Error(changedElsewhere);
              const kept = wordId ? detachSentence(stored, wordId) : undefined;
              if (kept) await db.examples.put(kept);
              else await db.examples.delete(stored.id);
              await refreshFutureQuestions();
            });
            onClose();
          }))
      }
    />
  );
}
