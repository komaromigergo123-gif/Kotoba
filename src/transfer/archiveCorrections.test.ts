import JSZip from 'jszip';
import type { Table } from 'dexie';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../db/database';
import { allRows, observeRows, type Row } from '../db/tableObserver';
import { WORD_ANSWERS_ID, wordAnswersDetail } from '../domain/meanings';
import { defaultSettings, type Example, type Word } from '../domain/models';
import { excludeFromPack } from '../vocabulary/exclusions';
import { makeArchive } from './archive';
import { importBatch, preflight, type BatchItem } from './batch';
import { archiveFileName, makeNativePack, packEntrySchema, type NativePack } from './packFormat';
import {
  importPack,
  previewPackText,
  reviewPack,
  reviewPackInSlices,
  type ImportRow,
} from './packImport';
import { undoImport } from './rollback';

// v0.17.7 (D54): several packs in one ZIP, and corrections that keep what was learned.
const t = '2026-01-01T00:00:00.000Z';
const word = (
  id: string,
  japanese: string,
  reading: string,
  meaning: string,
  extra = {},
): Word => ({
  id,
  japanese,
  reading,
  readings: [],
  meanings: [meaning],
  meaningDetails: [{ id: `${id}-sense`, meaning, acceptedAnswers: [] }],
  acceptedJapanese: [],
  notes: '',
  source: '',
  tags: [],
  packIds: [],
  createdAt: t,
  updatedAt: t,
  archived: false,
  ...extra,
});
const sentence = (id: string, target: Word, japanese: string, extra = {}): Example => ({
  id,
  japanese,
  translation: `Translation of ${id}.`,
  vocabularyIds: [target.id],
  targetVocabularyId: target.id,
  targetSurface: target.japanese,
  meaningId: `${target.id}-sense`,
  segments: [],
  ...extra,
});
const water = word('water', '水', 'みず', 'water', { packIds: ['basics', 'travel'] });
const wednesday = word('wednesday', '水', 'みず', 'Wednesday (abbreviation)', {
  packIds: ['basics'],
});
const wake = word('wake', '起こす', 'おこす', 'to wake someone up', {
  packIds: ['basics'],
  meanings: ['to wake someone up', 'to cause (a problem)'],
  meaningDetails: [
    {
      id: 'wake-sense',
      meaning: 'to wake someone up',
      acceptedAnswers: ['to rouse'],
      acceptedJapanese: ['目を覚まさせる'],
    },
    { id: 'cause-sense', meaning: 'to cause (a problem)', acceptedAnswers: [] },
    ...wordAnswersDetail(['to raise']),
  ],
});
const shop = word('shop', '店', 'みせ', 'shop', { packIds: ['other', 'unfiled'] });

const ids = (...list: string[]) => new Set(list);
const everything = async () => ids(...(await db.packs.toArray()).map((pack) => pack.id));
const archive = async (selection?: Set<string>, options = {}) => {
  const data = await makeArchive([...(selection ?? (await everything()))], options);
  return new File([data], 'packs.zip');
};
/** The archive with one pack file changed, as an editor would leave it. */
async function edited(file: File, path: string, change: (pack: NativePack) => void) {
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const pack = JSON.parse(await zip.file(path)!.async('string')) as NativePack;
  change(pack);
  zip.file(path, JSON.stringify(pack));
  return new File([(await zip.generateAsync({ type: 'uint8array' })) as BlobPart], 'packs.zip');
}
const load = async (file: File) => (await preflight([{ file, path: file.name }]))[0];
const run = async (item: BatchItem) => {
  const [result] = await importBatch([item], { keepFolders: true });
  return result;
};
const rows = (item: BatchItem) => item.packs[0].rows;
const notes = (item: BatchItem) => rows(item).flatMap((row) => row.note ?? []);
const rowOf = (item: BatchItem, japanese: string) =>
  rows(item).find((row) => row.entry?.japanese === japanese)!;
const clear = () =>
  Promise.all([db.words, db.examples, db.packs, db.folders].map((table) => table.clear()));
const snapshot = async () => ({
  words: await db.words.toArray(),
  examples: await db.examples.toArray(),
  packs: await db.packs.toArray(),
  folders: await db.folders.toArray(),
});

beforeEach(async () => {
  await db.delete();
  await db.open();
  await db.settings.put(defaultSettings);
  await db.folders.bulkPut([
    { id: 'course', name: 'Course' },
    { id: 'lower', name: 'course' },
    { id: 'games', name: 'ゲーム / 用語' },
  ]);
  const pack = (id: string, name: string, folderId?: string, wordOrder?: string[]) => ({
    id,
    name,
    description: `About ${id}`,
    starter: false,
    ...(folderId ? { folderId } : {}),
    ...(wordOrder ? { wordOrder } : {}),
  });
  await db.packs.bulkPut([
    pack('basics', 'Basics', 'course', ['wake', 'wednesday', 'water']),
    pack('travel', 'Basics', 'course'),
    pack('other', 'Basics', 'lower'),
    pack('unfiled', 'CON'),
    pack('empty', '空', 'games'),
  ]);
  await db.words.bulkPut([water, wednesday, wake, shop]);
  await db.examples.bulkPut([
    sentence('drink', water, '水を飲む。', { vocabularyIds: ['water', 'shop'] }),
    sentence('drink-2', water, '冷たい水がほしい。'),
    sentence('day', wednesday, '水は休みだ。'),
    sentence('rouse', wake, '弟を起こす。'),
    sentence('problem', wake, '問題を起こす。', {
      meaningId: 'cause-sense',
      translation: 'I cause a problem.',
    }),
  ]);
});

describe('exporting several packs', () => {
  it('names folders and packs safely and once, and writes nothing', async () => {
    const before = await db.changeLog.count();
    const zip = await JSZip.loadAsync(await (await archive()).arrayBuffer());
    expect(Object.keys(zip.files).filter((name) => !name.endsWith('/'))).toEqual([
      'Course/Basics.kotoba.json',
      'Course/Basics (2).kotoba.json',
      'course (2)/Basics.kotoba.json',
      'ゲーム-用語/空.kotoba.json',
      'CON-pack.kotoba.json',
      'kotoba-packs.json',
    ]);
    expect(await db.changeLog.count()).toBe(before);
    expect(archiveFileName('ゲーム / 用語', new Date(2026, 0, 5))).toBe(
      'ゲーム-用語-2026-01-05.zip',
    );
  });

  it('holds authored content only, and leaves out hidden notes and inactive words by default', async () => {
    await db.words.update('water', {
      notes: 'Secret mnemonic',
      notesHidden: true,
      familiarity: 'familiar',
      manuallyDifficult: true,
    });
    await db.words.update('wake', { archived: true });
    await excludeFromPack('wednesday', 'basics');
    const text = async (options?: object) => {
      const zip = await JSZip.loadAsync(await (await archive(undefined, options)).arrayBuffer());
      const files = Object.values(zip.files).filter((file) => !file.dir);
      return (await Promise.all(files.map((file) => file.async('string')))).join('\n');
    };
    const plain = await text();
    expect(plain).not.toContain('Secret');
    expect(plain).not.toContain('起こす');
    expect(plain).not.toMatch(/familiar|difficult|attempt|session|createdAt|updatedAt/i);
    const full = await text({ hiddenNotes: true, inactive: true });
    expect(full).toContain('Secret');
    expect(full).toContain('起こす');
    expect(full).toContain('Wednesday');
  });
});

describe('importing into another library', () => {
  it('restores folders, packs, order, senses, answers and shared words and sentences', async () => {
    const file = await archive();
    await clear();
    const item = await load(file);
    expect(item.selected).toBe(true);
    // A word in two packs is reviewed once.
    expect(rows(item)).toHaveLength(4);
    expect(await db.words.count()).toBe(0);
    expect(await run(item)).toBe('Imported');
    const { words, examples, packs, folders } = await snapshot();
    expect(folders.map((folder) => folder.name).sort()).toEqual(
      ['Course', 'course', 'ゲーム / 用語'].sort(),
    );
    const place = (name: string) =>
      packs.filter((pack) => folders.find((f) => f.id === pack.folderId)?.name === name);
    expect(place('Course').map((pack) => pack.name)).toEqual(['Basics', 'Basics']);
    expect(place('ゲーム / 用語').map((pack) => pack.name)).toEqual(['空']);
    expect(packs.filter((pack) => !pack.folderId).map((pack) => pack.name)).toEqual(['CON']);
    // Two 水 entries stay two; the one in two packs stays one.
    expect(words.map((item) => item.meanings[0]).sort()).toEqual(
      ['water', 'Wednesday (abbreviation)', 'to wake someone up', 'shop'].sort(),
    );
    const find = (meaning: string) => words.find((item) => item.meanings[0] === meaning)!;
    expect(find('water').packIds).toHaveLength(2);
    expect(find('shop').packIds).toHaveLength(2);
    const [first] = place('Course').filter((pack) => pack.description === 'About basics');
    expect(first.wordOrder).toEqual([
      find('to wake someone up').id,
      find('Wednesday (abbreviation)').id,
      find('water').id,
    ]);
    expect(find('to wake someone up').meaningDetails).toMatchObject([
      { acceptedAnswers: ['to rouse'], acceptedJapanese: ['目を覚まさせる'] },
      { meaning: 'to cause (a problem)' },
      { id: WORD_ANSWERS_ID, acceptedAnswers: ['to raise'] },
    ]);
    expect(examples).toHaveLength(5);
    const shared = examples.find((item) => item.japanese === '水を飲む。')!;
    expect(new Set(shared.vocabularyIds)).toEqual(new Set([find('water').id, find('shop').id]));
    expect(shared.targetVocabularyId).toBe(find('water').id);
    expect(shared.meaningId).toBe(find('water').meaningDetails![0].id);
  });

  it('matches the same folders and packs when it is imported again', async () => {
    const file = await archive();
    await clear();
    await run(await load(file));
    const first = await snapshot();
    const log = await db.changeLog.count();
    expect(await run(await load(file))).toBe('Already imported');
    expect(await snapshot()).toEqual(first);
    expect(await db.changeLog.count()).toBe(log);
  });

  it('undoes the whole import, with the folders it made', async () => {
    const file = await archive();
    await clear();
    await run(await load(file));
    await undoImport();
    expect(await snapshot()).toEqual({ words: [], examples: [], packs: [], folders: [] });
  });

  it('uses directories as folders without a manifest', async () => {
    const zip = new JSZip();
    const pack = (name: string, japanese: string) =>
      JSON.stringify({
        format: 'kotoba-pack',
        version: 1,
        name,
        vocabulary: [{ japanese, reading: japanese, meanings: [{ meaning: `${name} word` }] }],
      });
    zip.file('Trips/Kyoto.json', pack('Kyoto', 'てら'));
    zip.file('Loose.kotoba.json', pack('Loose', 'うみ'));
    zip.file('__MACOSX/Trips/._Kyoto.json', 'x');
    zip.file('Trips/.DS_Store', 'x');
    const data = await zip.generateAsync({ type: 'uint8array' });
    await run(await load(new File([data as BlobPart], 'a.zip')));
    const folder = (await db.folders.toArray()).find((item) => item.name === 'Trips')!;
    const packs = await db.packs.toArray();
    expect(packs.find((item) => item.name === 'Kyoto')?.folderId).toBe(folder.id);
    expect(packs.find((item) => item.name === 'Loose')?.folderId).toBeUndefined();
  });
});

describe('correcting this library from its own export', () => {
  const progress = async () => {
    await db.words.update('wake', {
      familiarity: 'partial',
      manuallyDifficult: true,
    });
  };

  it('changes nothing when the file was not edited, also after changes here', async () => {
    const file = await archive();
    await db.examples.delete('drink-2');
    await db.words.update('water', { meanings: ['fresh water'], notes: 'Mine' });
    // Moved and renamed since, the packs are still the ones the file came from.
    await db.packs.update('travel', { name: 'Trips', folderId: 'games' });
    const before = await snapshot();
    const log = await db.changeLog.count();
    const item = await load(file);
    expect(notes(item)).toEqual([]);
    expect(await run(item)).toBe('Already imported');
    expect(await db.changeLog.count()).toBe(log);
    expect(await snapshot()).toEqual(before);
  });

  it('corrects sentences and answers in place and keeps identity, membership and progress', async () => {
    await progress();
    const before = (await db.words.get('wake'))!;
    const file = await edited(await archive(), 'Course/Basics.kotoba.json', (pack) => {
      const entry = pack.vocabulary.find((item) => item.japanese === '起こす')!;
      const cause = entry.meanings[1];
      cause.acceptedAnswers = ['to bring about'];
      Object.assign(cause.examples![0], {
        japanese: '彼はまた職場で問題を起こした。',
        translation: 'He caused trouble at work again.',
        targetSurface: '起こした',
      });
      entry.meanings[0].examples!.push({
        japanese: '六時に起こしてください。',
        translation: 'Please wake me up at six.',
        targetSurface: '起こして',
      });
      entry.meanings[0].examples!.shift();
    });
    const item = await load(file);
    const row = rowOf(item, '起こす');
    expect(item.selected).toBe(true);
    expect(row).toMatchObject({ action: 'update', status: 'existing', targetId: 'wake' });
    expect(row.correction?.changes.map((change) => change.what)).toEqual([
      'Meaning',
      'New sentence',
      'Sentence',
      'Sentence',
    ]);
    expect(await run(item)).toBe('Imported');
    const after = (await db.words.get('wake'))!;
    expect(after).toEqual({
      ...before,
      updatedAt: after.updatedAt,
      meaningDetails: before.meaningDetails!.map((detail) =>
        detail.id === 'cause-sense' ? { ...detail, acceptedAnswers: ['to bring about'] } : detail,
      ),
    });
    expect(await db.examples.get('problem')).toMatchObject({
      japanese: '彼はまた職場で問題を起こした。',
      meaningId: 'cause-sense',
      targetVocabularyId: 'wake',
    });
    expect(await db.examples.get('rouse')).toBeUndefined();
    expect(await db.examples.count()).toBe(5);

    // The same file again has nothing left to do.
    const settled = await snapshot();
    const again = await load(file);
    expect(new Set(rows(again).map((item) => item.action))).toEqual(new Set(['link']));
    expect(await run(again)).toBe('Already imported');
    expect(await snapshot()).toEqual(settled);
  });

  it('checks a large file in pieces and again only when the library changed since (v0.17.7)', async () => {
    const stops = [db.words, db.packs, db.examples].map((table) =>
      observeRows(table as Table<Row, string>, vi.fn(), vi.fn()),
    );
    try {
      // The page holds the rows, as it always does while the dialog is open.
      await vi.waitFor(async () => {
        const held = () => db.transaction('r', db.library, () => allRows(db.words));
        expect(await held()).toBe(await held());
      });
      const file = await edited(await archive(), 'Course/Basics.kotoba.json', (pack) => {
        pack.vocabulary.find((item) => item.japanese === '起こす')!.meanings[1].meaning =
          'to cause (trouble)';
        pack.vocabulary[0].tags = ['corrected'];
      });
      const item = await load(file);
      const preview = item.packs[0];
      const whole = reviewPack(
        { name: preview.name, vocabulary: rows(item).map((row) => row.raw), separateEntries: true },
        preview.library,
        preview.examples,
      );
      const outcome = (list: ImportRow[]) =>
        list.map(({ status, action, targetId, note, correction }) => [
          status,
          action,
          targetId,
          note,
          correction?.changes,
        ]);
      expect(outcome(whole.rows)).toEqual(outcome(preview.rows));
      const decided = { ...item, reviewed: [preview], approved: true };
      for (const row of preview.rows) if (row.correction) row.action = 'update';

      const parse = vi.spyOn(packEntrySchema, 'safeParse');
      // An edit after the review makes the import check everything again and refuse.
      await db.words.update('wake', { reading: 'おこすす' });
      expect(await run({ ...decided, selected: true })).toMatch(/changed\. Review the pack again/);
      expect(parse).toHaveBeenCalled();
      expect((await db.words.get('wake'))!.meanings).toEqual(wake.meanings);
      // Unchanged since a new review, the import relies on it.
      const again = await load(file);
      for (const row of rows(again)) if (row.correction) row.action = 'update';
      parse.mockClear();
      const full = vi.spyOn(db.words, 'toArray');
      expect(await run({ ...again, reviewed: again.packs, approved: true, selected: true })).toBe(
        'Imported',
      );
      expect(parse).not.toHaveBeenCalled();
      expect(full).not.toHaveBeenCalled();
      expect((await db.words.get('wake'))!.meanings[1]).toBe('to cause (trouble)');
    } finally {
      vi.restoreAllMocks();
      for (const stop of stops) stop();
    }
  });

  it('gives way to the page while it reviews, and stops when it is cancelled (v0.17.7)', async () => {
    const vocabulary = Array.from({ length: 400 }, (_, i) => ({
      japanese: `語${i}`,
      reading: 'ご',
      meanings: [{ meaning: `word ${i}` }],
    }));
    const clock = vi.spyOn(performance, 'now');
    let time = 0;
    clock.mockImplementation(() => (time += 1));
    try {
      let turns = 0;
      const timer = setInterval(() => turns++, 0);
      const preview = await reviewPackInSlices({ name: 'Large', vocabulary }, []);
      clearInterval(timer);
      expect(turns).toBeGreaterThan(5);
      expect(preview.rows).toHaveLength(400);
      const controller = new AbortController();
      setTimeout(() => controller.abort(), 0);
      await expect(
        reviewPackInSlices({ name: 'Large', vocabulary }, [], [], controller.signal),
      ).rejects.toThrow(/abort/i);
    } finally {
      clock.mockRestore();
    }
  });

  it('undoes corrections exactly, with removed sentences', async () => {
    const before = await snapshot();
    const file = await edited(await archive(), 'Course/Basics.kotoba.json', (pack) => {
      const entry = pack.vocabulary.find((item) => item.japanese === '起こす')!;
      entry.meanings[0].examples = [];
      entry.meanings[1].examples![0].translation = 'He causes trouble.';
    });
    await run(await load(file));
    expect(await db.examples.count()).toBe(4);
    await undoImport();
    expect(await snapshot()).toEqual(before);
  });

  it('asks before replacing a meaning, changing the spelling or overriding an edit made here', async () => {
    const original = await archive();
    const attempt = async (change: (pack: NativePack) => void) =>
      load(await edited(original, 'Course/Basics.kotoba.json', change));
    const entryOf = (pack: NativePack) =>
      pack.vocabulary.find((item) => item.japanese === '起こす')!;
    const replaced = await attempt((pack) => {
      entryOf(pack).meanings[1].meaning = 'to establish';
    });
    expect(replaced.selected).toBe(false);
    expect(rowOf(replaced, '起こす').note).toMatch('replaced');
    const respelled = await attempt((pack) => {
      entryOf(pack).japanese = '起す';
    });
    expect(rowOf(respelled, '起す').note).toMatch('spelling');
    const removed = await attempt((pack) => {
      entryOf(pack).meanings.pop();
    });
    expect(rowOf(removed, '起こす').note).toMatch('removed');
    await db.examples.update('problem', { translation: 'My own wording.' });
    const conflicting = await attempt((pack) => {
      entryOf(pack).meanings[1].examples![0].translation = 'He causes trouble.';
    });
    expect(rowOf(conflicting, '起こす').note).toMatch('You changed this');
    expect((await db.examples.get('problem'))?.translation).toBe('My own wording.');

    // Accepted after review, the word keeps its identity.
    await db.examples.update('problem', { translation: 'I cause a problem.' });
    const row = rowOf(replaced, '起こす');
    const accepted = rows(replaced).map((item) =>
      item === row ? { ...item, action: 'update' as const } : item,
    );
    await run({
      ...replaced,
      selected: true,
      packs: [{ ...replaced.packs[0], rows: accepted }],
    });
    expect((await db.words.get('wake'))?.meanings).toEqual(['to wake someone up', 'to establish']);
    expect((await db.examples.get('problem'))?.meaningId).toBe('cause-sense');
  });

  it('never leaves a word without a meaning when each side removed another one', async () => {
    const original = await archive();
    await db.words.update('wake', {
      meanings: ['to wake someone up'],
      meaningDetails: [wake.meaningDetails![0]],
    });
    await db.examples.where('id').equals('problem').delete();
    const item = await load(
      await edited(original, 'Course/Basics.kotoba.json', (pack) => {
        pack.vocabulary.find((entry) => entry.japanese === '起こす')!.meanings.shift();
      }),
    );
    expect(rowOf(item, '起こす').status).not.toBe('invalid');
    await run(item);
    expect((await db.words.get('wake'))!.meanings).toEqual(['to wake someone up']);
  });

  it('takes a correction made in one of the packs a word is in, never two different ones', async () => {
    const correct = (translation: string) => (pack: NativePack) => {
      pack.vocabulary.find(
        (item) => item.meanings[0].meaning === 'water',
      )!.meanings[0].examples![0].translation = translation;
    };
    const first = 'Course/Basics.kotoba.json';
    const second = 'Course/Basics (2).kotoba.json';
    const original = await archive();
    const later = await load(await edited(original, second, correct('I drink water.')));
    expect(rows(later).filter((row) => row.action === 'update')).toHaveLength(1);
    const file = await edited(original, first, correct('I drink water.'));
    const both = await load(await edited(file, second, correct('Drinks water.')));
    expect(both.error).toMatch('水 is corrected differently');
    const same = await load(await edited(file, second, correct('I drink water.')));
    expect(await run(same)).toBe('Imported');
    expect((await db.examples.get('drink'))?.translation).toBe('I drink water.');
  });
});

describe('unsafe and damaged archives', () => {
  const zipped = async (fill: (zip: JSZip) => void) => {
    const zip = new JSZip();
    fill(zip);
    const data = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    return new File([data as BlobPart], 'a.zip');
  };
  it.each([
    ['../escape.kotoba.json', 'unsafe'],
    ['/root.kotoba.json', 'unsafe'],
    ['C:/x.kotoba.json', 'unsafe'],
    ['a\\b.kotoba.json', 'unsafe'],
    ['nested.zip', 'not a Kotoba pack'],
    ['run.exe', 'not a Kotoba pack'],
  ])('refuses %s', async (name, message) => {
    expect((await load(await zipped((zip) => zip.file(name, '{}')))).error).toMatch(message);
  });
  it('refuses files that expand too far or are too many, before any pack is read', async () => {
    const bomb = await zipped((zip) => zip.file('a.kotoba.json', ' '.repeat(3 * 1024 * 1024)));
    expect((await load(bomb)).error).toMatch('expands far beyond');
    const many = await zipped((zip) => {
      for (let i = 0; i < 258; i++) zip.file(`${i}.json`, '');
    });
    expect((await load(many)).error).toMatch('256 packs');
  });
  it('refuses damaged, empty and newer files', async () => {
    expect((await load(new File(['not a zip'], 'a.zip'))).error).toMatch('Could not read');
    const bytes = new Uint8Array(await (await archive()).arrayBuffer());
    const cut = new File([bytes.slice(0, bytes.length / 2)], 'a.zip');
    expect((await load(cut)).error).toMatch('Could not read');
    expect((await load(await zipped(() => {}))).error).toMatch('no packs');
    const newer = await zipped((zip) => zip.file('kotoba-packs.json', '{"version":2}'));
    expect((await load(newer)).error).toMatch('newer Kotoba');
    expect((await load(new File([new ArrayBuffer(33 * 1024 * 1024)], 'a.zip'))).error).toMatch(
      '32 MB',
    );
  });
  it('sends a full backup to its own restore', async () => {
    const item = await load(
      await zipped((zip) => zip.file('backup.json', '{"format":"kotoba","version":4}')),
    );
    expect(item.error).toMatch('full Kotoba backup');
  });
});

describe('Japanese answers accepted for one meaning', () => {
  it('travel in a single pack file, and only such a pack needs the new version', async () => {
    expect((await makeNativePack('unfiled')).version).toBe(1);
    const pack = await makeNativePack('basics');
    expect(pack.version).toBe(3);
    expect(JSON.stringify(pack)).not.toContain('"ref"');
    await clear();
    await importPack(await previewPackText(JSON.stringify(pack)));
    const saved = (await db.words.toArray()).find((item) => item.japanese === '起こす')!;
    expect(saved.meaningDetails).toMatchObject([
      { acceptedAnswers: ['to rouse'], acceptedJapanese: ['目を覚まさせる'] },
      { acceptedAnswers: [] },
      { id: WORD_ANSWERS_ID, acceptedAnswers: ['to raise'] },
    ]);
    expect((await db.words.toArray()).filter((item) => item.japanese === '水')).toHaveLength(2);
  });
  it('reach a matching word that lacks them, once', async () => {
    const text = JSON.stringify(await makeNativePack('basics'));
    await db.words.update('wake', { meaningDetails: undefined });
    await importPack(await previewPackText(text));
    const [first, , general] = (await db.words.get('wake'))!.meaningDetails!;
    expect(first.acceptedJapanese).toEqual(['目を覚まさせる']);
    expect(general ?? first).toBeTruthy();
    const settled = await db.words.get('wake');
    await importPack({ ...(await previewPackText(text)), name: 'Again' });
    expect({ ...(await db.words.get('wake'))!, packIds: [], updatedAt: '' }).toEqual({
      ...settled!,
      packIds: [],
      updatedAt: '',
    });
  });
});

describe('prompt hints (issue #26)', () => {
  const hinted = (hint: string | undefined) => ({
    ...wake,
    meaningDetails: wake.meaningDetails!.map((detail) =>
      detail.id === 'cause-sense' && hint ? { ...detail, promptHint: hint } : detail,
    ),
  });
  const saved = async () =>
    (await db.words.get('wake'))!.meaningDetails!.find((d) => d.id === 'cause-sense')?.promptHint;

  it('travel in a ZIP, which only then needs version 4', async () => {
    const plain = await JSZip.loadAsync(await (await archive()).arrayBuffer());
    const versions = async (zip: JSZip) =>
      Promise.all(
        zip.file(/kotoba\.json$/).map(async (f) => JSON.parse(await f.async('string')).version),
      );
    expect(await versions(plain)).not.toContain(4);
    await db.words.put(hinted('As in trouble at work'));
    const file = await archive();
    expect(await versions(await JSZip.loadAsync(await file.arrayBuffer()))).toContain(4);
    await clear();
    await run(await load(file));
    const word = (await db.words.toArray()).find((w) => w.japanese === '起こす')!;
    expect(word.meaningDetails!.flatMap((d) => d.promptHint ?? [])).toEqual([
      'As in trouble at work',
    ]);
  });

  it('are corrected in place, and an unedited file never removes a hint added since', async () => {
    const file = await archive();
    await db.words.put(hinted('Added here'));
    await run(await load(file));
    expect(await saved()).toBe('Added here');
    const exported = await archive();
    const zip = await JSZip.loadAsync(await exported.arrayBuffer());
    const path = Object.keys(zip.files).find((name) => /basics.*\.kotoba\.json$/i.test(name))!;
    const corrected = await edited(exported, path, (pack) => {
      const entry = pack.vocabulary.find((item) => item.japanese === '起こす')!;
      entry.meanings[1].promptHint = 'Corrected outside';
    });
    const before = (await db.words.get('wake'))!;
    await run(await load(corrected));
    expect(await saved()).toBe('Corrected outside');
    const after = (await db.words.get('wake'))!;
    expect(after.meanings).toEqual(before.meanings);
    expect(after.meaningDetails!.map(({ promptHint: _, ...d }) => d)).toEqual(
      before.meaningDetails!.map(({ promptHint: _, ...d }) => d),
    );
  });
});
