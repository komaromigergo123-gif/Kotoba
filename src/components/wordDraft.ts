import { english, uid, wordSchema, type Example, type Word } from '../domain/models';
import {
  hintReveals,
  meaningsOf,
  senseDetails,
  wordAnswers,
  wordAnswersDetail,
} from '../domain/meanings';
import { initialHidden, storedHidden } from '../domain/notes';

/**
 * The word editor's draft (v0.16.7, owner issue #19): two flat English lists, the ordered
 * meanings and the word's other accepted answers, over the stored sense structure. Each meaning
 * keeps its identity and its own stored answers (hidden from the interface, never reassigned);
 * the flat list shows every answer once. Editing or removing an answer changes it wherever it is
 * stored; a new answer is stored once for the word. An untouched draft saves the stored
 * `meaningDetails` exactly.
 */
export interface SenseDraft {
  /** Stable within the editor: the sense ID, or a local key for a new or unlinked meaning. */
  key: string;
  id?: string;
  meaning: string;
  /** The answers stored on this sense, unchanged unless edited or removed in the flat list. */
  answers: string[];
  /** The clarification shown when this meaning is the prompt (#26); absent in older drafts. */
  hint?: string;
}
export interface WordDraft {
  japanese: string;
  reading: string;
  senses: SenseDraft[];
  /** Answers stored for the word as a whole. */
  wordAnswers: string[];
  variants: string[];
  readings: string[];
  notes: string;
  /** Hide note (v0.16.9, D43). */
  notesHidden: boolean;
  source: string;
  tags: string[];
  packIds: string[];
  /** A pack to create with the word (Add word only). */
  newPack: string;
}

// Unique across reloads too: an unsaved draft keeps its keys (`editorDrafts.ts`).
const newKey = () => `new-${uid()}`;
const same = (a: string, b: string) => english(a) === english(b);
const unique = (values: string[]) =>
  values.filter((value, i) => values.findIndex((other) => same(other, value)) === i);

export function draftFromWord(word?: Word, packIds: string[] = []): WordDraft {
  return {
    japanese: word?.japanese ?? '',
    reading: word?.reading ?? '',
    senses: word
      ? meaningsOf(word).map((sense, i) => ({
          key: sense.id ?? `meaning-${i}`,
          id: sense.id,
          meaning: sense.meaning,
          answers: sense.acceptedAnswers,
          hint: senseDetails(word).find((detail) => detail.id === sense.id)?.promptHint,
        }))
      : [],
    wordAnswers: word ? wordAnswers(word) : [],
    variants: word?.acceptedJapanese ?? [],
    readings: word?.readings ?? [],
    notes: word?.notes ?? '',
    notesHidden: initialHidden(word?.notes, word?.notesHidden, word, word?.meanings ?? []),
    source: word?.source ?? '',
    tags: word?.tags ?? [],
    packIds: word?.packIds ?? packIds,
    newPack: '',
  };
}

/** Every other accepted answer once: sense answers in meaning order, then the word's own. */
export const acceptedList = (draft: WordDraft) =>
  unique([...draft.senses.flatMap((sense) => sense.answers), ...draft.wordAnswers]);

/** Split pasted or typed text into entries: one per line (or semicolon), trimmed. */
export const entries = (text: string) =>
  text
    .split(/[\n;]/)
    .map((value) => value.trim())
    .filter(Boolean);

/** Why a value cannot be added to a list, or undefined when it can. */
export function answerProblem(draft: WordDraft, value: string, except?: string) {
  if (draft.senses.some((sense) => same(sense.meaning, value) && sense.meaning !== except))
    return `“${value}” is already a meaning.`;
  if (acceptedList(draft).some((answer) => same(answer, value) && answer !== except))
    return `“${value}” is already accepted.`;
}

export function addMeanings(draft: WordDraft, values: string[]): WordDraft {
  const fresh = values.filter(
    (value, i) =>
      !answerProblem(draft, value) && values.findIndex((other) => same(other, value)) === i,
  );
  return {
    ...draft,
    senses: [
      ...draft.senses,
      ...fresh.map((meaning) => ({ key: newKey(), meaning, answers: [] as string[] })),
    ],
  };
}

/** Rename a meaning: its identity, answers and linked sentences stay with it. */
export const renameMeaning = (draft: WordDraft, key: string, meaning: string): WordDraft => ({
  ...draft,
  senses: draft.senses.map((sense) => (sense.key === key ? { ...sense, meaning } : sense)),
});

export const setHint = (draft: WordDraft, key: string, hint: string): WordDraft => ({
  ...draft,
  senses: draft.senses.map((sense) => (sense.key === key ? { ...sense, hint } : sense)),
});

/** Why a meaning's prompt hint cannot be saved. */
export const hintProblem = (draft: WordDraft, hint = '') =>
  hintReveals(
    {
      japanese: draft.japanese,
      reading: draft.reading,
      readings: draft.readings,
      acceptedJapanese: draft.variants,
    },
    hint,
  )
    ? 'This hint contains the answer.'
    : undefined;

export function makeFirst(draft: WordDraft, key: string): WordDraft {
  const sense = draft.senses.find((item) => item.key === key);
  if (!sense) return draft;
  return { ...draft, senses: [sense, ...draft.senses.filter((item) => item !== sense)] };
}

/** What removing a meaning would change, for an explicit confirmation. */
export function meaningRemoval(draft: WordDraft, key: string, examples: Example[]) {
  const sense = draft.senses.find((item) => item.key === key);
  const others = draft.senses.filter((item) => item.key !== key);
  const kept = (sense?.answers ?? []).filter(
    (answer) =>
      !others.some((item) => item.answers.some((other) => same(other, answer))) &&
      !draft.wordAnswers.some((other) => same(other, answer)),
  );
  const sentences = sense?.id
    ? examples.filter((example) => example.meaningId === sense.id).length
    : 0;
  return { answers: kept, sentences };
}

/**
 * Remove a meaning. Answers stored only on it stay in the flat list, now stored for the word, so
 * removing a meaning never silently discards an accepted answer (the confirmation names them).
 */
export function removeMeaning(draft: WordDraft, key: string): WordDraft {
  const { answers } = meaningRemoval(draft, key, []);
  return {
    ...draft,
    senses: draft.senses.filter((item) => item.key !== key),
    wordAnswers: [...draft.wordAnswers, ...answers],
  };
}

/** New answers are stored once for the word, never on every sense. */
export function addAnswers(draft: WordDraft, values: string[]): WordDraft {
  const fresh = values.filter(
    (value, i) =>
      !answerProblem(draft, value) && values.findIndex((other) => same(other, value)) === i,
  );
  return { ...draft, wordAnswers: [...draft.wordAnswers, ...fresh] };
}

/** Change an answer wherever it is stored, keeping its place and associations. */
export function editAnswer(draft: WordDraft, from: string, to: string): WordDraft {
  const replace = (list: string[]) =>
    unique(list.map((answer) => (same(answer, from) ? to : answer)));
  return {
    ...draft,
    senses: draft.senses.map((sense) => ({ ...sense, answers: replace(sense.answers) })),
    wordAnswers: replace(draft.wordAnswers),
  };
}

export function removeAnswer(draft: WordDraft, value: string): WordDraft {
  const keep = (list: string[]) => list.filter((answer) => !same(answer, value));
  return {
    ...draft,
    senses: draft.senses.map((sense) => ({ ...sense, answers: keep(sense.answers) })),
    wordAnswers: keep(draft.wordAnswers),
  };
}

const englishPart = (draft: WordDraft) =>
  JSON.stringify([
    draft.senses.map(({ id, meaning, answers, hint }) => [
      id ?? null,
      meaning,
      answers,
      hint?.trim() ?? '',
    ]),
    draft.wordAnswers,
  ]);

/** The meaning details to store: the stored ones exactly when nothing English changed. */
function storedDetails(draft: WordDraft, original: Word | undefined, id: (key: string) => string) {
  if (original && englishPart(draft) === englishPart(draftFromWord(original)))
    return original.meaningDetails;
  // A word saved without sense details keeps its first-meaning prompt (see `exercises.ts`).
  const withSenses =
    !original ||
    senseDetails(original).length > 0 ||
    draft.senses.some((sense) => sense.answers.length || sense.hint?.trim());
  const details = [
    ...(withSenses
      ? draft.senses.map((sense) => {
          const { promptHint: _hint, ...stored } =
            original?.meaningDetails?.find((detail) => detail.id === sense.id) ?? {};
          return {
            ...stored,
            id: sense.id ?? id(sense.key),
            meaning: sense.meaning,
            acceptedAnswers: sense.answers,
            ...(sense.hint?.trim() ? { promptHint: sense.hint.trim() } : {}),
          };
        })
      : []),
    ...wordAnswersDetail(draft.wordAnswers),
  ];
  return details.length || original?.meaningDetails ? details : undefined;
}

/**
 * The word as it would be saved; throws a learner-facing reason when incomplete. `fresh` gives
 * new meanings new IDs (saving); otherwise they are derived from `id`, so a preview is stable.
 */
export function wordFromDraft(
  draft: WordDraft,
  original: Word | undefined,
  options: { id: string; fresh?: boolean; time?: string },
): Word {
  const japanese = draft.japanese.trim();
  const reading = draft.reading.trim();
  if (!japanese) throw new Error('Add the Japanese.');
  if (!reading) throw new Error('Add the reading.');
  if (!draft.senses.length) throw new Error('Add an English meaning.');
  const meanings = draft.senses.map((sense) => sense.meaning.trim());
  if (unique(meanings).length !== meanings.length)
    throw new Error('Each English meaning must be distinct.');
  const revealing = options.fresh && draft.senses.find((sense) => hintProblem(draft, sense.hint));
  if (revealing) throw new Error(`The prompt hint for “${revealing.meaning}” contains the answer.`);
  const time = options.time ?? original?.updatedAt ?? '2000-01-01T00:00:00.000Z';
  const word = wordSchema.parse({
    ...(original ?? {}),
    id: original?.id ?? options.id,
    japanese: original && japanese === original.japanese ? original.japanese : japanese,
    reading: original && reading === original.reading ? original.reading : reading,
    readings: draft.readings,
    meanings,
    meaningDetails: storedDetails(draft, original, (key) =>
      options.fresh ? uid() : `${options.id}-${key}`,
    ),
    acceptedJapanese: draft.variants,
    notes: draft.notes,
    notesHidden: storedHidden(
      draft.notes,
      draft.notesHidden,
      original && {
        text: original.notes,
        hidden: original.notesHidden,
        initial: initialHidden(original.notes, original.notesHidden, original, original.meanings),
      },
    ),
    source: draft.source,
    tags: draft.tags,
    packIds: draft.packIds,
    createdAt: original?.createdAt ?? time,
    updatedAt: time,
    archived: original?.archived ?? false,
  });
  // No choice stored: the key is absent, as in older data.
  if (word.notesHidden === undefined) delete word.notesHidden;
  return word;
}
