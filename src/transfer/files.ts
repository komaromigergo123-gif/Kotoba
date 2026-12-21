import { z } from 'zod';
import { sameRecord } from '../domain/sameRecord';
import { download } from './download';
import { unresolvedSense } from '../domain/meanings';
import { MAX_IMPORT_BYTES, importTooLarge } from './limits';
import { uniqueTags } from '../domain/tags';
import Papa from 'papaparse';
import { db } from '../db/database';
import { unresolvedDuplicate } from './duplicates';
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
type Row = Record<string, string>;
export interface PreviewRow {
  row: number;
  word?: Word;
  packNames: string[];
  kind: 'new' | 'update' | 'unchanged' | 'duplicate' | 'invalid';
  error?: string;
  candidates: Word[];
  action: 'new' | 'update' | 'skip';
  targetId?: string;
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
  /** Sentence IDs in the file that replace existing library sentences. */
  sentenceReplacements: string[];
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
const list = (s: string) => {
  if (!s.trim()) return [];
  const parsed: unknown = JSON.parse(s);
  return z.array(z.string().trim().min(1)).parse(parsed);
};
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
export async function previewRows(rows: Row[], examples: Example[] = []): Promise<Preview> {
  if (rows.length > 10000) throw new Error('Import limit: 10,000 vocabulary rows.');
  const [words, packs] = await Promise.all([db.words.toArray(), db.packs.toArray()]);
  const liveExamples = await db.examples.bulkGet(examples.map((e) => e.id));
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
  return {
    examples,
    errors: [],
    source: rows,
    snapshot,
    sentenceReplacements: examples.filter((_, i) => liveExamples[i]).map((e) => e.id),
    rows: rows.map((raw, i) => {
      const r = Object.fromEntries(
        Object.entries(raw).map(([k, v]) => [k.trim(), String(v ?? '')]),
      );
      try {
        const packNames = list(r.packs ?? '');
        const old = byId.get(r.id);
        const t = now();
        const word = wordSchema.parse({
          id: r.id || uid(),
          japanese: r.japanese,
          reading: r.reading,
          readings: list(r.readings ?? ''),
          meanings: list(r.meanings ?? ''),
          meaningDetails: r.meaning_details?.trim()
            ? z.array(meaningDetailSchema).parse(JSON.parse(r.meaning_details))
            : old?.meaningDetails,
          acceptedJapanese: list(r.accepted_japanese ?? ''),
          notes: r.notes ?? '',
          // Hide note (v0.16.9): an empty cell keeps the stored choice for unchanged notes.
          notesHidden: r.notes_hidden?.trim()
            ? z.enum(['true', 'false']).parse(r.notes_hidden.trim()) === 'true'
            : (r.notes ?? '') === old?.notes
              ? old?.notesHidden
              : undefined,
          source: r.source ?? '',
          tags: uniqueTags(list(r.tags ?? '')),
          packIds: packNames.map((n) => packs.find((p) => p.name === n)?.id ?? `pending:${n}`),
          createdAt: old?.createdAt ?? t,
          updatedAt: t,
          archived: old?.archived ?? false,
          manuallyDifficult: r.manually_difficult?.trim()
            ? z.enum(['true', 'false']).parse(r.manually_difficult.trim()) === 'true'
            : undefined,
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
        for (const candidate of old ? [old] : candidates) snapshot.words[candidate.id] = candidate;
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
          error: error instanceof Error ? error.message : 'Invalid row',
          candidates: [],
          packNames: [],
          action: 'skip' as const,
        };
      }
    }),
  };
}
export async function readImport(file: File): Promise<Preview> {
  if (file.size > MAX_IMPORT_BYTES) throw importTooLarge();
  let rows: Row[] = [];
  let examples: Example[] = [];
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
    examples = sheetRows('Sentences').map((r, i) => {
      try {
        return exampleSchema.parse({
          id: r.id || uid(),
          japanese: r.japanese,
          translation: r.translation,
          vocabularyIds: list(r.vocabulary_ids ?? ''),
          segments: JSON.parse(r.segments || '[]'),
          tiles: list(r.tiles ?? ''),
          targetVocabularyId: r.target_vocabulary_id || undefined,
          targetSurface: r.target_surface || undefined,
          meaningId: r.meaning_id || undefined,
          contextMeanings: list(r.context_meanings ?? ''),
          distractors: list(r.distractors ?? ''),
          japaneseOnly: r.japanese_only?.trim()
            ? z.enum(['true', 'false']).parse(r.japanese_only.trim()) === 'true'
            : undefined,
          explanation: r.explanation ?? '',
          explanationHidden: r.explanation_hidden?.trim()
            ? z.enum(['true', 'false']).parse(r.explanation_hidden.trim()) === 'true'
            : undefined,
        });
      } catch {
        throw new Error(
          `Invalid Sentences row ${i + 2}. Use JSON arrays for vocabulary_ids, segments and tiles.`,
        );
      }
    });
  } else throw new Error('Choose a UTF-8 .csv or .xlsx file.');
  if (!rows.length && !examples.length) throw new Error('No vocabulary or sentence rows found.');
  return checkPreview(await previewRows(rows, examples));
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
    const target = row?.word ?? (await db.words.get(e.targetVocabularyId));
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
  const next = await checkPreview(await previewRows(previous.source, previous.examples));
  const before = new Map(previous.rows.map((r) => [r.row, r]));
  return {
    ...next,
    keepOverwrittenArchived: previous.keepOverwrittenArchived,
    rows: next.rows.map((row) => {
      const old = before.get(row.row);
      if (!old || !row.word || row.kind === 'invalid') return row;
      const ids = [...new Set([...row.candidates, ...old.candidates].map((w) => w.id))];
      const unchanged = ids.every((id) =>
        sameRecord(previous.snapshot.words[id] ?? null, next.snapshot.words[id] ?? null),
      );
      if (unchanged && (!old.targetId || row.candidates.some((w) => w.id === old.targetId)))
        return { ...row, action: old.action, targetId: old.targetId };
      return { ...row, changed: true };
    }),
  };
}
export async function commitImport(preview: Preview) {
  if (preview.errors.length || preview.rows.some((r) => r.kind === 'invalid'))
    throw new Error('Resolve all invalid rows before importing.');
  if (preview.rows.some(unresolvedDuplicate))
    throw new Error(
      'Choose an existing candidate or create a separate entry for every unresolved duplicate.',
    );
  await db.transaction('rw', [db.words, db.packs, db.examples], async () => {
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
    const packs = await db.packs.toArray();
    const sourceOrders = new Map<string, { ids: string[]; seen: Set<string> }>();
    const destinations = new Set<string>();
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
        let p = packs.find((p) => p.name === name);
        if (!p) {
          p = { id: uid(), name, description: 'Imported pack', starter: false };
          await db.packs.add(p);
          packs.push(p);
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
          ...row.word,
          id,
          packIds: [...new Set([...(old?.packIds ?? []), ...packIds])],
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
  });
}
function toRows(words: Word[], packs: { id: string; name: string }[]): Row[] {
  return words.map((w) => ({
    id: w.id,
    japanese: w.japanese,
    reading: w.reading,
    meanings: JSON.stringify(w.meanings),
    meaning_details: w.meaningDetails ? JSON.stringify(w.meaningDetails) : '',
    accepted_japanese: JSON.stringify(w.acceptedJapanese),
    tags: JSON.stringify(w.tags),
    packs: JSON.stringify(
      w.packIds.map((id) => packs.find((p) => p.id === id)?.name).filter(Boolean),
    ),
    notes: w.notes,
    source: w.source,
    readings: JSON.stringify(w.readings),
    manually_difficult: w.manuallyDifficult === undefined ? '' : String(w.manuallyDifficult),
    notes_hidden: w.notesHidden === undefined ? '' : String(w.notesHidden),
  }));
}
export async function exportVocabulary(format: 'csv' | 'xlsx', template = false) {
  const [words, packs, examples] = await Promise.all([
    db.words.toArray(),
    db.packs.toArray(),
    db.examples.toArray(),
  ]);
  const rows = template ? [] : toRows(words, packs);
  if (format === 'csv') {
    const safe = rows.map((r) =>
      Object.fromEntries(Object.entries(r).map(([k, v]) => [k, protectCsv(v)])),
    );
    download(
      '\uFEFF' +
        Papa.unparse({ fields: columns, data: safe.map((r) => columns.map((c) => r[c] ?? '')) }),
      'kotoba-vocabulary.csv',
      'text/csv;charset=utf-8',
    );
    return;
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
        explanation: e.explanation ?? '',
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
    id: 'Optional stable ID. Exported IDs update the same word without changing history.',
    japanese: 'Required written form: 食べる',
    reading: 'Required primary kana reading: たべる',
    meanings: 'Required JSON array: ["to eat","eat"]',
    accepted_japanese: 'JSON array of explicitly accepted variants: []',
    readings: 'JSON array of alternate kana readings: []',
    tags: 'JSON array: ["everyday"]',
    packs: 'JSON array of pack names: ["Everyday"]',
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
  download(
    await book.xlsx.writeBuffer(),
    template ? 'kotoba-template.xlsx' : 'kotoba-vocabulary.xlsx',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  );
}
