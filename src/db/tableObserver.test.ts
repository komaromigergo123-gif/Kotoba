import { afterEach, expect, it, vi } from 'vitest';
import { starterWords } from '../domain/starter';
import type { Word } from '../domain/models';
import { readUndoGuard, sameSaved, undoGuard, warmUndoGuard } from '../practice/undo';
import { db, KotobaDB } from './database';
import { mergeRows, observeRows } from './tableObserver';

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

it('compares saved records like their canonical text (v0.17.0)', () => {
  const word = { japanese: '山', reading: 'やま', meanings: ['mountain'], notes: undefined };
  const same = (a: unknown, b: unknown) => {
    expect(sameSaved(a, b)).toBe(true);
    expect(sameSaved(b, a)).toBe(true);
  };
  const different = (a: unknown, b: unknown) => {
    expect(sameSaved(a, b)).toBe(false);
    expect(sameSaved(b, a)).toBe(false);
  };
  same(word, { meanings: ['mountain'], reading: 'やま', japanese: '山' });
  // Retired word fields never make a restored snapshot a conflict.
  same({ q: [word] }, { q: [{ ...word, jlpt: 'N5', partOfSpeech: 'noun' }] });
  same(undefined, undefined);
  different(word, { ...word, meanings: ['mountain', 'hill'] });
  different(word, { ...word, notes: '' });
  different({ list: [1, 2] }, { list: [2, 1] });
  different({ list: [] }, { list: {} });
  different({ a: 1 }, undefined);
  different({ a: 1 }, null);
  different({ a: { b: 1 } }, { a: { b: 1, c: 2 } });
});

it('locates a single changed attempt without inspecting the whole ordered history', () => {
  let reads = 0;
  const rows = Array.from({ length: 50000 }, (_, i) => ({
    get id() {
      reads++;
      return String(2 * i).padStart(6, '0');
    },
  }));
  for (const id of ['000000', '000003', '073812', '100000']) {
    const replacement = { id };
    const updated = mergeRows(rows, new Set([id]), [replacement]);
    const index = Math.ceil(Number(id) / 2);
    expect(updated.rows[index]).toBe(replacement);
    expect(updated.removed.length).toBe(Number(id) % 2 === 0 && index < rows.length ? 1 : 0);
    expect(mergeRows(updated.rows, new Set([id]), []).removed[0]).toBe(replacement);
    expect(rows.length).toBe(50000);
  }
  expect(reads).toBeLessThan(160);
});

it('matches a v0.17.4 Undo checkpoint with nested optional fields and pack activity', () => {
  const word: Word = {
    id: '水',
    japanese: '水',
    reading: 'みず',
    readings: [],
    meanings: ['water'],
    meaningDetails: [{ meaning: 'water', id: 'one', acceptedAnswers: [] }],
    acceptedJapanese: [],
    notes: '',
    source: '',
    tags: [],
    packIds: ['pack'],
    archived: false,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    familiarity: undefined,
  };
  const packs = [
    {
      id: 'pack',
      name: 'Words',
      description: '',
      starter: false,
      lastLearningAt: '2026-01-02T00:00:00Z',
    },
  ];
  expect(undoGuard([word], packs, [])).toBe('378:3820719095:1842116857');
});

it('a guard prepared between questions equals one read whole, and never outlives a change', async () => {
  await db.words.clear();
  await db.words.bulkPut(
    Array.from({ length: 700 }, (_, i) => ({ ...starterWords()[0], id: `warm-${i}` })),
  );
  const whole = async () =>
    undoGuard(await db.words.toArray(), await db.packs.toArray(), await db.examples.toArray());
  const read = vi.spyOn(db.words, 'toArray');
  await warmUndoGuard();
  expect(read).toHaveBeenCalledTimes(1);
  // The answer's own guard needs no further read of the library.
  const guard = await readUndoGuard();
  expect(read).toHaveBeenCalledTimes(1);
  expect(guard).toBe(await whole());
  // A change while it is being prepared, and one afterwards, are both seen.
  await db.words.update('warm-4', { notes: 'earlier' });
  const running = warmUndoGuard();
  await db.words.update('warm-3', { notes: 'changed' });
  await running;
  expect(await readUndoGuard()).toBe(await whole());
  expect(await readUndoGuard()).not.toBe(guard);
  read.mockRestore();
});

it('an answer during the preparation finishes it instead of starting over (v0.17.6)', async () => {
  await db.words.bulkPut(
    Array.from({ length: 700 }, (_, i) => ({ ...starterWords()[0], id: `part-${i}` })),
  );
  // Each idle slice is released by hand and is over at once, so the work stops in any phase.
  const slices: (() => void)[] = [];
  vi.stubGlobal('requestIdleCallback', (run: () => void) => slices.push(run));
  const clock = vi.spyOn(performance, 'now');
  let time = 0;
  clock.mockImplementation(() => (time += 100));
  try {
    for (const pauses of [2, 6, 31, 34]) {
      await db.words.update('part-1', { notes: `n${pauses}` });
      const whole = undoGuard(
        await db.words.toArray(),
        await db.packs.toArray(),
        await db.examples.toArray(),
      );
      const read = vi.spyOn(db.words, 'toArray');
      const running = warmUndoGuard();
      for (let i = 0; i < pauses; i++) {
        await vi.waitFor(() => expect(slices.length).toBeGreaterThan(0));
        slices.shift()!();
      }
      expect(await readUndoGuard()).toBe(whole);
      expect(read).toHaveBeenCalledTimes(1);
      read.mockRestore();
      const drain = setInterval(() => slices.shift()?.(), 0);
      await running;
      clearInterval(drain);
      expect(await readUndoGuard()).toBe(whole);
    }
  } finally {
    vi.unstubAllGlobals();
  }
});
