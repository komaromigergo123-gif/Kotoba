import { afterEach, expect, it, vi } from 'vitest';
import { starterWords } from '../domain/starter';
import type { Word } from '../domain/models';
import { readUndoGuard, undoGuard } from '../practice/undo';
import { db, KotobaDB } from './database';
import { observeRows } from './tableObserver';

let cleanup: (() => void) | undefined;
afterEach(async () => {
  cleanup?.();
  cleanup = undefined;
  vi.restoreAllMocks();
  await db.delete();
  await db.open();
});
const words = starterWords().slice(0, 12);

it('keeps the rows of a table equal to a full read without reading it again (v0.17.0)', async () => {
  await db.words.bulkPut(words);
  const full = vi.spyOn(db.words, 'toArray');
  const fail = vi.fn();
  let rows: Word[] | undefined;
  cleanup = observeRows(db.words, (next) => (rows = next), fail);
  const current = async () => {
    const expected = await db.words.toCollection().toArray();
    await vi.waitFor(() => expect(rows).toEqual(expected));
    expect(fail).not.toHaveBeenCalled();
  };
  await current();
  const untouched = rows![3];
  await db.words.update(words[0].id, { notes: 'edited' });
  await current();
  // Unchanged rows keep their identity.
  expect(rows).toContain(untouched);
  await db.words.add({ ...words[0], id: 'aaa-first' });
  await db.words.delete(words[1].id);
  await current();
  await db.words.where('id').anyOf([words[2].id, words[4].id]).modify({ archived: true });
  await current();
  // Another connection (another tab).
  const peer = new KotobaDB(db.name);
  await peer.words.update(words[5].id, { notes: 'from another tab' });
  await current();
  await db
    .transaction('rw', db.words, async () => {
      await db.words.delete(words[6].id);
      throw new Error('roll back');
    })
    .catch(() => undefined);
  await current();
  expect(full).toHaveBeenCalledTimes(1);
  // A replacement reads the table once more.
  await db.words.clear();
  await current();
  peer.close();
  expect(full.mock.calls.length).toBeGreaterThan(1);
});

it('reuses the Undo guard only while its content is unchanged and committed (v0.17.0)', async () => {
  await db.words.bulkPut(words);
  const authoritative = async () =>
    undoGuard(
      await db.words.toCollection().toArray(),
      await db.packs.toCollection().toArray(),
      await db.examples.toCollection().toArray(),
    );
  const agrees = async () => {
    const expected = await authoritative();
    expect(await readUndoGuard()).toBe(expected);
    return expected;
  };
  const first = await agrees();
  await new Promise((resolve) => setTimeout(resolve, 20)); // Late commit reports have arrived.
  await readUndoGuard();
  const reads = vi.spyOn(db.words, 'toArray');
  expect(await readUndoGuard()).toBe(first);
  // An answer writes sessions and attempts, never the guarded content.
  await db.metadata.put({ key: 'unrelated', value: '1' });
  expect(await readUndoGuard()).toBe(first);
  expect(reads).not.toHaveBeenCalled();
  expect(await readUndoGuard(true)).toBe(first);
  expect(reads).toHaveBeenCalledTimes(1);

  await db.words.update(words[0].id, { notes: 'edited' });
  const second = await agrees();
  expect(second).not.toBe(first);
  // Inside a transaction its own uncommitted write counts; after a rollback it never does.
  await db
    .transaction('rw', db.words, db.packs, db.examples, async () => {
      await db.words.delete(words[1].id);
      expect(await readUndoGuard()).toBe(await authoritative());
      expect(await readUndoGuard()).not.toBe(second);
      throw new Error('roll back');
    })
    .catch(() => undefined);
  expect(await readUndoGuard()).toBe(second);
  await db.transaction('rw', db.words, async () => {
    await db.words.delete(words[1].id);
  });
  expect(await agrees()).not.toBe(second);
  // Pack activity time is not content.
  await db.packs.put({ id: 'p', name: 'Pack', description: '', starter: false });
  const packed = await agrees();
  await db.packs.update('p', { lastLearningAt: '2026-01-01T00:00:00.000Z' });
  expect(await agrees()).toBe(packed);
  const peer = new KotobaDB(db.name);
  await peer.packs.update('p', { name: 'Renamed elsewhere' });
  await vi.waitFor(async () => expect(await readUndoGuard()).toBe(await authoritative()));
  peer.close();
  await db.close();
  await db.open();
  await agrees();
});
