import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db/database';
import { defaultSettings, type Example, type Word } from '../domain/models';
import { excludeFromPack } from '../vocabulary/exclusions';
import { makeNativePack, packExportSummary } from './packFormat';
import {
  importPack,
  importPackWithReceipt,
  packSummary,
  previewPackText,
  reviewPack,
} from './packImport';
import { undoImport } from './rollback';

// v0.17.0 decisions 50, 51, 53 and 54: what a shared pack holds and how it links back.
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
  packIds: ['pack'],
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
const water = word('water', '水', 'みず', 'water');
const wednesday = word('wednesday', '水', 'みず', 'Wednesday (abbreviation)');
const text = async (options = {}) => JSON.stringify(await makeNativePack('pack', options));
const clear = () => Promise.all([db.words, db.examples, db.packs].map((table) => table.clear()));

beforeEach(async () => {
  await db.delete();
  await db.open();
  await db.settings.put(defaultSettings);
  await db.packs.put({ id: 'pack', name: 'Shared', description: '', starter: false });
});

describe('separately authored senses', () => {
  beforeEach(async () => {
    await db.words.bulkPut([water, wednesday]);
    await db.examples.bulkPut([
      sentence('drink', water, '水を飲む。'),
      sentence('day', wednesday, '水は休みだ。'),
    ]);
  });
  it('round-trips two 水 entries and their meaning links into an empty library', async () => {
    const file = await text();
    expect(JSON.parse(file).version).toBe(2);
    await clear();
    const preview = await previewPackText(file);
    expect(preview.rows.map((row) => [row.status, row.action])).toEqual([
      ['new', 'create'],
      ['new', 'create'],
    ]);
    expect(packSummary(preview)).toMatchObject({ created: 2, separate: 1, undecided: 0 });
    const id = await importPack(preview);
    const words = await db.words.toArray();
    expect(words).toHaveLength(2);
    for (const example of await db.examples.toArray()) {
      const target = words.find((w) => w.id === example.targetVocabularyId)!;
      expect(target.meanings[0]).toBe(
        example.japanese.startsWith('水を') ? 'water' : 'Wednesday (abbreviation)',
      );
      expect(example.meaningId).toBe(target.meaningDetails![0].id);
    }
    expect((await makeNativePack(id)).vocabulary).toEqual(JSON.parse(file).vocabulary);
  });
  it('links each back to its own entry', async () => {
    const preview = await previewPackText(await text());
    expect(preview.rows.map((row) => [row.action, row.targetId])).toEqual([
      ['link', 'water'],
      ['link', 'wednesday'],
    ]);
    await importPack(preview);
    expect(await db.words.count()).toBe(2);
    expect(await db.examples.count()).toBe(2);
  });
  it('keeps the unknown sense separate when the library holds only the other', async () => {
    const file = await text();
    await db.words.delete('wednesday');
    await db.examples.delete('day');
    const preview = await previewPackText(file);
    expect(preview.rows.map((row) => row.action)).toEqual(['link', 'create']);
    await importPack(preview);
    expect((await db.words.toArray()).map((w) => w.meanings[0]).sort()).toEqual([
      'Wednesday (abbreviation)',
      'water',
    ]);
  });
});

it('links six exact matches by default, so all eight imported words join the pack', async () => {
  const list = Array.from({ length: 8 }, (_, i) => word(`w${i}`, `語${i}`, `ご${i}`, `word ${i}`));
  await db.words.bulkPut(list.slice(0, 6).map((w) => ({ ...w, packIds: [] })));
  const vocabulary = list.map((w) => ({
    japanese: w.japanese,
    reading: w.reading,
    meanings: [{ meaning: w.meanings[0] }],
  }));
  const preview = reviewPack({ name: 'Eight', vocabulary }, await db.words.toArray());
  expect(packSummary(preview)).toMatchObject({ linked: 6, exact: 6, created: 2, undecided: 0 });
  const id = await importPack(preview);
  expect(await db.words.where('packIds').equals(id).count()).toBe(8);
  expect(await db.words.count()).toBe(8);
});

describe('notes and inactive entries', () => {
  beforeEach(async () => {
    await db.words.bulkPut([
      { ...water, notes: 'Hidden word note', notesHidden: true },
      word('sky', '空', 'そら', 'sky', { notes: 'Visible word note', notesHidden: false }),
      word('old', '古', 'ふる', 'old', { archived: true }),
      word('known', '山', 'やま', 'mountain'),
    ]);
    await db.examples.bulkPut([
      sentence('drink', water, '水を飲む。', {
        explanation: 'Hidden sentence note',
        explanationHidden: true,
      }),
      sentence('look', word('sky', '空', 'そら', 'sky'), '空を見る。', {
        explanation: 'Visible sentence note',
        explanationHidden: false,
      }),
    ]);
    await excludeFromPack('known', 'pack');
  });
  it('shares visible notes and active entries by default', async () => {
    expect(await packExportSummary('pack')).toEqual({
      words: 2,
      sentences: 2,
      archived: 1,
      excluded: 1,
      hiddenNotes: 2,
    });
    const file = await text();
    expect(file).toContain('Visible word note');
    expect(file).toContain('Visible sentence note');
    expect(file).not.toMatch(/Hidden|古|山/);
  });
  it('keeps explicitly shared hidden notes hidden after import', async () => {
    const file = await text({ hiddenNotes: true, inactive: true });
    expect(JSON.parse(file).vocabulary).toHaveLength(4);
    await clear();
    await db.metadata.clear();
    await importPack(await previewPackText(file));
    const words = await db.words.toArray();
    const by = (japanese: string) => words.find((w) => w.japanese === japanese)!;
    expect(by('水')).toMatchObject({ notes: 'Hidden word note', notesHidden: true });
    expect(by('空').notesHidden).not.toBe(true);
    const drink = (await db.examples.toArray()).find((e) => e.japanese === '水を飲む。');
    expect(drink).toMatchObject({ explanation: 'Hidden sentence note', explanationHidden: true });
  });
  it('never duplicates a sentence or replaces a private note when linked back', async () => {
    const preview = await previewPackText(await text());
    expect(preview.rows.map((row) => row.action)).toEqual(['link', 'link']);
    await importPack(preview);
    expect(await db.examples.count()).toBe(2);
    expect(await db.words.get('water')).toMatchObject({
      notes: 'Hidden word note',
      notesHidden: true,
    });
  });
});

describe('format versions', () => {
  it('still writes version 1 for a pack without the new content', async () => {
    await db.words.put(water);
    expect(JSON.parse(await text()).version).toBe(1);
  });
  it('still imports a version 1 file and names a newer one', async () => {
    const legacy = readFileSync('examples/multiple-meanings.kotoba.json', 'utf8');
    expect((await previewPackText(legacy)).rows[0].status).toBe('new');
    await expect(
      previewPackText(JSON.stringify({ ...JSON.parse(legacy), version: 3 })),
    ).rejects.toThrow(/newer Kotoba/);
  });
});

describe('destinations', () => {
  const entries = [
    { japanese: '海', reading: 'うみ', meanings: [{ meaning: 'sea' }] },
    { japanese: '山', reading: 'やま', meanings: [{ meaning: 'mountain' }] },
  ];
  it('adds to a chosen existing pack, keeps exclusions and undoes exactly', async () => {
    await db.words.bulkPut([water, word('known', '山', 'やま', 'mountain')]);
    await db.packs.update('pack', { wordOrder: ['water', 'known'] });
    await excludeFromPack('known', 'pack');
    const before = [await db.words.toArray(), await db.packs.toArray()];
    const preview = {
      ...reviewPack({ name: 'x', vocabulary: entries }, await db.words.toArray()),
      destination: { packId: 'pack' },
    };
    expect(await importPackWithReceipt(preview)).toEqual({ packId: 'pack', reused: false });
    expect(await db.packs.count()).toBe(1);
    expect((await db.words.get('known'))?.packIds).toEqual([]);
    const sea = await db.words.where('japanese').equals('海').first();
    expect(sea?.packIds).toEqual(['pack']);
    expect((await db.packs.get('pack'))?.wordOrder).toEqual(['water', 'known', sea!.id]);
    await undoImport();
    expect([await db.words.toArray(), await db.packs.toArray()]).toEqual(before);
  });
  it('adds to the library without a pack', async () => {
    await importPackWithReceipt({
      ...reviewPack({ name: '', vocabulary: entries }, []),
      destination: 'library',
    });
    expect(await db.packs.count()).toBe(1);
    expect((await db.words.toArray()).map((w) => w.packIds)).toEqual([[], []]);
  });
  it('undoes a new pack with its receipt, so the same file imports again', async () => {
    const source = () => reviewPack({ name: 'New', vocabulary: entries }, []);
    await importPackWithReceipt(source());
    await undoImport();
    expect([await db.words.count(), await db.packs.count(), await db.examples.count()]).toEqual([
      0, 1, 0,
    ]);
    expect((await importPackWithReceipt(source())).reused).toBe(false);
  });
});
