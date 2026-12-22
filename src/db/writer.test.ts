import { beforeEach, expect, it } from 'vitest';
import { starterWords } from '../domain/starter';
import { db, initialize, KotobaDB } from './database';
import { isOutdatedTab, OutdatedTabError, refuseOutdatedWrites, subscribeOutdated } from './writer';

beforeEach(async () => {
  await db.delete();
  await db.open();
  await initialize();
});
it('a tab older than the database reads but never writes, and keeps explicit note choices', async () => {
  const word = { ...starterWords()[0], packIds: [], notes: 'Note', notesHidden: true };
  await db.words.put(word);
  expect(isOutdatedTab()).toBe(false);
  let notified = 0;
  subscribeOutdated(() => notified++);
  // A later release opens the same database at a higher version in another tab.
  const later = new KotobaDB();
  later.version(db.verno + 1).stores({});
  await later.open();
  await later.words.update(word.id, { notes: 'Changed by the newer version' });
  // Dexie reopens this tab's connection at the newer version (A51); reading still works.
  expect((await db.words.get(word.id))!.notes).toBe('Changed by the newer version');
  await expect(db.words.put({ ...word, notesHidden: false })).rejects.toBeInstanceOf(
    OutdatedTabError,
  );
  await expect(
    db.transaction('rw', db.tables, async () => {
      await db.words.delete(word.id);
    }),
  ).rejects.toThrow('Reload this tab');
  await expect(db.settings.update('user', { theme: 'light' })).rejects.toThrow('Reload this tab');
  expect(isOutdatedTab()).toBe(true);
  expect(notified).toBe(1);
  expect(await later.words.get(word.id)).toMatchObject({
    notes: 'Changed by the newer version',
    notesHidden: true,
  });
  later.close();
});
it('the current version writes normally', async () => {
  const other = new KotobaDB('kotoba-current');
  refuseOutdatedWrites(other);
  await other.metadata.put({ key: 'x', value: '1' });
  expect(await other.metadata.count()).toBe(1);
  await other.delete();
});
