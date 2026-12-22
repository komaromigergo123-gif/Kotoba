import { z } from 'zod';
import { sameRecord } from '../domain/sameRecord';
import { download } from './download';
import { unresolvedSense } from '../domain/meanings';
import { MAX_IMPORT_BYTES, importTooLarge } from './limits';
import { utf8Length } from '../domain/utf8';
import { uniqueTags } from '../domain/tags';
import Papa from 'papaparse';
import { db } from '../db/database';
import { unresolvedDuplicate } from './duplicates';
import {
  clearableColumns,
  describeChanges,
  isBlankCell,
  mergeWord,
  resolvePackName,
  savedValue,
  type ClearableColumn,
  type RowChanges,
  type WordFields,
} from './rowMerge';
import { refreshFutureQuestions } from '../practice/editing';
import { recordRollback } from './rollback';
import { packLabels, packPath } from '../domain/packLabels';
import { shownNote, legacyDefinitions } from '../domain/notes';
import { recordPackUnlocks } from '../guided/progression';
import { readExclusions } from '../vocabulary/exclusionRows';
import {
  wordSchema,
  meaningDetailSchema,
  exampleSchema,
  now,
  uid,
  english,
  japanese,
  type Word,
  type Example,
  type Pack,
  type PackFolder,
} from '../domain/models';
export const columns = [
  'id',
  'japanese',
  'reading',
  'meanings',
  'accepted_japanese',
  'tags',
  'packs',
  'notes',
  'source',
  'readings',
  'manually_difficult',
  'meaning_details',
  'notes_hidden',
];
export const sentenceColumns = [
  'id',
  'japanese',
  'translation',
  'vocabulary_ids',
  'segments',
  'tiles',
  'target_vocabulary_id',
  'target_surface',
  'meaning_id',
  'context_meanings',
  'distractors',
  'explanation',
  'japanese_only',
  'explanation_hidden',
];
export type Row = Record<string, string>;
export interface PreviewRow {
  row: number;
  word?: Word;
  packNames: string[];
  kind: 'new' | 'update' | 'unchanged' | 'duplicate' | 'invalid';
  error?: string;
  candidates: Word[];
  action: 'new' | 'update' | 'skip';
  targetId?: string;
  /** The values this row states; omitted columns and blank cells are absent (decision 48). */
  fields?: WordFields;
  /** An invalid row the learner chose to leave out of the import. */
  omitted?: boolean;
  /** The destination changed after an earlier preview; the choice was reset for review (A34). */
  changed?: boolean;
}
export interface Preview {
  rows: PreviewRow[];
  examples: Example[];
  errors: string[];
  keepOverwrittenArchived?: boolean;
  /** Raw source rows, kept to refresh the preview against the current library. */
  source: Row[];
  /** Destinations as observed by this preview; null records an expected absence (A34). */
  snapshot: { words: Record<string, Word | null>; examples: Record<string, Example | null> };
  /** Sentence IDs in the file that change existing library sentences. */
  sentenceReplacements: string[];
  /** What replaced sentences lose, by sentence ID. */
  sentenceRemovals: Record<string, string[]>;
  /** Raw sentence rows of a workbook, kept to refresh the preview. */
  sentenceSource?: Row[];
  /** Columns whose blank cells clear the saved value; the learner's explicit choice. */
  clear: string[];
  /** Columns with blank cells over saved values, and how many entries each would clear. */
  clearable: { column: string; label: string; entries: number }[];
  /** Pack names in the file that several packs share, and the learner's choice for each. */
  sharedPackNames: { name: string; candidates: { id: string; label: string }[] }[];
  packChoices: Record<string, string>;
  /** Library sentences by target word, to report meaning links an overwrite would break. */
  linked: Map<string, Example[]>;
}
/** The library changed under a preview; the import was rolled back and needs a fresh confirmation. */
export class ImportChangedError extends Error {
  constructor(
    readonly rows: number[],
    readonly sentences: string[],
  ) {
    super(
      `The library changed after this preview (${[
        rows.length ? `rows ${rows.join(', ')}` : '',
        sentences.length ? `sentences ${sentences.join(', ')}` : '',
      ]
        .filter(Boolean)
        .join('; ')}). Nothing was imported. Review the refreshed preview and confirm again.`,
    );
    this.name = 'ImportChangedError';
  }
}
export const protectCsv = (s: string) => (/^(?:'|[\t\r\n]|\s*[=+@-])/.test(s) ? `'${s}` : s);
export const unprotectCsv = (s: string) =>
  s.startsWith("'") && /^(?:'|[\t\r\n]|\s*[=+@-])/.test(s.slice(1)) ? s.slice(1) : s;
/** A multi-value cell: a JSON list, or plain text with values separated by semicolons. */
const list = (s: string) => {
  const value = s.trim();
  if (!value) return [];
  if (!value.startsWith('['))
    return value
      .split(/[;；\n]/u)
      .map((item) => item.trim())
      .filter(Boolean);
  const parsed: unknown = JSON.parse(value);
  return z.array(z.string().trim().min(1)).parse(parsed);
};
const flag = (s: string | undefined) =>
  s?.trim() ? z.enum(['true', 'false']).parse(s.trim().toLowerCase()) === 'true' : undefined;

/** Only the values a row states (decision 48). */
function rowFields(r: Row): WordFields {
  const text = (key: string) => (isBlankCell(r[key]) ? undefined : r[key]);
  const values = (key: string) => (isBlankCell(r[key]) ? undefined : list(r[key]));
  const tags = values('tags');
  const details = text('meaning_details');
  return {
    japanese: text('japanese'),
    reading: text('reading'),
    readings: values('readings'),
    meanings: values('meanings'),
    meaningDetails: details ? z.array(meaningDetailSchema).parse(JSON.parse(details)) : undefined,
    acceptedJapanese: values('accepted_japanese'),
    tags: tags && uniqueTags(tags),
    notes: r.notes?.trim() ? r.notes : undefined,
    notesHidden: flag(r.notes_hidden),
    source: r.source?.trim() ? r.source : undefined,
  };
}

/** The entry an overwrite stores: the saved destination with the file's values applied. */
export function plannedWord(
  row: PreviewRow,
  preview: Pick<Preview, 'snapshot' | 'clear'>,
  target = preview.snapshot.words[row.targetId ?? row.word?.id ?? ''],
): Word | undefined {
  if (!row.word) return;
  if (row.action !== 'update' || !target || !row.fields) return row.word;
  return mergeWord(target, row.fields, new Set(preview.clear));
}

/** What an overwrite removes, adds and changes, for the preview. */
export function rowChanges(row: PreviewRow, preview: Preview): RowChanges | undefined {
  const target = preview.snapshot.words[row.targetId ?? row.word?.id ?? ''];
  if (row.action !== 'update' || !target) return;
  const next = plannedWord(row, preview, target);
  return next && describeChanges(target, next, preview.linked.get(target.id));
}

/** Counts of the saved values this import removes, shown before confirming. */
export const importRemovals = (preview: Preview) =>
  preview.rows.filter((row) => rowChanges(row, preview)?.removed.length).length +
  Object.keys(preview.sentenceRemovals).length;

const same = (a: Word, b: Word) =>
  JSON.stringify([
    a.japanese,
    a.reading,
    a.readings,
    a.meanings,
    a.meaningDetails,
    a.acceptedJapanese,
    a.tags,
    a.packIds,
    a.notes,
    a.notesHidden,
    a.source,
  ]) ===
  JSON.stringify([
    b.japanese,
    b.reading,
    b.readings,
    b.meanings,
    b.meaningDetails,
    b.acceptedJapanese,
    b.tags,
    b.packIds,
    b.notes,
    b.notesHidden,
    b.source,
  ]);
export async function previewRows(
  rows: Row[],
  examples: Example[] = [],
  options: {
    clear?: string[];
    packChoices?: Record<string, string>;
    sentenceSource?: Row[];
  } = {},
): Promise<Preview> {
  if (rows.length > 10000) throw new Error('Import limit: 10,000 vocabulary rows.');
  const [words, packs, folders] = await Promise.all([
    db.words.toArray(),
    db.packs.toArray(),
    db.folders.toArray(),
  ]);
  const clear = options.clear ?? [];
  const liveExamples = await db.examples.bulkGet(examples.map((e) => e.id));
  const linked = new Map<string, Example[]>();
  if (rows.length)
    await db.examples.each((example) => {
      if (!example.meaningId || !example.targetVocabularyId) return;
      const group = linked.get(example.targetVocabularyId);
      if (group) group.push(example);
      else linked.set(example.targetVocabularyId, [example]);
    });
  const snapshot: Preview['snapshot'] = {
    words: {},
    examples: Object.fromEntries(examples.map((e, i) => [e.id, liveExamples[i] ?? null])),
  };
  const ids = new Set<string>();
  const signatures = new Set<string>();
  const byId = new Map(words.map((w) => [w.id, w]));
  const bySignature = new Map<string, Word[]>();
  for (const w of words) {
    const key = JSON.stringify([japanese(w.japanese), japanese(w.reading)]);
    bySignature.set(key, [...(bySignature.get(key) ?? []), w]);
  }
  const changedExamples = examples.flatMap((next, i) => {
    const old = liveExamples[i];
    return old && !sameRecord(old, next) ? [{ old, next }] : [];
  });
  const shared = new Map<string, Preview['sharedPackNames'][number]>();
  const labels = packLabels(packs, folders);
  const blanks = new Map<string, Set<string>>();
  const result: Preview = {
    examples,
    errors: [],
    source: rows,
    snapshot,
    linked,
    clear,
    clearable: [],
    packChoices: options.packChoices ?? {},
    sharedPackNames: [],
    sentenceSource: options.sentenceSource,
    sentenceReplacements: changedExamples.map(({ next }) => next.id),
    sentenceRemovals: Object.fromEntries(
      changedExamples.flatMap(({ old, next }) => {
        const removed = sentenceRemovals(old, next);
        return removed.length ? [[next.id, removed]] : [];
      }),
    ),
    rows: rows.map((raw, i) => {
      const r = Object.fromEntries(
        Object.entries(raw).map(([k, v]) => [k.trim(), String(v ?? '')]),
      );
      try {
        const packNames = list(r.packs ?? '');
        const old = byId.get(r.id);
        const t = now();
        const fields = rowFields(r);
        const memberships = packNames.map((name) => {
          const match = resolvePackName(name, packs, folders, old?.packIds);
          if (!match.ids.length && match.candidates.length > 1)
            shared.set(name, {
              name,
              candidates: match.candidates.map(({ id }) => ({ id, label: labels.get(id)! })),
            });
          return match.ids.length ? match.ids : [`pending:${name}`];
        });
        const word = wordSchema.parse({
          id: r.id || uid(),
          ...(old
            ? mergeWord(old, fields, new Set(clear))
            : {
                ...fields,
                japanese: fields.japanese ?? '',
                reading: fields.reading ?? '',
                meanings: fields.meanings ?? [],
              }),
          packIds: [...new Set([...(old?.packIds ?? []), ...memberships.flat()])],
          createdAt: old?.createdAt ?? t,
          updatedAt: t,
          archived: old?.archived ?? false,
          manuallyDifficult: flag(r.manually_difficult),
        });
        if (r.id && ids.has(r.id)) throw new Error('Duplicate ID inside this file.');
        ids.add(word.id);
        const signature = JSON.stringify([
          japanese(word.japanese),
          japanese(word.reading),
          word.meanings.map(english).sort(),
        ]);
        if (!r.id && signatures.has(signature))
          throw new Error('Duplicate vocabulary row inside this file.');
        signatures.add(signature);
        const candidates =
          bySignature.get(JSON.stringify([japanese(word.japanese), japanese(word.reading)])) ?? [];
        if (r.id && !old) snapshot.words[r.id] = null;
        for (const candidate of old ? [old] : candidates) {
          snapshot.words[candidate.id] = candidate;
          for (const column of Object.keys(clearableColumns) as ClearableColumn[])
            if (column in r && isBlankCell(r[column]) && savedValue(candidate, column).length)
              blanks.set(column, (blanks.get(column) ?? new Set()).add(candidate.id));
        }
        const kind = old
          ? same(old, word)
            ? 'unchanged'
            : 'update'
          : candidates.length
            ? 'duplicate'
            : 'new';
        return {
          row: i + 2,
          word,
          fields,
          packNames,
          kind,
          candidates: old ? [old] : candidates,
          action: kind === 'duplicate' || kind === 'unchanged' ? 'skip' : old ? 'update' : 'new',
          targetId: old?.id ?? (candidates.length === 1 ? candidates[0].id : undefined),
        } satisfies PreviewRow;
      } catch (error) {
        return {
          row: i + 2,
          kind: 'invalid' as const,
          error: rowError(error),
          candidates: [],
          packNames: [],
          action: 'skip' as const,
        };
      }
    }),
  };
  result.sharedPackNames = [...shared.values()];
  result.clearable = (Object.keys(clearableColumns) as ClearableColumn[]).flatMap((column) => {
    const entries = blanks.get(column)?.size;
    return entries ? [{ column, label: clearableColumns[column], entries }] : [];
  });
  return result;
}

const requiredNames: Record<string, string> = {
  japanese: 'Japanese',
  reading: 'reading',
  meanings: 'English meaning',
};
function rowError(error: unknown) {
  if (error instanceof z.ZodError) {
    const missing = [
      ...new Set(error.issues.flatMap((issue) => requiredNames[String(issue.path[0])] ?? [])),
    ];
    if (missing.length) return `Add the ${missing.join(' and the ')}.`;
    return error.issues.map((issue) => `${issue.path.join('.')} — ${issue.message}`).join(' ');
  }
  if (error instanceof SyntaxError) return 'A list in this row is not valid JSON.';
  return error instanceof Error ? error.message : 'Invalid row';
}

function sentenceRemovals(old: Example, next: Example) {
  const removed: string[] = [];
  const gone = (before: string[] = [], after: string[] = []) =>
    before.filter((value) => !after.includes(value));
  const blank = (example: Example) => example.segments.find((segment) => segment.blank);
  if (blank(old) && !blank(next)) removed.push('its blank');
  else {
    const answers = gone(blank(old)?.acceptedAnswers, blank(next)?.acceptedAnswers);
    if (answers.length) removed.push(`accepted answers ${answers.join(', ')}`);
  }
  const choices = gone(old.distractors, next.distractors);
  if (choices.length) removed.push(`wrong choices ${choices.join(', ')}`);
  if (old.explanation?.trim() && !next.explanation?.trim()) removed.push('its note');
  if (old.meaningId && !next.meaningId) removed.push('its meaning link');
  const words = gone(old.vocabularyIds, next.vocabularyIds);
  if (words.length) removed.push(`${words.length} linked ${words.length === 1 ? 'word' : 'words'}`);
  return removed;
}

/** Sentence columns a learner can clear for blank cells. */
const clearableSentenceColumns: Record<string, string> = {
  explanation: 'Sentence notes',
  distractors: 'Wrong choices',
};
/** Sentence rows as records: blank cells of an existing sentence keep its saved values. */
async function readSentences(rows: Row[], clear: readonly string[]) {
  const live = await db.examples.bulkGet(rows.map((r) => r.id || ''));
  return rows.map((r, i) => {
    const old = r.id ? live[i] : undefined;
    const row = i + 2;
    const text = (key: string) => (isBlankCell(r[key]) ? undefined : r[key]);
    const kept = <T>(key: string, value: T | undefined, saved: T | undefined, empty: T) =>
      value !== undefined ? value : clear.includes(`sentence.${key}`) ? empty : saved;
    try {
      const japaneseText = text('japanese') ?? old?.japanese;
      const segments = text('segments');
      if (
        old?.segments.length &&
        !segments &&
        japaneseText !== old.japanese &&
        old.segments.some((segment) => segment.blank)
      )
        throw new Error(
          `Sentences row ${row}: the Japanese text changed, so its saved blank no longer fits. Fill in segments and target_surface, or restore the text.`,
        );
      const values = (key: string) => (text(key) ? list(r[key]) : undefined);
      return exampleSchema.parse({
        id: r.id || uid(),
        japanese: japaneseText,
        translation: text('translation') ?? old?.translation,
        vocabularyIds: values('vocabulary_ids') ?? old?.vocabularyIds ?? [],
        segments: segments
          ? JSON.parse(segments)
          : japaneseText === old?.japanese
            ? old!.segments
            : [],
        tiles: values('tiles') ?? old?.tiles ?? (old ? undefined : []),
        targetVocabularyId: text('target_vocabulary_id') ?? old?.targetVocabularyId,
        targetSurface: text('target_surface') ?? old?.targetSurface,
        meaningId: text('meaning_id') ?? old?.meaningId,
        contextMeanings:
          values('context_meanings') ?? old?.contextMeanings ?? (old ? undefined : []),
        distractors: kept(
          'distractors',
          values('distractors'),
          old ? old.distractors : [],
          [] as string[],
        ),
        japaneseOnly: flag(r.japanese_only) ?? old?.japaneseOnly,
        explanation: kept('explanation', text('explanation'), old ? old.explanation : '', ''),
        explanationHidden: flag(r.explanation_hidden) ?? old?.explanationHidden,
      });
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('Sentences row')) throw error;
      throw new Error(
        `Invalid Sentences row ${row}. Use JSON arrays for vocabulary_ids, segments and tiles.`,
      );
    }
  });
}

/** A workbook's own rows, before they are matched with the library. */
export interface SpreadsheetSource {
  rows: Row[];
  sentences: Row[];
}
export async function previewSpreadsheet(
  source: SpreadsheetSource,
  options: { clear?: string[]; packChoices?: Record<string, string> } = {},
) {
  if (!source.rows.length && !source.sentences.length)
    throw new Error('No vocabulary or sentence rows found.');
  const examples = await readSentences(source.sentences, options.clear ?? []);
  const preview = await previewRows(source.rows, examples, {
    ...options,
    sentenceSource: source.sentences,
  });
  const live = await db.examples.bulkGet(source.sentences.map((r) => r.id || ''));
  for (const [column, label] of Object.entries(clearableSentenceColumns)) {
    const entries = source.sentences.filter((r, i) => {
      const saved = live[i]?.[column as 'explanation' | 'distractors'];
      return column in r && isBlankCell(r[column]) && !!saved?.length;
    }).length;
    if (entries) preview.clearable.push({ column: `sentence.${column}`, label, entries });
  }
  return checkPreview(preview);
}

/** Applies a changed Clear or pack choice, keeping the learner's row decisions. */
export async function updatePreview(
  previous: Preview,
  change: { clear?: string[]; packChoices?: Record<string, string> },
) {
  return refreshPreview({ ...previous, ...change });
}

/** Leaves invalid rows out; every other row can still be imported. */
export const omitInvalidRows = (preview: Preview): Preview => ({
  ...preview,
  rows: preview.rows.map((row) => (row.kind === 'invalid' ? { ...row, omitted: true } : row)),
});

export async function readImport(file: File): Promise<Preview> {
  return previewSpreadsheet(await readSpreadsheet(file));
}
async function loadWorkbook(file: File) {
  const { default: ExcelJS } = await import('exceljs');
  const book = new ExcelJS.Workbook();
  try {
    const { compatibleWorkbook } = await import('./xlsx');
    await book.xlsx.load(await compatibleWorkbook(await file.arrayBuffer()));
  } catch (error) {
    if (error instanceof Error && error.name === 'WorkbookLimitError') throw error;
    throw new Error(
      'Could not read this Excel workbook. Choose a valid, unencrypted .xlsx file exported by your spreadsheet application. CSV is also supported.',
    );
  }
  return { book, ExcelJS };
}

/** The first worksheet of an ordinary workbook as cells; undefined for Kotoba's own workbook. */
export async function readWorkbookTable(file: File): Promise<string[][] | undefined> {
  const { book, ExcelJS } = await loadWorkbook(file);
  if (book.getWorksheet('Vocabulary')) return;
  const sheet = book.worksheets.find((ws) => ws.actualRowCount);
  if (!sheet) return [];
  if (sheet.rowCount > 10001) throw new Error('Worksheet exceeds 10,000 rows.');
  const cells: string[][] = [];
  sheet.eachRow((row, n) => {
    const values: string[] = [];
    row.eachCell((cell, column) => {
      if (cell.type === ExcelJS.ValueType.Formula)
        throw new Error(`Formula cells are not accepted (${sheet.name}, row ${n}).`);
      values[column - 1] = cell.text;
    });
    cells.push(Array.from(values, (value) => value ?? ''));
  });
  return cells;
}
/** Kotoba's own CSV and workbook columns, which can update entries and keep identities. */
export async function readSpreadsheet(file: File): Promise<SpreadsheetSource> {
  if (file.size > MAX_IMPORT_BYTES) throw importTooLarge();
  let rows: Row[] = [];
  let sentences: Row[] = [];
  if (file.name.toLowerCase().endsWith('.csv')) {
    const parsed = Papa.parse<Row>(await file.text(), {
      header: true,
      skipEmptyLines: 'greedy',
      transformHeader: (h) => h.replace(/^\uFEFF/, '').trim(),
      transform: (v) => unprotectCsv(v),
    });
    if (parsed.errors.length)
      throw new Error(parsed.errors.map((e) => `Row ${(e.row ?? 0) + 2}: ${e.message}`).join('; '));
    rows = parsed.data;
  } else if (file.name.toLowerCase().endsWith('.xlsx')) {
    const { book, ExcelJS } = await loadWorkbook(file);
    const sheet = book.getWorksheet('Vocabulary');
    if (!sheet) throw new Error('Missing Vocabulary worksheet.');
    if (sheet.rowCount > 10001) throw new Error('Import limit: 10,000 rows.');
    const sheetRows = (name: string) => {
      const ws = book.getWorksheet(name);
      if (!ws) return [];
      if (ws.rowCount > 10001) throw new Error('Worksheet exceeds 10,000 rows.');
      ws.eachRow((row, n) =>
        row.eachCell((cell) => {
          if (cell.type === ExcelJS.ValueType.Formula)
            throw new Error(`Formula cells are not accepted (${name}, row ${n}).`);
        }),
      );
      const headers = (ws.getRow(1).values as unknown[]).slice(1).map(String);
      const result: Row[] = [];
      ws.eachRow((row, n) => {
        if (n === 1) return;
        const obj: Row = {};
        headers.forEach((h, i) => {
          const c = row.getCell(i + 1);
          if (c.type === ExcelJS.ValueType.Formula)
            throw new Error(`Formula cells are not accepted (${name}, row ${n}).`);
          obj[h] = c.text;
        });
        if (Object.values(obj).some(Boolean)) result.push(obj);
      });
      return result;
    };
    rows = sheetRows('Vocabulary');
    sentences = sheetRows('Sentences');
  } else throw new Error('Choose a UTF-8 .csv or .xlsx file.');
  return { rows, sentences };
}
async function checkPreview(preview: Preview) {
  const examples = preview.examples;
  const validIds = new Set([
    ...(await db.words.toArray()).map((w) => w.id),
    ...preview.rows.flatMap((r) => (r.word ? [r.word.id] : [])),
  ]);
  for (const e of examples)
    if (e.vocabularyIds.some((id) => !validIds.has(id)))
      preview.errors.push(`Sentence ${e.id} references unknown vocabulary.`);
  for (const e of examples) {
    if (!e.meaningId || !e.targetVocabularyId) continue;
    const row = preview.rows.find(
      (r) => r.word?.id === e.targetVocabularyId && r.action !== 'skip',
    );
    const target = (row && plannedWord(row, preview)) ?? (await db.words.get(e.targetVocabularyId));
    if (target && (await newDanglingSense(target, e)))
      preview.errors.push(danglingSenseError(e.id));
  }
  return preview;
}
const danglingSenseError = (id: string) =>
  `Sentence ${id} links to a meaning its target does not have. Use a current meaning_id or leave it empty.`;
/** Imports never create a link to a missing sense; an existing unresolved link may be kept as is (A33). */
async function newDanglingSense(target: Word, example: Example) {
  if (!unresolvedSense(target, example)) return false;
  const live = await db.examples.get(example.id);
  return !(
    live?.meaningId === example.meaningId && live?.targetVocabularyId === example.targetVocabularyId
  );
}
const sameDestination = (a: Word | Example | null | undefined, b: Word | Example | null) =>
  a === undefined ? b === null : sameRecord(a, b);
/** Rows whose chosen destination or identity mapping is checked at commit. */
function checkedDestinations(row: PreviewRow, snapshot: Preview['snapshot']) {
  if (!row.word) return [];
  if (row.action === 'update') return [row.targetId ?? row.word.id];
  if (row.action === 'skip') return row.targetId ? [row.targetId] : [];
  return snapshot.words[row.word.id] === null ? [row.word.id] : [];
}
/** Recomputes a preview against the current library, keeping choices whose destinations are unchanged. */
export async function refreshPreview(previous: Preview): Promise<Preview> {
  const options = { clear: previous.clear, packChoices: previous.packChoices };
  const next = previous.sentenceSource
    ? await previewSpreadsheet(
        { rows: previous.source, sentences: previous.sentenceSource },
        options,
      )
    : await checkPreview(await previewRows(previous.source, previous.examples, options));
  const before = new Map(previous.rows.map((r) => [r.row, r]));
  return {
    ...next,
    keepOverwrittenArchived: previous.keepOverwrittenArchived,
    rows: next.rows.map((row) => {
      const old = before.get(row.row);
      if (row.kind === 'invalid') return { ...row, omitted: old?.omitted };
      if (!old || !row.word) return row;
      const ids = [...new Set([...row.candidates, ...old.candidates].map((w) => w.id))];
      const unchanged = ids.every((id) =>
        sameRecord(previous.snapshot.words[id] ?? null, next.snapshot.words[id] ?? null),
      );
      if (unchanged && (!old.targetId || row.candidates.some((w) => w.id === old.targetId)))
        return {
          ...row,
          // A row with nothing left to change (or newly changed by Clear) follows its new kind.
          action:
            old.kind === row.kind || old.action === 'new' || old.kind === 'duplicate'
              ? old.action
              : row.action,
          targetId: old.targetId,
        };
      return { ...row, changed: true };
    }),
  };
}
export async function commitImport(preview: Preview) {
  if (preview.errors.length || preview.rows.some((r) => r.kind === 'invalid' && !r.omitted))
    throw new Error('Resolve all invalid rows before importing.');
  if (preview.sharedPackNames.some(({ name }) => !preview.packChoices[name]))
    throw new Error('Choose which pack to use for every shared pack name.');
  if (preview.rows.some(unresolvedDuplicate))
    throw new Error(
      'Choose an existing candidate or create a separate entry for every unresolved duplicate.',
    );
  await db.transaction('rw', db.tables, async () => {
    // Recheck every previewed destination before any mutation (A34).
    const staleRows: number[] = [];
    for (const row of preview.rows)
      for (const id of checkedDestinations(row, preview.snapshot))
        if (!sameDestination(preview.snapshot.words[id], (await db.words.get(id)) ?? null)) {
          staleRows.push(row.row);
          break;
        }
    const staleSentences: string[] = [];
    for (const example of preview.examples)
      if (
        !sameDestination(
          preview.snapshot.examples[example.id],
          (await db.examples.get(example.id)) ?? null,
        )
      )
        staleSentences.push(example.id);
    if (staleRows.length || staleSentences.length)
      throw new ImportChangedError(staleRows, staleSentences);
    const [packs, folders, exclusions] = await Promise.all([
      db.packs.toArray(),
      db.folders.toArray(),
      readExclusions(db.metadata),
    ]);
    const excluded = new Set(exclusions.map((row) => JSON.stringify([row.packId, row.wordId])));
    const before = {
      packs: packs.map((pack) => ({ ...pack })),
      words: (await db.words.bulkGet(preview.rows.map((r) => r.targetId ?? ''))).flatMap(
        (word) => word ?? [],
      ),
      examples: (await db.examples.bulkGet(preview.examples.map((e) => e.id))).flatMap(
        (example) => example ?? [],
      ),
    };
    // Joining a pack changes its average; access already earned stays (as in the bulk action).
    const affectedPacks = [
      ...new Set(
        preview.rows.flatMap((row) =>
          row.action === 'skip'
            ? []
            : row.packNames.flatMap((name) => [
                ...resolvePackName(name, packs, folders).candidates.map((pack) => pack.id),
              ]),
        ),
      ),
    ];
    await recordPackUnlocks(affectedPacks);
    const sourceOrders = new Map<string, { ids: string[]; seen: Set<string> }>();
    const destinations = new Set<string>();
    const createdByName = new Map<string, string>();
    const remap = new Map<string, string>();
    for (const row of preview.rows)
      if (row.word) {
        if (remap.has(row.word.id)) throw new Error('Duplicate vocabulary ID inside this file.');
        if (row.action === 'new') remap.set(row.word.id, row.kind === 'new' ? row.word.id : uid());
        else if (row.targetId) {
          if (!(await db.words.get(row.targetId)))
            throw new Error(
              'A selected vocabulary entry no longer exists. Preview the file again.',
            );
          remap.set(row.word.id, row.targetId);
        }
      }
    for (const row of preview.rows) {
      if (row.action === 'skip' || !row.word) continue;
      const old =
        row.action === 'update' ? await db.words.get(row.targetId ?? row.word.id) : undefined;
      if (row.action === 'update' && !old) throw new Error('Choose an existing entry to update.');
      const packIds: string[] = [];
      for (const name of row.packNames) {
        const match = resolvePackName(name, packs, folders, old?.packIds);
        if (match.ids.length) {
          packIds.push(...match.ids);
          continue;
        }
        const choice = preview.packChoices[name];
        let p =
          choice && choice !== 'new'
            ? packs.find((p) => p.id === choice)
            : packs.find((p) => p.id === createdByName.get(name));
        if (!p && choice && choice !== 'new')
          throw new Error('A chosen pack no longer exists. Preview the file again.');
        if (!p) {
          p = { id: uid(), name, description: 'Imported pack', starter: false };
          await db.packs.add(p);
          packs.push(p);
          createdByName.set(name, p.id);
        }
        packIds.push(p.id);
      }
      const id = old?.id ?? remap.get(row.word.id)!;
      if (destinations.has(id)) throw new Error('Multiple rows resolve to the same vocabulary ID.');
      destinations.add(id);
      if (!old && (await db.words.get(id)))
        throw new Error('This ID now exists. Preview the file again.');
      await db.words.put(
        wordSchema.parse({
          ...(old && row.fields ? mergeWord(old, row.fields, new Set(preview.clear)) : row.word),
          id,
          // An exclusion from a pack is the learner's choice; a file never undoes it.
          packIds: [
            ...new Set([
              ...(old?.packIds ?? []),
              ...packIds.filter((packId) => !excluded.has(JSON.stringify([packId, id]))),
            ]),
          ],
          createdAt: old?.createdAt ?? row.word.createdAt,
          familiarity: old?.familiarity,
          manuallyDifficult: old ? old.manuallyDifficult : row.word.manuallyDifficult,
          difficultyRecovery: old ? old.difficultyRecovery : row.word.difficultyRecovery,
          archived: preview.keepOverwrittenArchived ? (old?.archived ?? false) : false,
          updatedAt: now(),
        }),
      );
      for (const packId of packIds) {
        const pack = packs.find((p) => p.id === packId)!;
        // Preserve intentional row order, including when an overwrite joins another pack.
        let order = sourceOrders.get(packId);
        if (!order) {
          order = { ids: [...(pack.wordOrder ?? [])], seen: new Set(pack.wordOrder) };
          sourceOrders.set(packId, order);
        }
        if (!order.seen.has(id)) {
          order.ids.push(id);
          order.seen.add(id);
        }
      }
    }
    for (const [packId, order] of sourceOrders)
      await db.packs.update(packId, { wordOrder: order.ids });
    const existingIds = new Set((await db.words.toArray()).map((w) => w.id));
    const sentenceIds = new Set<string>();
    for (const input of preview.examples) {
      // Hide note (v0.16.9): a file without the choice keeps it for an unchanged note.
      const current =
        input.explanationHidden === undefined ? await db.examples.get(input.id) : undefined;
      const example = exampleSchema.parse({
        ...input,
        ...(current?.explanationHidden !== undefined &&
        (current.explanation ?? '') === (input.explanation ?? '')
          ? { explanationHidden: current.explanationHidden }
          : {}),
        vocabularyIds: [...new Set(input.vocabularyIds.map((id) => remap.get(id) ?? id))],
        targetVocabularyId: input.targetVocabularyId
          ? (remap.get(input.targetVocabularyId) ?? input.targetVocabularyId)
          : undefined,
      });
      if (sentenceIds.has(example.id)) throw new Error('Duplicate sentence ID inside this file.');
      sentenceIds.add(example.id);
      if (example.vocabularyIds.some((id) => !existingIds.has(id)))
        throw new Error('A sentence references a skipped vocabulary entry.');
      const target = example.targetVocabularyId
        ? await db.words.get(example.targetVocabularyId)
        : undefined;
      if (target && (await newDanglingSense(target, example)))
        throw new Error(danglingSenseError(example.id));
      await db.examples.put(example);
    }
    await recordPackUnlocks(affectedPacks);
    await recordRollback(
      `${destinations.size} ${destinations.size === 1 ? 'word' : 'words'}`,
      before,
      {
        words: destinations,
        examples: sentenceIds,
        packs: [...sourceOrders.keys()],
      },
    );
    // Unanswered questions of running sessions use the corrected content, as after a direct edit
    // (v0.17.1); answered and revealed ones, exams and used assistance stay as they are.
    await refreshFutureQuestions();
  });
}
function toRows(words: Word[], packs: Pack[], folders: PackFolder[], hiddenNotes: boolean): Row[] {
  const names = new Map<string, number>();
  for (const { name } of packs) names.set(name, (names.get(name) ?? 0) + 1);
  const reference = (id: string) => {
    const pack = packs.find((p) => p.id === id);
    return pack && (names.get(pack.name) === 1 ? pack.name : packPath(pack, folders));
  };
  const keepsNote = (w: Word) =>
    hiddenNotes || !!shownNote(w.notes, w.notesHidden, w, legacyDefinitions(w));
  return words.map((w) => ({
    id: w.id,
    japanese: w.japanese,
    reading: w.reading,
    meanings: JSON.stringify(w.meanings),
    meaning_details: w.meaningDetails ? JSON.stringify(w.meaningDetails) : '',
    accepted_japanese: JSON.stringify(w.acceptedJapanese),
    tags: JSON.stringify(w.tags),
    packs: JSON.stringify(w.packIds.map(reference).filter(Boolean)),
    notes: keepsNote(w) ? w.notes : '',
    source: w.source,
    readings: JSON.stringify(w.readings),
    manually_difficult: w.manuallyDifficult === undefined ? '' : String(w.manuallyDifficult),
    notes_hidden: w.notesHidden === undefined ? '' : String(w.notesHidden),
  }));
}
/**
 * CSV holds words only; XLSX holds words and sentences (decision 55). Without hidden notes their
 * text is left out: the blank cell keeps the saved note when the file is imported again. Returns
 * a warning when the file exceeds the import budget; the export itself is never withheld.
 */
export async function exportVocabulary(
  format: 'csv' | 'xlsx',
  template = false,
  { hiddenNotes = true }: { hiddenNotes?: boolean } = {},
) {
  const [words, packs, examples, folders] = await Promise.all([
    db.words.toArray(),
    db.packs.toArray(),
    db.examples.toArray(),
    db.folders.toArray(),
  ]);
  const byId = new Map(words.map((word) => [word.id, word]));
  const keepsNote = (example: Example) => {
    if (hiddenNotes) return true;
    const word = byId.get(example.targetVocabularyId ?? example.vocabularyIds[0]);
    return word
      ? !!shownNote(
          example.explanation,
          example.explanationHidden,
          word,
          legacyDefinitions(word, example),
        )
      : !example.explanationHidden;
  };
  const warning = (bytes: number) =>
    bytes > MAX_IMPORT_BYTES ||
    words.length > 10000 ||
    (format === 'xlsx' && examples.length > 10000)
      ? 'This file exceeds the import limit of 10 MB or 10,000 rows, so Kotoba can’t import it again. Download a backup in Settings to keep a complete copy.'
      : undefined;
  const rows = template ? [] : toRows(words, packs, folders, hiddenNotes);
  if (format === 'csv') {
    const safe = rows.map((r) =>
      Object.fromEntries(Object.entries(r).map(([k, v]) => [k, protectCsv(v)])),
    );
    const text =
      '\uFEFF' +
      Papa.unparse({ fields: columns, data: safe.map((r) => columns.map((c) => r[c] ?? '')) });
    download(text, 'kotoba-vocabulary.csv', 'text/csv;charset=utf-8');
    return warning(utf8Length(text));
  }
  const { default: ExcelJS } = await import('exceljs');
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('Vocabulary');
  sheet.columns = columns.map((key) => ({ header: key, key, width: key === 'meanings' ? 40 : 22 }));
  rows.forEach((r) => sheet.addRow(r));
  const sentences = book.addWorksheet('Sentences');
  sentences.columns = sentenceColumns.map((key) => ({ header: key, key, width: 30 }));
  if (!template)
    examples.forEach((e) =>
      sentences.addRow({
        id: e.id,
        japanese: e.japanese,
        translation: e.translation,
        vocabulary_ids: JSON.stringify(e.vocabularyIds),
        segments: JSON.stringify(e.segments),
        tiles: JSON.stringify(e.tiles ?? []),
        target_vocabulary_id: e.targetVocabularyId ?? '',
        target_surface: e.targetSurface ?? '',
        meaning_id: e.meaningId ?? '',
        context_meanings: JSON.stringify(e.contextMeanings ?? []),
        distractors: JSON.stringify(e.distractors ?? []),
        explanation: keepsNote(e) ? (e.explanation ?? '') : '',
        japanese_only: e.japaneseOnly === undefined ? '' : String(e.japaneseOnly),
        explanation_hidden: e.explanationHidden === undefined ? '' : String(e.explanationHidden),
      }),
    );
  const instructions = book.addWorksheet('Instructions');
  instructions.columns = [
    { header: 'Column', key: 'column', width: 24 },
    { header: 'Format / example', key: 'description', width: 100 },
  ];
  const descriptions: Record<string, string> = {
    id: 'Optional stable ID. Exported IDs update the same word without changing history; blank or missing cells keep the saved values.',
    japanese: 'Required written form: 食べる',
    reading: 'Required primary kana reading: たべる',
    meanings: 'Required: to eat; eat — or a JSON array: ["to eat","eat"]',
    accepted_japanese: 'Accepted variants, separated by semicolons or as a JSON array',
    readings: 'Alternate kana readings, separated by semicolons or as a JSON array',
    tags: 'everyday; food — or a JSON array: ["everyday"]',
    packs:
      'Pack names: Everyday; Travel — or a JSON array. Use Folder/Pack for packs that share a name',
    notes: 'Optional plain text',
    source: 'Optional plain text',
    notes_hidden: 'Hide note: true or false; empty keeps the current choice',
  };
  columns.forEach((c) => instructions.addRow({ column: c, description: descriptions[c] }));
  instructions.addRow({
    column: 'Sentences',
    description:
      'vocabulary_ids: JSON array of stable IDs; target_vocabulary_id: one of those IDs; target_surface: exact expression; context_meanings: JSON accepted English definitions; segments: explicit text/blank/acceptedAnswers objects reconstructing the sentence, exactly one target blank; distractors: optional JSON authored wrong forms; explanation: optional text; explanation_hidden: Hide note, true or false (empty keeps the current choice for an unchanged note). Blank answers include every accepted conjugation/kana form. Sentence completion always shows the translation. japanese_only: retired; kept only so earlier files round-trip, and not used. No inferred grammar.',
  });
  for (const s of [sheet, sentences, instructions]) {
    s.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    s.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF6554C0' } };
    s.views = [{ state: 'frozen', ySplit: 1 }];
  }
  const buffer = await book.xlsx.writeBuffer();
  download(
    buffer,
    template ? 'kotoba-template.xlsx' : 'kotoba-vocabulary.xlsx',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  );
  return template ? undefined : warning(buffer.byteLength);
}
