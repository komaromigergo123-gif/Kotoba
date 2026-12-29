import 'fake-indexeddb/auto';
import { beforeEach, expect, it } from 'vitest';
import { changesSince, type ChangeSet } from '../db/changes';
import { db, deleteWord, initialize, saveWord } from '../db/database';
import { starterWords } from '../domain/starter';
import { defaultConfig } from '../domain/models';
import { advance, startSession, submitAnswer } from '../practice/engine';
import { createLocalReader, wholeRead } from './localReader';

/** The page's own tracker; this process has one, so it is passed on as the page would. */
const nothing = async (): Promise<ChangeSet> => ({ sequence: 0, tables: {} });
beforeEach(async () => {
  await db.delete();
  await db.open();
  await initialize();
});

it('returns exactly what one complete read returns, after every kind of write (v0.17.6)', async () => {
  const reader = createLocalReader(nothing);
  const same = async () => {
    const [read, whole] = [await reader.read('', false), await wholeRead('')];
    expect(read.content).toBe(whole.content);
    expect({ ...read.local, exportedAt: '' }).toEqual({ ...whole.local, exportedAt: '' });
  };
  await same();
  const words = starterWords();
  await db.words.bulkPut(words);
  await same();
  await saveWord({ ...words[0], notes: 'edited' }, words[0]);
  await same();
  const { id } = await startSession({ ...defaultConfig, exercises: ['ja-en-type'], count: 4 });
  await same();
  for (let i = 0; i < 3; i++) {
    const { questions, index } = (await db.sessions.get(id))!;
    await submitAnswer(id, questions[index].targets[0].id, 'wrong', { hint: false, durationMs: 1 });
    await same();
    await advance(id);
    await same();
  }
  await deleteWord(words[1].id);
  await same();
  await db.words.where('id').above('').modify({ archived: true });
  await same();
  await db.settings.update('user', { theme: 'dark' });
  await db.studyTime.put({ id: 't', day: '2026-12-29', exercise: 'ja-en-type', durationMs: 5 });
  await same();
  await db.words.clear();
  await db.studyTime.clear();
  await same();
});

it('reads only the changed rows of large tables again', async () => {
  const words = starterWords();
  await db.words.bulkPut(words);
  const reader = createLocalReader(nothing);
  const first = await reader.read('', false);
  await db.words.update(words[0].id, { notes: 'edited' });
  const second = await reader.read('', false);
  const before = new Map(first.local.words.map((word) => [word.id, word]));
  const reread = second.local.words.filter((word) => before.get(word.id) !== word);
  expect(reread.map((word) => word.id)).toEqual([words[0].id]);
  // An explicit Sync now trusts nothing it remembered.
  const thorough = await reader.read('', true);
  expect(thorough.local.words.every((word) => before.get(word.id) !== word)).toBe(true);
});

it('starts again when a write is reported after the rows were read', async () => {
  const words = starterWords();
  await db.words.bulkPut(words);
  let calls = 0;
  const reader = createLocalReader(async (): Promise<ChangeSet> => {
    calls++;
    // The page writes once more, right after the changed rows were read.
    if (calls !== 12) return { sequence: calls, tables: {} };
    await db.words.update(words[2].id, { notes: 'late' });
    return { sequence: calls, tables: { words: [words[2].id] } };
  });
  const read = await reader.read('', false);
  expect(calls).toBeGreaterThan(12);
  expect(read.local.words.find((word) => word.id === words[2].id)?.notes).toBe('late');
  expect(read.content).toBe((await wholeRead('')).content);
});

it('falls back to one complete read while changes keep arriving', async () => {
  await db.words.bulkPut(starterWords());
  let sequence = 0;
  const reader = createLocalReader(async () => ({
    sequence: ++sequence,
    tables: { words: ['someone-else'] },
  }));
  expect((await reader.read('', false)).content).toBe((await wholeRead('')).content);
});

it('hands out each written key once and asks for a complete read when some were missed', async () => {
  const start = changesSince(-1);
  expect(start.tables).toBeUndefined();
  await db.metadata.put({ key: 'one', value: '1' });
  const next = changesSince(start.sequence);
  expect(next.tables).toEqual({ metadata: ['one'] });
  expect(changesSince(next.sequence).tables).toEqual({});
  expect(changesSince(start.sequence).tables).toBeUndefined();
});
