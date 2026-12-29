import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../db/database';
import { WORD_ANSWERS_ID } from '../domain/meanings';
import { defaultSettings, type Example, type Session, type Word } from '../domain/models';
import { excludeFromPack } from '../vocabulary/exclusions';
import { attempt } from '../test-fixtures';
import { importSummary, resolveDuplicates } from './duplicates';
import {
  commitImport,
  exportVocabulary,
  importRemovals,
  omitInvalidRows,
  previewRows,
  previewSpreadsheet,
  readImport,
  rowChanges,
  updatePreview,
  type Row,
} from './files';
import { readRollback, undoImport } from './rollback';
import { mergeWord } from './rowMerge';

// v0.17.0 decision 48: omitted columns and blank cells keep the saved value in every path.
const t = '2026-01-01T00:00:00.000Z';
const eat: Word = {
  id: 'eat',
  japanese: '食べる',
  reading: 'たべる',
  readings: ['くう'],
  meanings: ['to eat', 'to live on'],
  meaningDetails: [
    { id: 'sense-eat', meaning: 'to eat', acceptedAnswers: ['eat', 'consume'] },
    { id: 'sense-live', meaning: 'to live on', acceptedAnswers: ['subsist'] },
    { id: WORD_ANSWERS_ID, meaning: 'Other accepted answers', acceptedAnswers: ['dine'] },
  ],
  acceptedJapanese: ['たべる'],
  notes: 'My private note.',
  notesHidden: true,
  source: 'Lesson 1',
  tags: ['verbs', 'food'],
  packIds: ['pack'],
  createdAt: t,
  updatedAt: t,
  archived: false,
  familiarity: 'partial',
  manuallyDifficult: true,
};
const sentence: Example = {
  id: 'sentence',
  japanese: '魚を食べる。',
  translation: 'I eat fish.',
  vocabularyIds: ['eat'],
  targetVocabularyId: 'eat',
  targetSurface: '食べる',
  meaningId: 'sense-eat',
  segments: [
    { text: '魚を', blank: false, acceptedAnswers: [] },
    { text: '食べる', blank: true, acceptedAnswers: ['食べる', 'たべる'] },
    { text: '。', blank: false, acceptedAnswers: [] },
  ],
  distractors: ['飲む', '見る'],
  explanation: 'A hidden sentence note.',
  explanationHidden: true,
};
const csv = (text: string) => new File([text], 'words.csv');
const read = (id = 'eat') => db.words.get(id);
const { updatedAt: _u, ...stable } = eat;

beforeEach(async () => {
  await db.delete();
  await db.open();
  await db.settings.put(defaultSettings);
  await db.packs.put({ id: 'pack', name: 'Basics', description: '', starter: false });
  await db.words.put(eat);
  await db.examples.put(sentence);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('spreadsheet updates keep what a file leaves out', () => {
  it('updates by ID with omitted columns without losing anything', async () => {
    const preview = await readImport(
      csv('id,meanings\neat,"[""to eat"",""to live on"",""to dine""]"'),
    );
    expect(preview.rows[0]).toMatchObject({ kind: 'update', action: 'update' });
    expect(rowChanges(preview.rows[0], preview)).toEqual({
      removed: [],
      added: ['Meanings: to dine'],
      changed: [],
    });
    await commitImport(preview);
    expect(await read()).toMatchObject({ ...stable, meanings: [...eat.meanings, 'to dine'] });
    expect(await db.examples.get('sentence')).toEqual(sentence);
  });

  it('treats blank cells and empty lists as unchanged', async () => {
    const preview = await previewRows([
      {
        id: 'eat',
        japanese: '食べる',
        reading: '',
        meanings: '',
        notes: '',
        tags: '[]',
        source: ' ',
        readings: '[]',
        accepted_japanese: '',
        meaning_details: '',
        notes_hidden: '',
      },
    ]);
    expect(preview.rows[0].kind).toBe('unchanged');
    expect(preview.clearable.map(({ column, entries }) => [column, entries])).toEqual([
      ['notes', 1],
      ['source', 1],
      ['tags', 1],
      ['readings', 1],
      ['accepted_japanese', 1],
      ['meaning_details', 1],
    ]);
  });

  it('keeps English alternatives, notes and links when a duplicate without ID is overwritten', async () => {
    const preview = resolveDuplicates(
      await readImport(
        csv('japanese,reading,meanings,tags\n食べる,たべる,to eat; to live on,verbs; daily'),
      ),
      'update',
    );
    expect(preview.rows[0].targetId).toBe('eat');
    expect(rowChanges(preview.rows[0], preview)).toEqual({
      removed: ['Tags: food'],
      added: ['Tags: daily'],
      changed: [],
    });
    await commitImport(preview);
    expect(await read()).toMatchObject({ ...stable, tags: ['verbs', 'daily'] });
    expect(await db.words.count()).toBe(1);
  });

  it('previews a removed meaning, keeps its answers for the word and reports its sentences', async () => {
    const preview = await previewRows([{ id: 'eat', meanings: 'to live on' }]);
    expect(rowChanges(preview.rows[0], preview)?.removed).toEqual([
      'Meanings: to eat',
      'Meaning link of 1 sentence (the text is kept; choose a meaning again)',
    ]);
    expect(importRemovals(preview)).toBe(1);
    await commitImport(preview);
    const word = (await read())!;
    expect(word.meaningDetails?.find((d) => d.id === 'sense-live')).toBeTruthy();
    expect(word.meaningDetails?.find((d) => d.id === WORD_ANSWERS_ID)?.acceptedAnswers).toEqual([
      'dine',
      'eat',
      'consume',
    ]);
    expect(await db.examples.get('sentence')).toEqual(sentence);
  });

  it('keeps sense identities when a file writes its own meaning details', async () => {
    await commitImport(
      await previewRows([
        {
          id: 'eat',
          meaning_details: JSON.stringify([
            { id: 'made-up', meaning: 'to eat', acceptedAnswers: ['eat', 'feed on'] },
          ]),
        },
      ]),
    );
    const details = (await read())!.meaningDetails!;
    expect(details.map((d) => d.id)).toEqual(['sense-eat', 'sense-live', WORD_ANSWERS_ID]);
    expect(details[0].acceptedAnswers).toEqual(['eat', 'feed on']);
  });

  it('keeps Japanese answers accepted for one meaning when an older file does not state them', () => {
    const [sense, ...rest] = eat.meaningDetails!;
    const saved = { ...eat, meaningDetails: [{ ...sense, acceptedJapanese: ['食う'] }, ...rest] };
    const answers = (id: string, acceptedJapanese?: string[]) =>
      mergeWord(
        saved,
        {
          meaningDetails: [
            {
              id,
              meaning: 'to eat',
              acceptedAnswers: ['eat'],
              ...(acceptedJapanese && { acceptedJapanese }),
            },
          ],
        },
        new Set(),
      ).meaningDetails!.find((detail) => detail.id === 'sense-eat');
    expect(answers('sense-eat')).toMatchObject({
      acceptedAnswers: ['eat'],
      acceptedJapanese: ['食う'],
    });
    expect(answers('from-the-file')?.acceptedJapanese).toEqual(['食う']);
    expect(answers('sense-eat', ['喰う'])?.acceptedJapanese).toEqual(['喰う']);
  });
  it('never reveals a hidden note through a changed note', async () => {
    await commitImport(await previewRows([{ id: 'eat', notes: 'A new private note.' }]));
    expect(await read()).toMatchObject({ notes: 'A new private note.', notesHidden: true });
  });

  it('clears a field only after the explicit choice, for the previewed entries', async () => {
    const first = await previewRows([{ id: 'eat', notes: '', tags: '' }]);
    expect(first.rows[0].action).toBe('skip');
    const cleared = await updatePreview(first, { clear: ['notes'] });
    expect(cleared.rows[0]).toMatchObject({ kind: 'update', action: 'update' });
    expect(rowChanges(cleared.rows[0], cleared)?.removed).toEqual(['Notes: “My private note.”']);
    await commitImport(cleared);
    expect(await read()).toMatchObject({ ...stable, notes: '' });
  });

  it('clears accepted answers without breaking meaning links', async () => {
    const preview = await updatePreview(await previewRows([{ id: 'eat', meaning_details: '' }]), {
      clear: ['meaning_details'],
    });
    await commitImport(preview);
    expect((await read())?.meaningDetails).toEqual([
      { id: 'sense-eat', meaning: 'to eat', acceptedAnswers: [] },
      { id: 'sense-live', meaning: 'to live on', acceptedAnswers: [] },
    ]);
  });

  it('keeps practice history, progress flags and an exclusion', async () => {
    await db.attempts.put(attempt(1, { vocabularyId: 'eat' }));
    await excludeFromPack('eat', 'pack');
    await commitImport(await previewRows([{ id: 'eat', packs: 'Basics', source: 'Lesson 2' }]));
    expect(await read()).toMatchObject({
      source: 'Lesson 2',
      packIds: [],
      familiarity: 'partial',
      manuallyDifficult: true,
    });
    expect(await db.attempts.count()).toBe(1);
  });
});

describe('workbook sentences', () => {
  const update = (row: Row) => previewSpreadsheet({ rows: [], sentences: [row] });
  it('keeps the blank, choices, meaning link and hidden note a sentence row leaves out', async () => {
    const preview = await update({
      id: 'sentence',
      translation: 'I am eating fish.',
      segments: '',
    });
    expect(preview.sentenceReplacements).toEqual(['sentence']);
    expect(preview.sentenceRemovals).toEqual({});
    await commitImport(preview);
    expect(await db.examples.get('sentence')).toEqual({
      ...sentence,
      translation: 'I am eating fish.',
    });
  });
  it('previews removals and clears notes only by choice', async () => {
    const preview = await update({
      id: 'sentence',
      distractors: '["飲む"]',
      explanation: '',
    });
    expect(preview.sentenceRemovals).toEqual({ sentence: ['wrong choices 見る'] });
    expect(preview.clearable).toEqual([
      { column: 'sentence.explanation', label: 'Sentence notes', entries: 1 },
    ]);
    const cleared = await updatePreview(preview, { clear: ['sentence.explanation'] });
    expect(cleared.sentenceRemovals.sentence).toContain('its note');
    expect((await db.examples.get('sentence'))?.explanation).toBe(sentence.explanation);
  });
  it('refuses a changed text that no longer fits the saved blank', async () => {
    await expect(update({ id: 'sentence', japanese: '肉を食べる。' })).rejects.toThrow(
      /its saved blank no longer fits/,
    );
  });
});

describe('partial errors, cancellation, retry and undo', () => {
  const rows: Row[] = [
    { id: 'eat', source: 'Lesson 9' },
    { japanese: '空', reading: '', meanings: 'sky' },
    { japanese: '海', reading: 'うみ', meanings: 'sea', packs: 'New pack' },
  ];
  const state = async () => ({
    words: await db.words.toArray(),
    packs: await db.packs.toArray(),
    examples: await db.examples.toArray(),
  });
  it('writes nothing with an invalid row, then imports the rest once it is left out', async () => {
    const before = await state();
    const preview = await previewRows(rows);
    expect(preview.rows[1].error).toBe('Add the reading.');
    await expect(commitImport(preview)).rejects.toThrow(/invalid rows/);
    expect(await state()).toEqual(before);
    const partial = omitInvalidRows(preview);
    expect(importSummary(partial)).toMatchObject({ new: 1, overwrite: 1, invalid: 0, omitted: 1 });
    await commitImport(partial);
    expect(await db.words.count()).toBe(2);
    // Retrying the same confirmed preview changes nothing twice.
    const after = await state();
    await expect(commitImport(partial)).rejects.toThrow(/changed after this preview/);
    expect(await state()).toEqual(after);
  });
  it('refuses to undo while a later sentence or an ended session uses an imported word', async () => {
    await commitImport(omitInvalidRows(await previewRows(rows)));
    const sea = (await db.words.toArray()).find((w) => w.japanese === '海')!;
    // A sentence added afterwards leaves the word's own record as it was imported.
    await db.examples.add({
      ...sentence,
      id: 'later',
      vocabularyIds: [sea.id],
      meaningId: undefined,
      targetVocabularyId: sea.id,
    });
    await expect(undoImport()).rejects.toThrow(/sentence .* added after the import/);
    expect(await db.words.get(sea.id)).toBeDefined();
    await db.examples.delete('later');
    // A session finished early keeps questions about the word without any answer.
    const session = {
      id: 'ended',
      status: 'abandoned',
      questions: [{ targets: [sea], choices: [] }],
    } as unknown as Session;
    await db.sessions.add(session);
    await expect(undoImport()).rejects.toThrow(/already practiced/);
    await db.sessions.clear();
    await undoImport();
    expect(await db.words.get(sea.id)).toBeUndefined();
  });
  it('undo never puts a word back into a pack deleted since the import', async () => {
    await db.words.update('eat', { packIds: ['pack', 'gone'] });
    await db.packs.add({ id: 'gone', name: 'Gone', description: '', starter: false });
    const row = await db.words.get('eat');
    await db.deviceState.put({
      key: 'import-rollback',
      value: {
        at: t,
        label: '1 word',
        words: [{ before: row, after: { ...row, packIds: ['pack'] } }],
        examples: [],
        packs: [],
      },
    });
    await db.words.update('eat', { packIds: ['pack'] });
    await db.packs.delete('gone');
    await undoImport();
    expect((await db.words.get('eat'))!.packIds).toEqual(['pack']);
  });
  it('undoes the last import exactly, and refuses once its content changed or was practiced', async () => {
    const before = await state();
    await commitImport(omitInvalidRows(await previewRows(rows)));
    expect((await readRollback())?.label).toBe('2 words');
    await undoImport();
    expect(await state()).toEqual(before);
    expect(await readRollback()).toBeUndefined();

    await commitImport(omitInvalidRows(await previewRows(rows)));
    const sea = (await db.words.toArray()).find((w) => w.japanese === '海')!;
    await db.attempts.put(attempt(1, { vocabularyId: sea.id }));
    const practiced = await state();
    await expect(undoImport()).rejects.toThrow(/already practiced/);
    await db.attempts.clear();
    await db.words.update('eat', { source: 'Edited since' });
    await expect(undoImport()).rejects.toThrow(/changed after the import/);
    expect((await state()).packs).toEqual(practiced.packs);
    expect(await db.words.count()).toBe(2);
  });
});

describe('packs that share a name', () => {
  beforeEach(async () => {
    await db.folders.bulkPut([
      { id: 'one', name: 'Course one' },
      { id: 'two', name: 'Course two' },
    ]);
    await db.packs.update('pack', { folderId: 'one' });
    await db.packs.put({
      id: 'other',
      folderId: 'two',
      name: 'Basics',
      description: '',
      starter: false,
    });
  });
  const sky = { japanese: '空', reading: 'そら', meanings: 'sky', packs: 'Basics' };
  it('asks which pack a shared name means and never picks one silently', async () => {
    const preview = await previewRows([sky]);
    expect(preview.sharedPackNames).toEqual([
      {
        name: 'Basics',
        candidates: [
          { id: 'other', label: 'Course two / Basics' },
          { id: 'pack', label: 'Course one / Basics' },
        ],
      },
    ]);
    await expect(commitImport(preview)).rejects.toThrow(/shared pack name/);
    await commitImport(await updatePreview(preview, { packChoices: { Basics: 'other' } }));
    expect((await db.words.where('japanese').equals('空').first())?.packIds).toEqual(['other']);
  });
  it('accepts a folder path and keeps a member of one of them where it is', async () => {
    await commitImport(await previewRows([{ ...sky, packs: 'Course one/Basics' }]));
    expect((await db.words.where('japanese').equals('空').first())?.packIds).toEqual(['pack']);
    const own = await previewRows([{ id: 'eat', packs: 'Basics', source: 'x' }]);
    expect(own.sharedPackNames).toEqual([]);
    await commitImport(own);
    expect((await read())?.packIds).toEqual(['pack']);
  });
});

describe('spreadsheet exports', () => {
  async function exported(format: 'csv' | 'xlsx', hiddenNotes?: boolean) {
    const files: Blob[] = [];
    vi.stubGlobal('document', {
      createElement: () => ({ click() {}, remove() {} }),
      body: { append() {} },
    });
    vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
      files.push(blob as Blob);
      return 'blob:synthetic';
    });
    await exportVocabulary(format, false, { hiddenNotes });
    vi.unstubAllGlobals();
    return new File([files[0]], `library.${format}`);
  }
  it.each(['csv', 'xlsx'] as const)(
    'round-trips an untouched %s export as unchanged',
    async (f) => {
      const preview = await readImport(await exported(f));
      expect(preview.rows.map((r) => r.kind)).toEqual(['unchanged']);
      expect(preview.sentenceReplacements).toEqual([]);
      expect(preview.examples).toHaveLength(f === 'xlsx' ? 1 : 0);
    },
  );
  it('leaves hidden notes out on request and keeps them on reimport', async () => {
    const file = await exported('xlsx', false);
    const preview = await readImport(file);
    expect(preview.source[0].notes).toBe('');
    expect(preview.sentenceSource?.[0].explanation).toBe('');
    expect(preview.source[0].notes_hidden).toBe('true');
    expect(preview.rows[0].kind).toBe('unchanged');
    await commitImport(resolveDuplicates(preview, 'update'));
    expect(await read()).toMatchObject({ notes: eat.notes, notesHidden: true });
    expect(await db.examples.get('sentence')).toEqual(sentence);
  });
});
