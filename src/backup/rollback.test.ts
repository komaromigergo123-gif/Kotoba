import { beforeEach, expect, it, vi } from 'vitest';
import { db, initialize } from '../db/database';
import { starterWords } from '../domain/starter';
import { content } from '../sync/snapshot';
import { describeRestore, readRollback, restoreWithRollback, ROLLBACK_PREFIX } from './rollback';
import { createBackup, type Backup } from './snapshot';

const words = starterWords()
  .slice(0, 4)
  .map((word) => ({ ...word, packIds: [] }));
let file: Backup;
beforeEach(async () => {
  vi.restoreAllMocks();
  await db.delete();
  await db.open();
  await initialize();
  await db.words.bulkPut(words.slice(0, 2));
  file = await createBackup();
  await db.words.bulkPut(words);
});
const library = async () => content(await createBackup(), false);
const copies = () => db.deviceState.where('key').startsWith(ROLLBACK_PREFIX).count();

it('keeps a verified copy of the replaced library, and going back is itself reversible', async () => {
  const before = await createBackup();
  await restoreWithRollback(file);
  expect(await db.words.count()).toBe(2);
  const rollback = (await readRollback())!;
  expect(content(rollback.snapshot)).toBe(content(before));
  await restoreWithRollback(rollback.snapshot);
  expect(await db.words.count()).toBe(4);
  expect((await readRollback())!.snapshot.words).toHaveLength(2);
  expect(await copies()).toBe(1);
});
it('replaces nothing when the copy cannot be stored', async () => {
  await restoreWithRollback(file);
  await db.words.bulkPut(words);
  const [before, earlier] = [await library(), content((await readRollback())!.snapshot)];
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(db.deviceState, 'put').mockRejectedValueOnce(
    Object.assign(new Error('Full'), { name: 'QuotaExceededError' }),
  );
  await expect(restoreWithRollback(file)).rejects.toThrow('nothing was replaced');
  expect(await library()).toBe(before);
  expect(content((await readRollback())!.snapshot)).toBe(earlier);
});
it('replaces nothing when the stored copy does not read back unchanged', async () => {
  const before = await library();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const get = db.deviceState.get.bind(db.deviceState);
  vi.spyOn(db.deviceState, 'get').mockImplementationOnce((async (key: string) => {
    const row = structuredClone(await get(key))!;
    (row.value as { snapshot: Backup }).snapshot.words.pop();
    return row;
  }) as never);
  await expect(restoreWithRollback(file)).rejects.toThrow('nothing was replaced');
  expect(await library()).toBe(before);
  expect(await copies()).toBe(0);
});
it('an interrupted replacement keeps the library and the earlier copy, and a retry succeeds', async () => {
  const before = await library();
  vi.spyOn(db.attempts, 'bulkAdd').mockRejectedValueOnce(new Error('Interrupted'));
  await expect(restoreWithRollback(file)).rejects.toThrow('Interrupted');
  expect(await library()).toBe(before);
  expect(await copies()).toBe(0);
  await restoreWithRollback(file);
  expect(await db.words.count()).toBe(2);
});
it('copies again when an edit was saved while the copy was made', async () => {
  const put = db.deviceState.put.bind(db.deviceState);
  vi.spyOn(db.deviceState, 'put').mockImplementationOnce((async (row: never) => {
    const result = await put(row);
    await db.words.update(words[0].id, { notes: 'Late edit' });
    return result;
  }) as never);
  await restoreWithRollback(file);
  const saved = (await readRollback())!.snapshot.words.find((w) => w.id === words[0].id);
  expect(saved?.notes).toBe('Late edit');
});
it('needs no copy of an empty library and describes what changes', async () => {
  const changes = await describeRestore(file);
  expect(changes.rows[0]).toEqual({ label: 'Words', before: 4, after: 2 });
  expect(changes).toMatchObject({ lostWords: 2, lostAnswers: 0, empty: false });
  await db.words.clear();
  await restoreWithRollback(file);
  expect(await copies()).toBe(0);
  expect(await db.words.count()).toBe(2);
});
it('refuses an invalid file before touching anything', async () => {
  const before = await library();
  await expect(
    restoreWithRollback({ ...file, words: [file.words[0], file.words[0]] }),
  ).rejects.toThrow('Duplicate');
  expect(await library()).toBe(before);
  expect(await copies()).toBe(0);
});
