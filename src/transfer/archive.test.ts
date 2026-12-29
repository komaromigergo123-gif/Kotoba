import JSZip from 'jszip';
import { beforeEach, expect, it, vi } from 'vitest';
import { db, initialize } from '../db/database';
import { wordAnswersDetail, wordAnswers } from '../domain/meanings';
import { attempt } from '../test-fixtures';
import { makeArchive, readArchive, MAX_ARCHIVE_BYTES } from './archive';
import { importBatch, preflight } from './batch';
import { makeNativePack } from './packFormat';
import { undoImport } from './rollback';
import { starterWords } from '../domain/starter';

const ids = ['private-pack-1', 'private-pack-2', 'empty'];
const asFile = (bytes: ArrayBuffer) => new File([bytes], 'kotoba-packs.zip');
const preview = (file: File) => preflight([{ file, path: file.name }]);
async function fresh() {
  await db.delete();
  await db.open();
  await initialize();
}
beforeEach(async () => {
  await fresh();
  await db.folders.add({ name: '授業', id: 'private-folder' });
  await db.packs.bulkAdd(
    ids.map((id, i) => ({
      name: i === 2 ? 'Empty' : '水 / A',
      id,
      description: 'Lesson',
      starter: false,
      ...(i === 1 ? {} : { folderId: 'private-folder' }),
    })),
  );
  const word = {
    ...starterWords()[0],
    id: 'private-word',
    packIds: ids.slice(0, 2),
    japanese: '水',
    reading: 'みず',
    readings: ['すい'],
    meanings: ['water', 'liquid'],
    meaningDetails: [
      {
        id: 'private-sense',
        meaning: 'water',
        acceptedAnswers: ['H2O'],
        acceptedJapanese: ['お水'],
      },
      { id: 'other', meaning: 'liquid', acceptedAnswers: [] },
      ...wordAnswersDetail(['a drink']),
    ],
    source: 'Lesson 1',
    notes: 'secret',
    notesHidden: true,
    manuallyDifficult: true,
    familiarity: 'partial' as const,
  };
  await db.words.bulkAdd([
    word,
    {
      ...word,
      id: 'day',
      packIds: [ids[1]],
      meanings: ['Wednesday'],
      meaningDetails: [],
      notes: 'Public',
      notesHidden: false,
    },
    { ...word, id: 'old', japanese: '昨日', archived: true },
  ]);
  await db.examples.add({
    id: 'private-example',
    japanese: '水だ。',
    translation: 'Water.',
    targetSurface: '水',
    targetVocabularyId: word.id,
    meaningId: 'private-sense',
    segments: [],
    vocabularyIds: [word.id],
    explanation: 'secret',
    explanationHidden: true,
  });
  await db.attempts.add(attempt(1, { vocabularyId: word.id, answer: 'private-answer' }));
});

it('round trips shared entries, folder assignments, same names and separate senses without leaking progress', async () => {
  const file = asFile(await makeArchive(ids, {}));
  const content = await readArchive(file);
  expect(content.packs.map((p) => [p.name, p.folder])).toEqual([
    ['水 / A', 0],
    ['水 / A', null],
    ['Empty', 0],
  ]);
  expect(content.vocabulary).toHaveLength(2);
  expect(await file.text()).not.toMatch(
    /private-|secret|manuallyDifficult|familiarity|昨日|settings|attempts|syncRows/,
  );
  expect(content.vocabulary[0]).toMatchObject({ source: 'Lesson 1' });
  const pack = await makeNativePack(ids[0]);
  expect(pack.version).toBe(3);
  expect(pack.vocabulary[0].meanings[0]).toMatchObject({
    acceptedJapanese: ['お水'],
    acceptedAnswers: ['H2O'],
  });
  await fresh();
  const reviewed = await preview(file);
  expect(await db.packs.count()).toBe(0);
  expect(await importBatch(reviewed, {})).toEqual(['Imported']);
  expect(await db.packs.count()).toBe(3);
  expect(await db.folders.count()).toBe(1);
  expect(await db.words.count()).toBe(2);
  const word = (await db.words.toArray()).find((w) => w.meanings[0] === 'water')!;
  expect(word.packIds).toHaveLength(2);
  expect(wordAnswers(word)).toEqual(['a drink']);
  const example = (await db.examples.toArray())[0];
  expect(example.meaningId).toBe(word.meaningDetails!.find((s) => s.meaning === 'water')!.id);
  expect((await makeNativePack(word.packIds[0])).vocabulary).toEqual(pack.vocabulary);
  expect(await importBatch(await preview(file), {})).toEqual(['Already imported']);
  expect(await db.examples.count()).toBe(1);
  await undoImport();
  expect(
    (await db.packs.count()) +
      (await db.words.count()) +
      (await db.examples.count()) +
      (await db.folders.count()),
  ).toBe(0);
});

it('enriches studied words in place, protects private notes and restores the entire ZIP on Undo', async () => {
  const file = asFile(await makeArchive(ids, { hiddenNotes: true }));
  const original = await db.words.get('private-word');
  const progress = await db.attempts.toArray();
  await db.words.update('private-word', {
    notes: 'Learner',
    meaningDetails: original!.meaningDetails!.map((detail) => ({
      ...detail,
      acceptedJapanese: undefined,
    })),
  });
  const before = await db.words.toArray();
  const items = await preview(file);
  expect(await importBatch(items, {})).toEqual(['Imported']);
  expect((await db.words.get('private-word'))?.meaningDetails?.[0].acceptedJapanese).toEqual([
    'お水',
  ]);
  expect((await db.words.get('private-word'))?.notes).toBe('Learner');
  expect(await db.packs.count()).toBe(3);
  expect(await db.attempts.toArray()).toEqual(progress);
  await undoImport();
  expect(await db.words.toArray()).toEqual(before);
  expect(await db.attempts.toArray()).toEqual(progress);
  const full = await readArchive(
    asFile(await makeArchive(ids, { hiddenNotes: true, inactive: true })),
  );
  expect(JSON.stringify(full)).toContain('secret');
  expect(JSON.stringify(full)).toContain('昨日');
});
it('rolls back every pack, folder, example and word on a failed write, then supports a different destination', async () => {
  const file = asFile(await makeArchive(ids, {}));
  await fresh();
  const items = await preview(file);
  const fail = vi.spyOn(db.words, 'bulkPut').mockRejectedValueOnce(new Error('disk full'));
  expect(await importBatch(items, {})).toEqual(['Failed · disk full']);
  fail.mockRestore();
  expect(
    (await db.packs.count()) +
      (await db.words.count()) +
      (await db.examples.count()) +
      (await db.folders.count()),
  ).toBe(0);
  expect(await importBatch(items, { newFolder: 'All' })).toEqual(['Imported']);
  const [folder] = await db.folders.toArray();
  expect(await db.packs.where('folderId').equals(folder.id).count()).toBe(3);
});
it('rejects unsafe paths, duplicates, corruption, expansion and oversized archives before review', async () => {
  const bytes = await makeArchive(ids, {});
  const zip = await JSZip.loadAsync(bytes);
  const deflated = await zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' });
  await expect(readArchive(asFile(deflated))).rejects.toThrow();
  zip.file('../escape', 'anything');
  await expect(
    readArchive(asFile(await zip.generateAsync({ type: 'arraybuffer' }))),
  ).rejects.toThrow();
  const duplicate = new Uint8Array(bytes);
  const name = new TextEncoder().encode('002-');
  for (let i = 0; i < duplicate.length; i++)
    if (name.every((c, j) => duplicate[i + j] === c)) duplicate[i + 2] = 49;
  await expect(readArchive(asFile(bytes))).rejects.toThrow();
  duplicate[100] ^= 1;
  await expect(readArchive(asFile(bytes))).rejects.toThrow();
  await expect(readArchive(asFile(new ArrayBuffer(MAX_ARCHIVE_BYTES + 1)))).rejects.toThrow(
    /32 MB/,
  );
  expect((await preview(asFile(new ArrayBuffer(4))))[0].selected).toBe(false);
});
