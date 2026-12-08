import { unresolvedSense } from '../domain/meanings';
import { GENERATION_KEY, freshGeneration } from '../study/generation';
import { MAX_IMPORT_BYTES, importTooLarge } from './limits';
import { uniqueTags } from '../domain/tags';
import { cleanCheckpoint, cleanCorrection, cleanSession } from '../domain/legacyVocabulary';
import { checkpointSchema, correctionSchema } from '../practice/undoModels';
import { reconcileHistoricalReviews } from '../guided/reconcile';
import { withBackupLock } from '../backup/lock';
import { studyTimeSchema } from '../study/ledger';
import { canUndo, undoGuard } from '../practice/undo';
import Papa from 'papaparse';
import { timed } from '../app/startup';
import { z } from 'zod';
import { db } from '../db/database';
import { unresolvedDuplicate } from './duplicates';
import { packLearningSchema } from '../guided/models';
import {
  wordSchema,
  meaningDetailSchema,
  packSchema,
  packFolderSchema,
  exampleSchema,
  sessionSchema,
  attemptSchema,
  settingsSchema,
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
      const example = exampleSchema.parse({
        ...input,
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
  }));
}
export function download(data: BlobPart, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  // Some browsers ignore clicks on anchors outside the document.
  a.hidden = true;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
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
  };
  columns.forEach((c) => instructions.addRow({ column: c, description: descriptions[c] }));
  instructions.addRow({
    column: 'Sentences',
    description:
      'vocabulary_ids: JSON array of stable IDs; target_vocabulary_id: one of those IDs; target_surface: exact expression; context_meanings: JSON accepted English definitions; segments: explicit text/blank/acceptedAnswers objects reconstructing the sentence, exactly one target blank; distractors: optional JSON authored wrong forms; explanation: optional text. Blank answers include every accepted conjugation/kana form. Completion normally shows the translation as context. japanese_only: optional true/false author approval for sufficiently disambiguated Japanese-only prompts. No inferred grammar.',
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
export const backupSchema = z.object({
  format: z.literal('kotoba'),
  version: z.union([
    z.literal(1),
    z.literal(2),
    z.literal(3),
    z.literal(4),
    z.literal(5),
    z.literal(6),
    z.literal(7),
    z.literal(8),
    z.literal(9),
    z.literal(10),
    z.literal(11),
    z.literal(12),
    z.literal(13),
  ]),
  exportedAt: z.string(),
  words: z.array(wordSchema).max(100000),
  packs: z.array(packSchema),
  folders: z.array(packFolderSchema).default([]),
  examples: z.array(exampleSchema),
  sessions: z.array(sessionSchema),
  attempts: z.array(attemptSchema),
  settings: z.array(settingsSchema),
  metadata: z.array(z.object({ key: z.string(), value: z.string() })),
  packLearning: z.array(packLearningSchema).default([]),
  undoCheckpoints: z.array(checkpointSchema).default([]),
  corrections: z.array(correctionSchema).default([]),
  studyTime: z.array(studyTimeSchema).default([]),
});
export type Backup = z.infer<typeof backupSchema>;
export async function createBackup(): Promise<Backup> {
  return timed('snapshot-read', () =>
    db.transaction('r', db.tables, async () => ({
      format: 'kotoba' as const,
      version: 13 as const,
      exportedAt: now(),
      words: await db.words.toArray(),
      packs: await db.packs.toArray(),
      folders: await db.folders.toArray(),
      examples: await db.examples.toArray(),
      sessions: (await db.sessions.toArray()).map(cleanSession),
      attempts: await db.attempts.toArray(),
      settings: (await db.settings.toArray()).map((s) => ({
        ...s,
        pronunciation: s.pronunciation ? { ...s.pronunciation, voiceURI: '' } : undefined,
      })),
      metadata: await db.metadata.toArray(),
      packLearning: await db.packLearning.toArray(),
      undoCheckpoints: (
        await Promise.all(
          (await db.undoCheckpoints.toArray()).map(async (checkpoint) =>
            (await canUndo(checkpoint)) ? checkpoint : undefined,
          ),
        )
      ).flatMap((checkpoint) => (checkpoint ? [cleanCheckpoint(checkpoint)] : [])),
      corrections: (await db.corrections.toArray()).map(cleanCorrection),
      studyTime: await db.studyTime.toArray(),
    })),
  );
}
export function validateBackup(input: unknown) {
  const b = backupSchema.parse(input);
  if (b.version < 12 && b.undoCheckpoints.length) {
    const old = input as Backup;
    const previous = undoGuard(old.words, old.packs, old.examples);
    const current = undoGuard(b.words, b.packs, b.examples);
    for (const checkpoint of b.undoCheckpoints)
      if (checkpoint.guard === previous) checkpoint.guard = current;
  }
  b.sessions = reconcileHistoricalReviews(b.sessions, b.packLearning);
  checkBackup(b);
  return b;
}

/** Field-order-insensitive equality of JSON records; absent and undefined fields are equal. */
function sameRecord(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const left = a as Record<string, unknown>,
    right = b as Record<string, unknown>;
  const keys = (r: Record<string, unknown>) => Object.keys(r).filter((k) => r[k] !== undefined);
  const ka = keys(left);
  return ka.length === keys(right).length && ka.every((k) => sameRecord(left[k], right[k]));
}

/**
 * Semantic checks on an already parsed backup (A33). Lookups are indexed once per pass;
 * prospective Undo states reuse these checks without parsing the whole backup again.
 */
function checkBackup(b: Backup) {
  for (const key of [
    'words',
    'packs',
    'folders',
    'examples',
    'sessions',
    'attempts',
    'settings',
    'studyTime',
  ] as const) {
    const ids = b[key].map((r) => r.id);
    if (new Set(ids).size !== ids.length) throw new Error(`Duplicate IDs in ${key}.`);
  }
  const folderIds = new Set(b.folders.map((folder) => folder.id));
  if (b.packs.some((pack) => pack.folderId && !folderIds.has(pack.folderId)))
    throw new Error('A pack references a missing folder.');
  if (new Set(b.metadata.map((r) => r.key)).size !== b.metadata.length)
    throw new Error('Duplicate metadata keys.');
  if (b.version < 7 && b.sessions.some((s) => s.officialExam))
    throw new Error('Official pack exams require backup version 7.');
  if (b.version < 5 && (b.undoCheckpoints.length || b.corrections.length))
    throw new Error('Undo records require backup version 5.');
  if (b.version < 11 && b.studyTime.length)
    throw new Error('Study time requires backup version 11.');
  const generations = b.metadata.filter((row) => row.key === GENERATION_KEY);
  if (generations.length && (b.version < 13 || !generations[0].value))
    throw new Error('A study-time generation requires backup version 13.');
  if (
    new Set(b.undoCheckpoints.map((c) => c.scope)).size !== b.undoCheckpoints.length ||
    new Set(b.corrections.map((c) => c.id)).size !== b.corrections.length
  )
    throw new Error('Duplicate correction records.');
  const attemptsById = new Map(b.attempts.map((a) => [a.id, a]));
  const sessions = new Map(b.sessions.map((s) => [s.id, s]));
  const learningByPack = new Map(b.packLearning.map((p) => [p.packId, p]));
  for (const c of b.undoCheckpoints) {
    if (
      (!c.session && !(c.learning && c.word)) ||
      (c.session &&
        (!c.attemptId ||
          c.session.status !== 'active' ||
          c.expectedSession?.id !== c.session.id ||
          (c.session.config.mode && c.session.config.mode !== 'practice') ||
          c.session.config.guidedCheck)) ||
      (c.word && c.word.id !== c.expectedWord?.id)
    )
      throw new Error('Invalid undo checkpoint.');
    if (
      (c.attemptId && attemptsById.get(c.attemptId)?.sessionId !== c.session?.id) ||
      (c.session && !sessions.has(c.session.id)) ||
      (c.learning && !learningByPack.has(c.learning.packId))
    )
      throw new Error('Invalid undo reference.');
    if (
      (c.session &&
        c.scope !== (c.session.guided ? 'guided:' + c.session.guided.packId : 'practice')) ||
      (c.learning && c.scope !== 'guided:' + c.learning.packId)
    )
      throw new Error('Invalid undo scope.');
    const previousIds = new Set(c.learning?.groups.flatMap((g) => g.sessionIds) ?? []);
    if (
      c.createdSessions.some(
        (s) =>
          !s.guided ||
          s.guided.packId !== c.learning?.packId ||
          previousIds.has(s.id) ||
          s.id === c.session?.id ||
          !sessions.has(s.id),
      )
    )
      throw new Error('Invalid undo transition.');
    // Validate the prospective restored state too; untrusted checkpoints cannot revive invalid references.
    const created = new Set(c.createdSessions.map((s) => s.id));
    const packLearning = b.packLearning.map((p) =>
      p.packId === c.learning?.packId ? c.learning : p,
    );
    checkBackup({
      ...b,
      undoCheckpoints: [],
      words: b.words.map((w) => (w.id === c.word?.id ? c.word : w)),
      sessions: reconcileHistoricalReviews(
        b.sessions
          .filter((s) => !created.has(s.id))
          .map((s) => (s.id === c.session?.id ? c.session : s)),
        packLearning,
      ),
      attempts: b.attempts.filter((a) => a.id !== c.attemptId),
      packLearning,
    });
  }
  if (b.corrections.some((c) => c.id !== c.attempt.id || attemptsById.has(c.id)))
    throw new Error('Invalid correction audit.');
  const words = new Set(b.words.map((w) => w.id));
  const packs = new Set(b.packs.map((p) => p.id));
  if (b.sessions.filter((s) => s.status === 'active' && !s.guided).length > 1)
    throw new Error('Backup contains multiple active sessions.');
  const activeGuided = b.sessions.filter((s) => s.status === 'active' && s.guided);
  if (new Set(activeGuided.map((s) => s.guided!.packId)).size !== activeGuided.length)
    throw new Error('Backup contains conflicting guided sessions.');
  if (b.version < 4 && (b.packLearning.length || b.sessions.some((s) => s.guided)))
    throw new Error('Guided learning requires backup version 4.');
  if (new Set(b.packLearning.map((p) => p.packId)).size !== b.packLearning.length)
    throw new Error('Duplicate pack learning state.');
  for (const learning of b.packLearning) {
    if (!packs.has(learning.packId) && !learning.packDeleted)
      throw new Error('Unknown learning pack.');
    const groups = new Set<string>();
    const references = new Set<string>();
    const historicalIds = new Set(learning.groups.flatMap((g) => g.wordIds));
    if (learning.deletedVocabularyIds.some((id) => !historicalIds.has(id)))
      throw new Error('Invalid deleted learning reference.');
    for (const group of learning.groups) {
      if (
        group.resumeSessionId &&
        (!group.sessionIds.includes(group.resumeSessionId) ||
          sessions.get(group.resumeSessionId)?.status !== 'abandoned')
      )
        throw new Error('Invalid guided continuation.');
      if (
        groups.has(group.id) ||
        new Set(group.wordIds).size !== group.wordIds.length ||
        group.wordIds.some((id) => !words.has(id) && !learning.deletedVocabularyIds.includes(id)) ||
        Object.keys(group.introduced).some((id) => !group.wordIds.includes(id)) ||
        (group.revealedWordId &&
          (!group.wordIds.includes(group.revealedWordId) || group.introduced[group.revealedWordId]))
      )
        throw new Error('Invalid learning group.');
      groups.add(group.id);
      for (const id of group.sessionIds) {
        const session = sessions.get(id);
        if (
          references.has(id) ||
          session?.guided?.packId !== learning.packId ||
          session.guided.groupId !== group.id
        )
          throw new Error('Invalid guided session reference.');
        references.add(id);
      }
    }
  }
  for (const session of activeGuided)
    if (
      !b.packLearning.some(
        (p) =>
          p.packId === session.guided!.packId &&
          !p.packDeleted &&
          p.groups.some(
            (g) => g.id === session.guided!.groupId && g.sessionIds.includes(session.id),
          ),
      )
    )
      throw new Error('Missing active learning journey.');
  if (b.words.some((w) => w.packIds.some((id) => !packs.has(id))))
    throw new Error('Unknown pack reference.');
  if (b.examples.some((e) => e.vocabularyIds.some((id) => !words.has(id))))
    throw new Error('Unknown sentence vocabulary reference.');
  for (const s of b.sessions) {
    const deleted = new Set(b.version >= 3 ? s.deletedVocabularyIds : []);
    const snapshotIds = new Set(
      s.questions.flatMap((q) => [
        ...q.targets.map((w) => w.id),
        ...q.choices.map((c) => c.id),
        ...(q.example?.vocabularyIds ?? []),
      ]),
    );
    if (
      [...deleted].some((id) => !snapshotIds.has(id)) ||
      (s.status === 'active' && [...deleted].some((id) => !words.has(id)))
    )
      throw new Error('Invalid deleted vocabulary history reference.');
    if (
      s.index >= s.questions.length ||
      s.questions.some(
        (q) =>
          q.targets.some((w) => !words.has(w.id) && !deleted.has(w.id)) ||
          q.example?.vocabularyIds.some((id) => !words.has(id) && !deleted.has(id)),
      )
    )
      throw new Error('Invalid session question reference.');
    if (s.resolved.some((id) => !s.questions[s.index].targets.some((w) => w.id === id)))
      throw new Error('Invalid resolved target.');
  }
  const questions = new Map(
    b.sessions.map((s) => [s.id, new Map(s.questions.map((q) => [q.id, q]))]),
  );
  for (const a of b.attempts) {
    const s = sessions.get(a.sessionId);
    if (
      (!words.has(a.vocabularyId) &&
        !(b.version >= 3 && s?.deletedVocabularyIds?.includes(a.vocabularyId))) ||
      !questions
        .get(a.sessionId)
        ?.get(a.questionId)
        ?.targets.some((w) => w.id === a.vocabularyId)
    )
      throw new Error('Invalid attempt reference.');
  }
  for (const s of b.sessions) {
    if (!s.feedback) continue;
    const saved = attemptsById.get(s.feedback.id);
    if (!saved) throw new Error('Missing feedback attempt.');
    // Active feedback is rendered and advanced from; it must be this question's saved attempt.
    if (s.status !== 'active') continue;
    const question = s.questions[s.index];
    if (
      saved.sessionId !== s.id ||
      saved.questionId !== question.id ||
      !question.targets.some((w) => w.id === saved.vocabularyId) ||
      !sameRecord(saved, s.feedback)
    )
      throw new Error('Session feedback does not match its saved attempt.');
  }
}
export async function restoreBackup(input: unknown) {
  const b = validateBackup(input);
  await withBackupLock(() =>
    db.transaction('rw', db.tables, async () => {
      for (const t of db.tables) if (t.name !== 'deviceState') await t.clear();
      // Keep account binding and conflict recovery across portable restores.
      await db.deviceState.filter((row) => !row.key.startsWith('sync-')).delete();
      await db.words.bulkAdd(b.words);
      await db.packs.bulkAdd(b.packs);
      await db.folders.bulkAdd(b.folders);
      await db.examples.bulkAdd(b.examples);
      await db.sessions.bulkAdd(b.sessions);
      await db.attempts.bulkAdd(b.attempts);
      await db.settings.bulkAdd(b.settings);
      await db.metadata.bulkAdd(b.metadata);
      await db.packLearning.bulkAdd(b.packLearning);
      await db.undoCheckpoints.bulkAdd(b.undoCheckpoints);
      await db.corrections.bulkAdd(b.corrections);
      await db.studyTime.bulkAdd(b.studyTime);
      // The file's ledger is restored under a fresh generation, never the file's marker (A37).
      await db.metadata.put(freshGeneration());
    }),
  );
}
