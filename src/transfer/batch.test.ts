import { beforeEach, expect, it } from 'vitest';
import { db } from '../db/database';
import { importBatch, preflight } from './batch';
import ExcelJS from 'exceljs';
beforeEach(async () => {
  await db.delete();
  await db.open();
});
const source = (name: string, text: string) => ({
  file: new File([text], name),
  path: 'Lessons/' + name,
});
const water = '水,みず,water';
it('preflights all sources without writes and keeps duplicates out of a folder import', async () => {
  const rows = await preflight([
    source('a.txt', water),
    source('b.tsv', '水\tみず\twater'),
    source('bad.json', '{'),
    source('copy.csv', water),
    source('ignore.pdf', 'x'),
  ]);
  expect(rows.map((r) => r.selected)).toEqual([true, true, false, false, false]);
  expect(rows[3].duplicate).toBe('Lessons/a.txt');
  expect(await db.folders.count()).toBe(0);
  expect(await db.packs.count()).toBe(0);
  expect(await importBatch(rows, { newFolder: 'Lessons' })).toEqual([
    'Imported',
    'Imported',
    'Skipped',
    'Skipped',
    'Skipped',
  ]);
  const [folder] = await db.folders.toArray();
  expect(folder.name).toBe('Lessons');
  expect((await db.packs.toArray()).map((p) => p.folderId)).toEqual([folder.id, folder.id]);
  expect(await db.words.count()).toBe(1);
  expect((await db.words.toArray())[0].packIds).toHaveLength(2);
});
it('keeps native metadata and separate workbook memberships, and commits only selected sources', async () => {
  const book = new ExcelJS.Workbook();
  book.addWorksheet('Vocabulary').addRows([
    ['japanese', 'reading', 'meanings', 'packs'],
    ['水', 'みず', 'water', 'First;Second'],
    ['犬', 'いぬ', 'dog', 'Second'],
  ]);
  const file = new File([await book.xlsx.writeBuffer()], 'wrong.xlsx');
  const rows = await preflight([
    { file, path: file.name },
    source(
      'wrong.json',
      JSON.stringify({
        format: 'kotoba-pack',
        version: 2,
        name: 'Third',
        vocabulary: [
          {
            japanese: '橋',
            reading: 'はし',
            meanings: [{ meaning: 'bridge', acceptedAnswers: ['a bridge'] }, { meaning: 'span' }],
            notes: 'note',
            notesHidden: true,
          },
        ],
      }),
    ),
    source('skip.csv', '空,そら,sky'),
  ]);
  expect(rows[0].packs.map((p) => [p.name, p.rows.length])).toEqual([
    ['First', 1],
    ['Second', 2],
  ]);
  rows[2].selected = false;
  expect(await importBatch(rows, {})).toEqual(['Imported', 'Imported', 'Skipped']);
  expect((await db.packs.toArray()).map((p) => p.name).sort()).toEqual([
    'First',
    'Second',
    'Third',
  ]);
  expect((await db.words.toArray()).find((w) => w.japanese === '橋')).toMatchObject({
    meanings: ['bridge', 'span'],
    notes: 'note',
    notesHidden: true,
  });
});
it('rolls back a file and new folder when a later pack fails', async () => {
  const rows = await preflight([source('one.csv', water)]);
  rows[0].packs.push({
    ...rows[0].packs[0],
    name: 'two',
    rows: rows[0].packs[0].rows.map((r) => ({ ...r, targetId: 'missing' })),
  });
  expect((await importBatch(rows, { newFolder: 'Failed' }))[0]).toMatch(/^Failed/);
  for (const table of [db.words, db.packs, db.folders, db.metadata])
    expect(await table.count()).toBe(0);
});

it('requires approval for library changes and retains blank spreadsheet fields', async () => {
  const [file] = await preflight([source('first.csv', water)]);
  await importBatch([file], {});
  const [word] = await db.words.toArray();
  await db.words.update(word.id, { notes: 'retain' });
  const [item] = await preflight(
    [
      {
        ...source(
          'update.csv',
          'id,japanese,reading,meanings,notes\n' + word.id + ',水,みず,drinking water,',
        ),
        path: 'update.csv',
      },
    ],
    true,
  );
  expect(item.updateLibrary).toBe(true);
  expect(item.selected).toBe(false);
  expect(await importBatch([item], {})).toEqual(['Skipped']);
  expect(await importBatch([{ ...item, approved: true, selected: true }], {})).toEqual([
    'Imported',
  ]);
  expect(await db.words.get(word.id)).toMatchObject({
    notes: 'retain',
    meanings: ['drinking water'],
  });
});

it('rejects a stale reviewed match without overwriting an intervening edit', async () => {
  await importBatch(await preflight([source('water.txt', water)]), {});
  const items = await preflight([source('next.csv', water)]);
  const [word] = await db.words.toArray();
  await db.words.update(word.id, { meanings: ['another sense'] });
  expect((await importBatch(items, {}))[0]).toMatch(/^Failed/);
  expect((await db.words.get(word.id))!.meanings).toEqual(['another sense']);
  expect(await db.packs.count()).toBe(1);
});
