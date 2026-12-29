import { placeArchive, type ArchivePlacement } from './archiveImport';
import Dexie from 'dexie';
import { recordPackUnlocks } from '../guided/progression';
import { readExclusions } from '../vocabulary/exclusionRows';
import { uniqueTags } from '../domain/tags';
import { recordRollback } from './rollback';
import { db } from '../db/database';
import {
  meaningAnswers,
  WORD_ANSWERS_ID,
  meaningsOf,
  wordAnswers,
  wordAnswersDetail,
  translationKey,
  translationReviewKey,
} from '../domain/meanings';
import {
  exampleSchema,
  japanese,
  now,
  uid,
  wordSchema,
  type Example,
  type Word,
} from '../domain/models';
import { readImport, type Preview } from './files';
import { MAX_IMPORT_BYTES, checkImportEntries, importTooLarge } from './limits';
import {
  combinePackEntries,
  packEntrySchema,
  packIdentity,
  readPackJSON,
  toPackEntry,
  toPackExample,
  type PackEntry,
  type PackExample,
} from './packFormat';

type Status = 'new' | 'existing' | 'meaning' | 'review' | 'invalid';
export type ImportAction = 'create' | 'skip' | 'link' | 'add' | 'add-and-link';
export interface ImportRow {
  raw: unknown;
  entry?: PackEntry;
  status: Status;
  note?: string;
  candidates: Word[];
  action: ImportAction;
  targetId?: string;
  excluded?: boolean;
  withinFile?: boolean;
  /** A separate entry with the same written form and reading, kept separate (decision 51). */
  distinct?: boolean;
  /** Explicit existing sense index (in word.meanings order) for an ambiguous imported sense. */
  senseMap?: Record<number, number>;
}
export interface PackPreview {
  name: string;
  description: string;
  rows: ImportRow[];
  library: Word[];
  /** An existing pack to add to, or no pack at all; a new pack by default (v0.17.0). */
  destination?: { packId: string } | 'library';
  /** The file states that its same-form entries were authored separately (pack version 2). */
  separateEntries?: boolean;
  /** Library sentences, used to show which authored content each action adds. */
  examples: Example[];
}

const form = (word: { japanese: string }) => japanese(word.japanese);
const signature = (word: Word) =>
  JSON.stringify([
    word.id,
    word.japanese,
    word.reading,
    word.archived,
    word.meanings,
    word.meaningDetails,
  ]);

export function reviewPack(
  source: {
    name: string;
    description?: string;
    vocabulary: unknown[];
    version?: number;
    separateEntries?: boolean;
  },
  library: Word[],
  examples: Example[] = [],
): PackPreview {
  const byForm = new Map<string, Word[]>();
  for (const word of library) {
    const matches = byForm.get(form(word));
    if (matches) matches.push(word);
    else byForm.set(form(word), [word]);
  }
  const separateEntries = source.separateEntries ?? (source.version ?? 1) >= 2;
  const seen = new Map<string, Set<string>>();
  const seenTranslations = new Map<string, Set<string>>();
  // Library entries an earlier row of this file already stands for.
  const claimed = new Set<string>();
  return {
    name: source.name,
    description: source.description ?? '',
    separateEntries,
    library,
    examples,
    rows: source.vocabulary.map((raw): ImportRow => {
      const row = { raw, candidates: [], action: 'skip' } as const;
      const parsed = packEntrySchema.safeParse(raw);
      if (!parsed.success)
        return {
          ...row,
          candidates: [],
          status: 'invalid',
          note:
            typeof raw === 'object' &&
            raw &&
            'spreadsheetRow' in raw &&
            'error' in raw &&
            typeof raw.error === 'string'
              ? raw.error
              : parsed.error.issues
                  .map((issue) => `${issue.path.join('.') || 'Entry'} — ${issue.message}`)
                  .join(' '),
        };
      const entry = parsed.data;
      const imported = entry.meanings.map((sense) => [
        ...new Set([sense.meaning, ...(sense.acceptedAnswers ?? [])].map(translationKey)),
      ]);
      if (
        new Set(entry.meanings.map((sense) => translationKey(sense.meaning))).size < imported.length
      )
        return {
          ...row,
          entry,
          candidates: [],
          status: 'invalid',
          note: 'Combine repeated meanings within this entry.',
        };
      const sameForm = byForm.get(form(entry)) ?? [];
      const key = packIdentity(entry);
      const entryAnswers = new Set(imported.flat());
      const comparable = new Set([...entryAnswers].map(translationReviewKey));
      const formAnswers = (word: Word) => meaningAnswers(word).map(translationKey);
      const candidates = sameForm.filter(
        (word) =>
          packIdentity(word) === key ||
          word.archived ||
          formAnswers(word).some((answer) => comparable.has(translationReviewKey(answer))),
      );
      const earlierSenses = seen.get(key);
      const earlierForm = seenTranslations.get(form(entry)) ?? new Set<string>();
      const overlap = (answers: Set<string> | undefined) =>
        !!answers && [...entryAnswers].some((answer) => answers.has(translationReviewKey(answer)));
      // Entries sharing the form and reading are separate senses when the file says so or when
      // their meanings differ; only a repeated meaning needs combining.
      const distinct = !!earlierSenses && (separateEntries || !overlap(earlierSenses));
      const withinFile = !!earlierSenses && !distinct;
      const earlierOverlap = !earlierSenses && overlap(earlierForm);
      const senses = earlierSenses ?? new Set<string>();
      for (const answer of entryAnswers) {
        senses.add(translationReviewKey(answer));
        earlierForm.add(translationReviewKey(answer));
      }
      seen.set(key, senses);
      seenTranslations.set(form(entry), earlierForm);
      if (withinFile || earlierOverlap)
        return {
          ...row,
          entry,
          candidates,
          status: 'review',
          withinFile,
          note: withinFile
            ? 'Same word, reading and meaning earlier in this file. Combine it there or leave out this entry.'
            : 'Same written form and similar English with a different reading earlier in this file.',
        };
      if (!candidates.length)
        return { ...row, entry, candidates, distinct, status: 'new', action: 'create' };
      const same = candidates.filter((word) => !word.archived && packIdentity(word) === key);
      // The entry whose senses hold every imported meaning, preferring the same set of meanings.
      const covering = same.filter((word) =>
        entry.meanings.every((sense) => senseMatches(word, sense).length === 1),
      );
      const meaningSet = (values: string[]) => JSON.stringify(values.map(translationKey).sort());
      const stated = meaningSet(entry.meanings.map((sense) => sense.meaning));
      const exact = covering.filter((word) => meaningSet(word.meanings) === stated);
      const best = exact.length === 1 ? exact[0] : covering.length === 1 ? covering[0] : undefined;
      const anyActive = candidates.length === 1 || same.length === candidates.length;
      if (best && anyActive && !claimed.has(best.id)) {
        claimed.add(best.id);
        return {
          ...row,
          entry,
          candidates,
          distinct,
          targetId: best.id,
          status: 'existing',
          action: 'link',
        };
      }
      const known = new Set(same.flatMap(formAnswers).map(translationReviewKey));
      if (
        (distinct || same.some((word) => claimed.has(word.id))) &&
        same.length === candidates.length &&
        ![...entryAnswers].some((answer) => known.has(translationReviewKey(answer)))
      )
        return {
          ...row,
          entry,
          candidates,
          distinct: true,
          status: 'new',
          action: 'create',
          note: 'Kept as a separate entry, as in the file.',
        };
      const target = candidates.length === 1 ? candidates[0] : undefined;
      if (!target || target.archived || packIdentity(target) !== key)
        return {
          ...row,
          entry,
          candidates,
          status: 'review',
          targetId: target?.id,
          note: target?.archived
            ? 'Archived entry. Existing archive status is preserved.'
            : 'Multiple entries or a different reading need review.',
        };
      const current = new Set(formAnswers(target));
      const matched = imported.filter((sense) => sense.some((answer) => current.has(answer)));
      const uncertain = imported.some((sense) =>
        sense.some((answer) =>
          [...current].some(
            (existing) =>
              existing !== answer &&
              translationReviewKey(existing) === translationReviewKey(answer),
          ),
        ),
      );
      const ambiguous = entry.meanings.some((sense) => senseMatches(target, sense).length > 1);
      return {
        ...row,
        entry,
        candidates,
        targetId: target.id,
        // An exact match is linked by default (decision 50); it changes no existing content.
        action: !ambiguous && matched.length === imported.length ? 'link' : 'skip',
        status: ambiguous
          ? 'review'
          : matched.length === imported.length
            ? 'existing'
            : uncertain
              ? 'review'
              : 'meaning',
        note: ambiguous
          ? 'Several existing meanings match. Choose the meaning each imported meaning updates.'
          : uncertain
            ? 'Check whether the English translations describe the same meaning.'
            : undefined,
      };
    }),
  };
}

/** The preview's outcome in the learner's terms, shown before confirming. */
export function packSummary(preview: PackPreview) {
  const active = preview.rows.filter((row) => !row.excluded && row.status !== 'invalid');
  const linked = active.filter((row) => row.action === 'link' || row.action === 'add-and-link');
  return {
    created: active.filter((row) => row.action === 'create').length,
    linked: linked.length,
    exact: linked.filter((row) => row.status === 'existing').length,
    updated: active.filter((row) => row.action === 'add').length,
    // Rows that wait for a decision are left out until one is made.
    undecided: active.filter((row) => row.action === 'skip' && row.status !== 'existing').length,
    skipped: active.filter((row) => row.action === 'skip' && row.status === 'existing').length,
    invalid: preview.rows.filter((row) => row.status === 'invalid' && !row.excluded).length,
    excluded: preview.rows.filter((row) => row.excluded).length,
    separate: active.filter((row) => row.distinct && row.action === 'create').length,
    sentences: active
      .filter((row) => row.action === 'create' && row.entry)
      .reduce(
        (sum, { entry }) =>
          sum +
          (entry!.examples?.length ?? 0) +
          entry!.meanings.reduce((n, sense) => n + (sense.examples?.length ?? 0), 0),
        0,
      ),
  };
}

export function combineNewRows(preview: PackPreview) {
  const groups = new Map<string, number>();
  const combined = preview.rows.map((row) => ({ ...row }));
  for (const [index, row] of combined.entries()) {
    if (!row.entry || row.excluded) continue;
    const key = packIdentity(row.entry);
    if (row.status === 'new') groups.set(key, index);
    const first = groups.get(key);
    if (!row.withinFile || first === undefined) continue;
    const [entry] = combinePackEntries([combined[first].entry!, row.entry]);
    combined[first] = { ...combined[first], entry, raw: entry };
    combined[index] = { ...row, excluded: true };
  }
  return { ...preview, rows: combined };
}

export function previewPackJSON(json: string, library: Word[], examples: Example[] = []) {
  return reviewPack(readPackJSON(json), library, examples);
}

const readLibrary = () => Promise.all([db.words.toArray(), db.examples.toArray()]);

/** Entries read from an ordinary list, reviewed against the current library. */
export async function previewEntries(name: string, vocabulary: unknown[]) {
  checkImportEntries(vocabulary.length);
  const [library, examples] = await readLibrary();
  return reviewPack({ name, vocabulary }, library, examples);
}

/** Pasted pack JSON: size and entry limits apply before the library is read. */
export async function previewPackText(json: string) {
  const source = readPackJSON(json);
  const [library, examples] = await readLibrary();
  return reviewPack(source, library, examples);
}

export async function previewPackFile(file: File) {
  if (file.size > MAX_IMPORT_BYTES) throw importTooLarge();
  if (file.name.toLowerCase().endsWith('.json')) return previewPackText(await file.text());
  return packFromSpreadsheet(await readImport(file), file.name.replace(/\.[^.]+$/, ''));
}

/** A Kotoba spreadsheet as pack content: its rows become entries without their library IDs. */
export async function packFromSpreadsheet(workbook: Preview, name: string) {
  if (workbook.errors.length) throw new Error(workbook.errors.join(' '));
  const [library, examples] = await readLibrary();
  const byWordId = new Map<string, Example[]>();
  for (const example of workbook.examples)
    for (const id of example.vocabularyIds) {
      const list = byWordId.get(id);
      if (list) list.push(example);
      else byWordId.set(id, [example]);
    }
  const vocabulary = workbook.rows.map((row) =>
    row.word
      ? toPackEntry(row.word, byWordId.get(row.word.id) ?? [])
      : { spreadsheetRow: row.row, error: row.error },
  );
  return reviewPack({ name, vocabulary }, library, examples);
}

export function canAddMeaning(
  row: ImportRow,
  word = row.candidates.find((w) => w.id === row.targetId),
) {
  return !!(
    row.entry &&
    word &&
    packIdentity(row.entry) === packIdentity(word) &&
    row.entry.meanings.some((sense) => missingMeaning(word, sense))
  );
}

function missingMeaning(word: Word, sense: PackEntry['meanings'][number]) {
  const current = new Set(meaningAnswers(word).map(translationKey));
  return ![sense.meaning, ...(sense.acceptedAnswers ?? [])].some((answer) =>
    current.has(translationKey(answer)),
  );
}

function importExample(item: PackExample, wordId: string, meaningId?: string): Example {
  const contextual = !!(meaningId || item.targetSurface);
  return exampleSchema.parse({
    ...item,
    id: uid(),
    vocabularyIds: [wordId],
    segments: item.segments ?? [],
    targetVocabularyId: contextual ? wordId : undefined,
    meaningId,
  });
}

function addMeanings(word: Word, senses: PackEntry['meanings'], examples: Example[]) {
  const details = [...(word.meaningDetails ?? [])];
  const meanings = [...word.meanings];
  for (const sense of senses) {
    const id = uid();
    meanings.push(sense.meaning);
    details.push({
      id,
      meaning: sense.meaning,
      acceptedAnswers: sense.acceptedAnswers ?? [],
      ...(sense.acceptedJapanese && { acceptedJapanese: sense.acceptedJapanese }),
    });
    for (const example of sense.examples ?? []) examples.push(importExample(example, word.id, id));
  }
  return wordSchema.parse({ ...word, meanings, meaningDetails: details, updatedAt: now() });
}

type Sense = { meaning: string; acceptedAnswers?: string[] };
const answerKeys = (sense: Sense) =>
  [sense.meaning, ...(sense.acceptedAnswers ?? [])].map(translationKey);

/** Existing senses (indexes in word.meanings order) sharing an exact normalized answer (A35). */
export function senseMatches(word: Word, sense: Sense) {
  const incoming = new Set(answerKeys(sense));
  return meaningsOf(word).flatMap((existing, index) =>
    answerKeys(existing).some((answer) => incoming.has(answer)) ? [index] : [],
  );
}

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .filter((k) => {
        const v = record[k];
        return v !== undefined && !(Array.isArray(v) && !v.length);
      })
      .map((k) => `${JSON.stringify(k)}:${stable(record[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

/** A note never makes a sentence different: a shared pack may leave out a hidden one. */
const withoutNote = (example: PackExample): PackExample => ({
  ...example,
  explanation: undefined,
  explanationHidden: undefined,
});

/** Substantive authored content of a sentence for one word, including its sense, target and blanks. */
function exampleKey(example: Example, word: Word) {
  const sense = example.meaningId
    ? (meaningsOf(word).find((item) => item.id === example.meaningId)?.meaning ?? example.meaningId)
    : null;
  return stable({
    ...withoutNote(toPackExample(example, example.targetVocabularyId === word.id)),
    sense: sense === null ? null : translationKey(sense),
  });
}

export interface MergePlan {
  word: Word;
  examples: Example[];
  /** Imported sense indexes matching several existing senses without an explicit choice. */
  ambiguous: number[];
  /** Imported sentences belonging to meanings this action does not add. */
  omitted: number;
  added: { examples: number; answers: number; meanings: number; tags: number; notes: number };
}

/**
 * Plans how an entry applies to an existing word: matched senses gain missing accepted answers and
 * examples, new senses are added only when requested, and identical authored sentences are not
 * duplicated. Legacy meanings without a sense ID get one when content links to them.
 */
export function planExisting(
  original: Word,
  entry: PackEntry,
  live: Example[],
  options: { add: boolean; senseMap?: Record<number, number> },
): MergePlan {
  const meanings = [...original.meanings];
  const details = (original.meaningDetails ?? []).map((d) => ({
    ...d,
    acceptedAnswers: [...d.acceptedAnswers],
  }));
  const added = { examples: 0, answers: 0, meanings: 0, tags: 0, notes: 0 };
  const examples: Example[] = [];
  const ambiguous: number[] = [];
  let omitted = 0;
  const current = () =>
    ({ ...original, meanings, meaningDetails: details.length ? details : undefined }) as Word;
  const keys = new Set(live.map((example) => exampleKey(example, original)));
  const detailAt = (index: number) => {
    let detail = details.find((d) => d.id !== WORD_ANSWERS_ID && d.meaning === meanings[index]);
    if (!detail) {
      detail = { id: uid(), meaning: meanings[index], acceptedAnswers: [] };
      details.push(detail);
    }
    return detail;
  };
  const offer = (item: PackExample, senseIndex?: number) => {
    const meaningId = senseIndex === undefined ? undefined : 'pending';
    const candidate = importExample(item, original.id, meaningId);
    const key = stable({
      ...withoutNote(toPackExample(candidate, candidate.targetVocabularyId === original.id)),
      sense: senseIndex === undefined ? null : translationKey(meanings[senseIndex]),
    });
    if (keys.has(key)) return;
    keys.add(key);
    examples.push(
      senseIndex === undefined ? candidate : { ...candidate, meaningId: detailAt(senseIndex).id },
    );
    added.examples++;
  };
  for (const [i, sense] of entry.meanings.entries()) {
    const matches = senseMatches(original, sense);
    const chosen =
      options.senseMap?.[i] !== undefined && matches.includes(options.senseMap[i])
        ? options.senseMap[i]
        : matches.length === 1
          ? matches[0]
          : undefined;
    if (chosen === undefined && matches.length > 1) {
      ambiguous.push(i);
      continue;
    }
    if (chosen === undefined) {
      if (!options.add) {
        omitted += sense.examples?.length ?? 0;
        continue;
      }
      const id = uid();
      meanings.push(sense.meaning);
      details.push({
        id,
        meaning: sense.meaning,
        acceptedAnswers: sense.acceptedAnswers ?? [],
        ...(sense.acceptedJapanese && { acceptedJapanese: sense.acceptedJapanese }),
      });
      added.meanings++;
      for (const item of sense.examples ?? []) offer(item, meanings.length - 1);
      continue;
    }
    const existing = meaningsOf(current())[chosen];
    // Answers accepted for the whole word are not added to a meaning again.
    const known = new Set([...answerKeys(existing), ...wordAnswers(original).map(translationKey)]);
    const missing = [sense.meaning, ...(sense.acceptedAnswers ?? [])].filter((answer) => {
      const key = translationKey(answer);
      if (known.has(key)) return false;
      known.add(key);
      return true;
    });
    if (missing.length) {
      const detail = detailAt(chosen);
      detail.acceptedAnswers = [...detail.acceptedAnswers, ...missing];
      added.answers += missing.length;
    }
    if (sense.acceptedJapanese?.length) {
      const detail = detailAt(chosen);
      const known = detail.acceptedJapanese ?? [];
      detail.acceptedJapanese = [...new Set([...known, ...sense.acceptedJapanese])];
      added.answers += detail.acceptedJapanese.length - known.length;
    }
    for (const item of sense.examples ?? []) offer(item, chosen);
  }
  for (const item of entry.examples ?? []) offer(item);
  const merge = (kept: string[], offered: string[] = []) => [...new Set([...kept, ...offered])];
  const acceptedJapanese = merge(original.acceptedJapanese, entry.acceptedJapanese);
  const readings = merge(original.readings, entry.readings);
  added.answers += acceptedJapanese.length - original.acceptedJapanese.length;
  const whole = merge(wordAnswers(original), entry.wordAnswers);
  if (whole.length > wordAnswers(original).length) {
    added.answers += whole.length - wordAnswers(original).length;
    const saved = details.find((item) => item.id === WORD_ANSWERS_ID);
    if (saved) saved.acceptedAnswers = whole;
    else details.push(...wordAnswersDetail(whole));
  }
  const tags = entry.tags?.length ? uniqueTags([...original.tags, ...entry.tags]) : original.tags;
  added.tags = tags.length - original.tags.length;
  // An existing note is the learner's and stays; an empty one takes the pack's.
  const source = !original.source?.trim() && entry.source ? entry.source : undefined;
  const notes = !original.notes.trim() && entry.notes ? entry.notes : undefined;
  if (notes) added.notes = 1;
  const changed =
    notes ||
    source ||
    readings.length !== original.readings.length ||
    added.answers ||
    added.meanings ||
    added.tags ||
    details.length !== (original.meaningDetails ?? []).length;
  return {
    word: changed
      ? wordSchema.parse({
          ...original,
          acceptedJapanese,
          readings,
          meanings,
          meaningDetails: details,
          tags,
          ...(source ? { source } : {}),
          ...(notes ? { notes, notesHidden: entry.notesHidden } : {}),
          updatedAt: now(),
        })
      : original,
    examples,
    ambiguous,
    omitted,
    added,
  };
}

const exampleIndex = new WeakMap<Example[], Map<string, Example[]>>();
function examplesFor(examples: Example[], wordId: string) {
  let index = exampleIndex.get(examples);
  if (!index) {
    index = new Map();
    for (const example of examples)
      for (const id of example.vocabularyIds) {
        const list = index.get(id);
        if (list) list.push(example);
        else index.set(id, [example]);
      }
    exampleIndex.set(examples, index);
  }
  return index.get(wordId) ?? [];
}

/** Plain summary of what the chosen action applies to an existing word. */
export function describeAction(row: ImportRow, preview: Pick<PackPreview, 'library' | 'examples'>) {
  const word = preview.library.find((w) => w.id === row.targetId);
  if (!row.entry || !word || !['link', 'add', 'add-and-link'].includes(row.action)) return;
  const plan = planExisting(word, row.entry, examplesFor(preview.examples, word.id), {
    add: row.action !== 'link',
    senseMap: row.senseMap,
  });
  const parts = [
    plan.word.readings.length > word.readings.length && `additional readings`,
    plan.added.meanings && `${plan.added.meanings} meanings`,
    plan.added.answers && `${plan.added.answers} accepted answers`,
    plan.added.examples && `${plan.added.examples} sentences`,
    plan.added.tags && `${plan.added.tags} tags`,
    plan.word.source !== word.source && 'a source',
    plan.added.notes && 'a note',
  ].filter(Boolean);
  return {
    plan,
    word,
    text: [
      parts.length ? `Adds ${parts.join(', ')}.` : 'No content changes.',
      plan.omitted ? `${plan.omitted} sentences for meanings not added are not imported.` : '',
    ]
      .filter(Boolean)
      .join(' '),
  };
}

/** Durable receipt key for one source in one destination (A35). */
async function receiptKey(preview: PackPreview, name: string, folderId?: string) {
  const text = JSON.stringify([
    name,
    preview.description,
    folderId ?? '',
    preview.rows.map((row) => [row.raw, !!row.excluded]),
  ]);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return (
    'pack-import:' +
    Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
  );
}
interface Receipt {
  packId: string;
  folderId: string | null;
  name: string;
  /** Word each preview row resolved to, or null when skipped or excluded. */
  words: (string | null)[];
}

export async function importPack(preview: PackPreview, folderId?: string) {
  return (await importPackWithReceipt(preview, folderId)).packId;
}

export async function importPackWithReceipt(
  preview: PackPreview,
  folderId?: string,
  archive?: ArchivePlacement,
) {
  const name = preview.name.trim();
  if (!name && !preview.destination) throw new Error('Enter a pack name.');
  if (preview.rows.some((row) => row.status === 'invalid' && !row.excluded))
    throw new Error('Correct or exclude invalid rows first.');
  const destination = archive ? 'library' : preview.destination;
  const key = destination ? undefined : await Dexie.waitFor(receiptKey(preview, name, folderId));
  return db.transaction('rw', db.tables, async () => {
    const existing =
      typeof destination === 'object' ? await db.packs.get(destination.packId) : undefined;
    if (typeof destination === 'object' && !existing)
      throw new Error('This pack was removed. Choose another destination.');
    if ((!destination || archive) && folderId && !(await db.folders.get(folderId)))
      throw new Error('This folder was removed. Choose another destination.');
    const active = preview.rows;
    const entries = active.map((row) => row.raw);
    const library = await db.words.toArray();
    const rechecked = reviewPack(
      { name, vocabulary: entries, separateEntries: preview.separateEntries },
      library,
    ).rows;
    const stable = new Map(library.map((word) => [word.id, word]));
    // A create-only import needs no existing sentences. Share one immutable snapshot between
    // receipt verification and linking, and index additions separately for repeated targets.
    const liveExamples = active.some(
      (row) => !row.excluded && row.action !== 'skip' && row.action !== 'create',
    )
      ? await db.examples.toArray()
      : [];
    const appended = new Map<string, Example[]>();
    // An exact repeat of a still-valid earlier import into the same destination reuses its pack.
    const stored = key ? await db.metadata.get(key) : undefined;
    const receipt = stored ? (JSON.parse(stored.value) as Receipt) : undefined;
    const pack = receipt && (await db.packs.get(receipt.packId));
    if (
      receipt &&
      pack &&
      (pack.folderId ?? null) === (folderId ?? null) &&
      pack.name === name &&
      receipt.words.length === active.length &&
      receipt.words.every((id) => !id || stable.get(id)?.packIds.includes(pack.id)) &&
      active.every((row, i) => {
        if (row.excluded || row.action === 'skip') return true;
        return (
          row.action === 'link' &&
          !!row.entry &&
          row.targetId === receipt.words[i] &&
          stable.has(row.targetId)
        );
      })
    ) {
      const unchanged = active.every((row, i) => {
        if (row.excluded || row.action === 'skip' || !row.entry) return true;
        const word = stable.get(receipt.words[i]!)!;
        const plan = planExisting(
          word,
          packEntrySchema.parse(entries[i]),
          examplesFor(liveExamples, word.id),
          { add: false, senseMap: row.senseMap },
        );
        return plan.word === word && !plan.examples.length && !plan.ambiguous.length;
      });
      if (unchanged) return { packId: pack.id, reused: true };
    }
    const packId = existing?.id ?? (destination === 'library' ? undefined : uid());
    const memberOf = packId ? [packId] : [];
    const excluded = new Set(
      (await readExclusions(db.metadata))
        .filter((row) => row.packId === packId)
        .map((row) => row.wordId),
    );
    if (existing) await recordPackUnlocks([existing.id]);
    const changed = new Map<string, Word>();
    const examples: Example[] = [];
    const order = new Set<string>();
    const resolved: (string | null)[] = active.map(() => null);
    for (const [i, row] of active.entries()) {
      if (row.action === 'skip' || row.excluded) continue;
      const entry = packEntrySchema.parse(entries[i]);
      const live = rechecked[i];
      if (
        live.status !== row.status ||
        live.withinFile ||
        JSON.stringify(live.candidates.map(signature).sort()) !==
          JSON.stringify(row.candidates.map(signature).sort())
      )
        throw new Error('The library or import selection changed. Review the pack again.');
      if (row.action === 'create') {
        if (row.status !== 'new' && row.status !== 'review')
          throw new Error('Existing entries can be linked or given an additional meaning.');
        const id = uid();
        const timestamp = now();
        const { meanings, examples: general, ...writtenForm } = entry;
        const word = addMeanings(
          {
            ...wordSchema.parse({
              ...writtenForm,
              meaningDetails: wordAnswersDetail(entry.wordAnswers ?? []),
              id,
              meanings: [meanings[0].meaning],
              createdAt: timestamp,
              updatedAt: timestamp,
              packIds: memberOf,
            }),
            meanings: [],
          },
          meanings,
          examples,
        );
        changed.set(id, word);
        order.add(id);
        resolved[i] = id;
        for (const example of general ?? []) examples.push(importExample(example, id));
        continue;
      }
      const original = row.targetId && stable.get(row.targetId);
      if (!original || !row.candidates.some((word) => word.id === original.id))
        throw new Error('Choose an existing entry.');
      const word = changed.get(original.id) ?? original;
      const adding = row.action === 'add' || row.action === 'add-and-link';
      if (adding && !canAddMeaning(row, word))
        throw new Error(
          'Choose an entry with the same written form and reading and a new meaning.',
        );
      const plan = planExisting(
        word,
        entry,
        [...examplesFor(liveExamples, word.id), ...(appended.get(word.id) ?? [])],
        { add: adding, senseMap: row.senseMap },
      );
      if (plan.ambiguous.length)
        throw new Error(
          `Choose the existing meaning for each ambiguous imported meaning (entry ${i + 1}).`,
        );
      if (plan.examples.length) {
        const saved = appended.get(word.id) ?? [];
        saved.push(...plan.examples);
        appended.set(word.id, saved);
        examples.push(...plan.examples);
      }
      let next = plan.word;
      if (row.action === 'link' || row.action === 'add-and-link') {
        // A word excluded from the destination stays excluded; only its content is updated.
        if (!excluded.has(next.id)) {
          next = { ...next, packIds: [...new Set([...next.packIds, ...memberOf])] };
          order.add(next.id);
        }
        resolved[i] = next.id;
      }
      changed.set(next.id, next);
    }
    if (archive) {
      await db.examples.bulkAdd(examples);
      const imported = await placeArchive(
        archive,
        folderId,
        resolved,
        library,
        changed,
        examples.map((e) => e.id),
      );
      return { packId: '', reused: !imported };
    }
    if (existing)
      await db.packs.update(existing.id, {
        wordOrder: [...new Set([...(existing.wordOrder ?? []), ...order])],
      });
    else if (packId)
      await db.packs.add({
        id: packId,
        name,
        description: preview.description,
        folderId,
        starter: false,
        wordOrder: [...order],
      });
    await db.words.bulkPut([...changed.values()]);
    await db.examples.bulkAdd(examples);
    if (existing) await recordPackUnlocks([existing.id]);
    if (key)
      await db.metadata.put({
        key,
        value: JSON.stringify({
          packId: packId!,
          folderId: folderId ?? null,
          name,
          words: resolved,
        } satisfies Receipt),
      });
    await recordRollback(
      existing || !packId
        ? `${changed.size} ${changed.size === 1 ? 'word' : 'words'}${existing ? ` into ${existing.name}` : ''}`
        : name,
      { words: library, examples: [], packs: existing ? [existing] : [] },
      {
        words: changed.keys(),
        examples: examples.map((example) => example.id),
        packs: memberOf,
      },
      key,
    );
    // No pack is created or changed for a library-only destination.
    return { packId: packId ?? '', reused: false };
  });
}
