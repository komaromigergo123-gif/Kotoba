import { beforeEach, describe, it, expect, vi } from 'vitest';
import { db, deletePack, deleteWord } from '../db/database';
import { starterWords } from '../domain/starter';
import { defaultConfig as adaptiveDefaults, defaultSettings } from '../domain/models';
import { startSession, submitAnswer } from '../practice/engine';
import {
  previewRows,
  commitImport,
  exportVocabulary,
  readImport,
  protectCsv,
  unprotectCsv,
} from './files';
import { createBackup, validateBackup } from '../backup/snapshot';
import { restoreBackup } from '../backup/restore';
const defaultConfig = { ...adaptiveDefaults, adaptive: false, maxRetries: 0 };
beforeEach(async () => {
  await db.delete();
  await db.open();
  await db.settings.put(defaultSettings);
});
const row = {
  japanese: '水',
  reading: 'みず',
  meanings: '["water"]',
  tags: '["everyday"]',
  packs: '["Essentials"]',
};
describe('transactional transfer and repository behavior', () => {
  it('imports explicit manual difficulty on new identities and preserves existing flags on overwrite', async () => {
    await commitImport(await previewRows([{ ...row, manually_difficult: 'true' }]));
    const original = (await db.words.toArray())[0];
    expect(original.manuallyDifficult).toBe(true);
    const next = await previewRows([
      { ...row, id: original.id, manually_difficult: 'false', notes: 'updated' },
    ]);
    next.rows[0].action = 'update';
    await commitImport(next);
    expect((await db.words.get(original.id))?.manuallyDifficult).toBe(true);
  });
  // v0.16.9 (D43): Hide note travels in notes_hidden; an older file without it keeps the choice
  // for an unchanged note, and a backup round trip keeps both note choices.
  it('round-trips Hide note through import, older files and backups', async () => {
    await commitImport(await previewRows([{ ...row, notes: 'A tip.', notes_hidden: 'false' }]));
    const word = (await db.words.toArray())[0];
    expect(word.notesHidden).toBe(false);
    const older = await previewRows([{ ...row, id: word.id, notes: 'A tip.' }]);
    expect(older.rows[0].kind).toBe('unchanged');
    const changed = await previewRows([{ ...row, id: word.id, notes: 'A new tip.' }]);
    changed.rows[0].action = 'update';
    await commitImport(changed);
    // v0.17.0 (48): a changed note without notes_hidden keeps the learner's choice.
    expect((await db.words.get(word.id))?.notesHidden).toBe(false);
    await db.words.update(word.id, { notesHidden: true });
    await db.examples.put({
      id: 'e1',
      japanese: '水を飲む。',
      translation: 'Drink water.',
      vocabularyIds: [word.id],
      segments: [],
      explanation: 'A sentence tip.',
      explanationHidden: false,
    });
    const backup = await createBackup();
    await db.words.update(word.id, { notesHidden: false });
    await restoreBackup(validateBackup(JSON.parse(JSON.stringify(backup))));
    expect((await db.words.get(word.id))?.notesHidden).toBe(true);
    expect((await db.examples.get('e1'))?.explanationHidden).toBe(false);
  });
  it('reversibly protects formula cells and literal leading apostrophes', () => {
    for (const value of [
      '=1+1',
      '+SUM(A1)',
      '-2',
      '@x',
      '\tvalue',
      '\nvalue',
      "'=literal",
      "''quoted",
      '水',
      'to eat',
      '  =1',
    ])
      expect(unprotectCsv(protectCsv(value))).toBe(value);
  });
  it('ends an affected interrupted session and preserves its snapshots on permanent deletion', async () => {
    await commitImport(await previewRows([row]));
    const s = await startSession({ ...defaultConfig, count: 1, exercises: ['ja-en-type'] });
    await deleteWord(s.questions[0].targets[0].id);
    expect(await db.words.count()).toBe(0);
    expect((await db.sessions.get(s.id))?.status).toBe('abandoned');
    expect((await db.sessions.get(s.id))?.questions).toEqual(s.questions);
    const backup = await createBackup();
    expect(validateBackup(backup)).toEqual(backup);
  });
  it('validates all rows, reports spreadsheet row numbers and refuses partial import', async () => {
    const p = await previewRows([row, { ...row, japanese: '' }]);
    expect(p.rows[1].row).toBe(3);
    expect(p.rows[1].kind).toBe('invalid');
    await expect(commitImport(p)).rejects.toThrow();
    expect(await db.words.count()).toBe(0);
  });
  it('conservatively flags duplicates without merging homographs', async () => {
    await commitImport(await previewRows([row]));
    const duplicate = await previewRows([row]);
    expect(duplicate.rows[0].kind).toBe('duplicate');
    expect(duplicate.rows[0].action).toBe('skip');
    const different = await previewRows([
      { ...row, reading: 'すい', meanings: '["Wednesday (abbreviation)"]' },
    ]);
    expect(different.rows[0].kind).toBe('new');
  });
  it('updates stable IDs while preserving attempts and immutable expected answers', async () => {
    await db.words.bulkAdd(starterWords());
    const s = await startSession({ ...defaultConfig, count: 1, exercises: ['ja-en-type'] });
    const q = s.questions[0];
    await submitAnswer(s.id, q.targets[0].id, q.expected[0], { hint: false, durationMs: 5 });
    const p = await previewRows([{ ...row, id: q.targets[0].id, meanings: '["updated meaning"]' }]);
    expect(p.rows[0].kind).toBe('update');
    await commitImport(p);
    expect(await db.attempts.count()).toBe(1);
    expect((await db.attempts.toArray())[0].expected).toEqual(q.expected);
  });
  it('supports CSV Unicode and JSON array round trips, including protected formula text', async () => {
    const csv = 'japanese,reading,meanings,notes\n水,みず,"[""water"",""drinking water""]",\'=1+1';
    const file = { name: 'words.csv', size: csv.length, text: async () => csv } as File;
    const p = await readImport(file);
    expect(p.rows[0].word?.meanings).toEqual(['water', 'drinking water']);
    expect(p.rows[0].word?.notes).toBe('=1+1');
    await commitImport(p);
    expect((await db.words.toArray())[0].japanese).toBe('水');
  });
  it('validates and imports explicit Japanese-only author approval from XLSX', async () => {
    const { default: ExcelJS } = await import('exceljs');
    const book = new ExcelJS.Workbook();
    const vocabulary = book.addWorksheet('Vocabulary');
    vocabulary.addRow(['id', 'japanese', 'reading', 'meanings']);
    vocabulary.addRow(['water', '水', 'みず', '["water"]']);
    const sentences = book.addWorksheet('Sentences');
    sentences.addRow([
      'id',
      'japanese',
      'translation',
      'vocabulary_ids',
      'target_vocabulary_id',
      'target_surface',
      'segments',
      'japanese_only',
    ]);
    sentences.addRow([
      'ice',
      '氷が溶けると水になります。',
      'When ice melts, it becomes water.',
      '["water"]',
      'water',
      '水',
      JSON.stringify([
        { text: '氷が溶けると', blank: false, acceptedAnswers: [] },
        { text: '水', blank: true, acceptedAnswers: ['水', 'みず'] },
        { text: 'になります。', blank: false, acceptedAnswers: [] },
      ]),
      'true',
    ]);
    const buffer = await book.xlsx.writeBuffer();
    const preview = await readImport({
      name: 'approved.xlsx',
      size: buffer.byteLength,
      arrayBuffer: async () => buffer,
    } as File);
    expect(preview.examples[0].japaneseOnly).toBe(true);
    await commitImport(preview);
    expect((await db.examples.get('ice'))?.japaneseOnly).toBe(true);
    sentences.getRow(2).getCell(8).value = 'yes';
    const invalid = await book.xlsx.writeBuffer();
    await expect(
      readImport({
        name: 'invalid.xlsx',
        size: invalid.byteLength,
        arrayBuffer: async () => invalid,
      } as File),
    ).rejects.toThrow();
    expect(await db.words.count()).toBe(1);
  });
  it('validates and atomically restores full backup with actual history', async () => {
    await commitImport(await previewRows([row]));
    const s = await startSession({ ...defaultConfig, count: 1, exercises: ['ja-en-type'] });
    await submitAnswer(s.id, s.questions[0].targets[0].id, 'water', { hint: false, durationMs: 2 });
    const backup = await createBackup();
    expect(validateBackup(backup)).toEqual(backup);
    await db.words.clear();
    await db.attempts.clear();
    await restoreBackup(backup);
    expect(await db.words.count()).toBe(1);
    expect(await db.attempts.count()).toBe(1);
    const bad = { ...backup, attempts: [{ ...backup.attempts[0], sessionId: 'missing' }] };
    await expect(restoreBackup(bad)).rejects.toThrow();
    expect(await db.attempts.count()).toBe(1);
  });
  it('removes packs without deleting vocabulary and permanently deletes practiced words', async () => {
    await commitImport(await previewRows([row]));
    const s = await startSession({ ...defaultConfig, count: 1, exercises: ['ja-en-type'] });
    const id = s.questions[0].targets[0].id;
    await submitAnswer(s.id, id, 'water', { hint: false, durationMs: 1 });
    const pack = (await db.packs.toArray())[0];
    await deletePack(pack.id);
    expect(await db.words.count()).toBe(1);
    expect((await db.words.get(id))?.packIds).toEqual([]);
    await deleteWord(id);
    expect(await db.words.count()).toBe(0);
    expect(await db.attempts.count()).toBe(1);
  });
});

describe('workbook instructions (AUD-08)', () => {
  it('describe japanese_only as retired and Sentence completion as always translated', async () => {
    const downloads: Blob[] = [];
    vi.stubGlobal('document', {
      createElement: () => ({ click() {}, remove() {} }),
      body: { append() {} },
    });
    vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
      downloads.push(blob as Blob);
      return 'blob:synthetic';
    });
    try {
      await exportVocabulary('xlsx', true);
    } finally {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    }
    const { default: ExcelJS } = await import('exceljs');
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(await downloads[0].arrayBuffer());
    const text = book
      .getWorksheet('Instructions')!
      .getSheetValues()
      .flat()
      .filter((value): value is string => typeof value === 'string')
      .join('\n');
    expect(text).toContain('Sentence completion always shows the translation.');
    expect(text).toContain('japanese_only: retired');
    expect(text).not.toContain('Japanese-only prompts');
  });
});
