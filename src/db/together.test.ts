import Dexie from 'dexie';
import { beforeEach, expect, it } from 'vitest';
import { packLibrary } from '../backup/archive';
import { discardAbandoned, stageFile } from '../backup/restore';
import { restoreWithRollback } from '../backup/rollback';
import { createBackup, rowSchemas, type Backup } from '../backup/snapshot';
import { defaultConfig, type Session } from '../domain/models';
import { starterWords } from '../domain/starter';
import { advance, finishSession, startSession, submitAnswer } from '../practice/engine';
import { undoAnswer } from '../practice/undo';
import { portableTables } from '../sync/snapshot';
import { withoutGeneration } from '../test-fixtures';
import { db, initialize } from './database';
import { forgetVersions } from './sessionJournal';
import { packFinishedSessions } from './snapshots';

// The journal, shared snapshots, streamed backups and Undo of v0.18.0 used together, on a library
// as v0.17.7 stored it. Synthetic data only.
const words = starterWords()
  .slice(0, 12)
  .map((word, i) => ({
    ...word,
    packIds: [],
    // A difficult word on its way back, and one marked by hand.
    ...(i === 0 && {
      difficultyRecovery: { enabled: true, markedAt: '2026-01-01T00:00:00.000Z' },
    }),
    ...(i === 1 && { manuallyDifficult: true }),
  }));
async function raw<T>(table: string): Promise<T[]> {
  const request = db.backendDB().transaction(table).objectStore(table).getAll();
  return new Promise((resolve) => (request.onsuccess = () => resolve(request.result as T[])));
}
async function answer(id: string, text = 'wrong') {
  const s = (await db.sessions.get(id))!;
  const q = s.questions[s.index];
  await submitAnswer(id, q.targets[0].id, text, { hint: false, durationMs: 1 });
}
const practice = (count: number) =>
  startSession({ ...defaultConfig, adaptive: false, exercises: ['ja-en-type'], count });
const comparable = (backup: Backup) => ({ ...withoutGeneration(backup), exportedAt: '' });
const idle = async () => undefined;

/** Two finished sessions and an interrupted one with an answer to undo, every row stored whole. */
async function earlierLibrary() {
  for (let round = 0; round < 2; round++) {
    const s = await practice(4);
    await answer(s.id, round ? s.questions[0].expected[0] : 'wrong');
    await advance(s.id);
    await answer(s.id);
    await finishSession(s.id);
  }
  const active = await practice(5);
  await answer(active.id);
  const [sessions, checkpoints] = [await db.sessions.toArray(), await db.undoCheckpoints.toArray()];
  const trans = db
    .backendDB()
    .transaction(
      ['sessions', 'undoCheckpoints', 'sessionJournal', 'sessionSnapshots'],
      'readwrite',
    );
  trans.objectStore('sessionJournal').clear();
  trans.objectStore('sessionSnapshots').clear();
  for (const row of sessions) trans.objectStore('sessions').put(row);
  for (const row of checkpoints) trans.objectStore('undoCheckpoints').put(row);
  await new Promise((resolve) => (trans.oncomplete = resolve));
  forgetVersions();
  return active.id;
}
beforeEach(async () => {
  forgetVersions();
  await db.delete();
  await db.open();
  await initialize();
  await db.words.bulkPut(words);
});

it('an upgraded library is packed, practiced, backed up, restored and undone without a loss', async () => {
  const id = await earlierLibrary();
  const before = comparable(await createBackup());
  await packFinishedSessions(db, idle);
  expect(comparable(await createBackup())).toEqual(before);
  // Study goes on in the new form, and Undo returns to the upgraded state.
  await advance(id);
  await answer(id);
  const answered = comparable(await createBackup());
  const { file } = await packLibrary();
  // The device meanwhile gets something else, then the backup.
  await finishSession(id);
  await answer((await practice(3)).id);
  await db.words.update(words[2].id, { notes: 'Only here' });
  await restoreWithRollback(file);
  forgetVersions();
  expect(comparable(await createBackup())).toEqual(answered);
  await undoAnswer('practice');
  const undone = (await db.sessions.get(id))!;
  expect(undone.index).toBe(1);
  expect(undone.feedback).toBeUndefined();
  expect(await db.attempts.where('sessionId').equals(id).count()).toBe(1);
  await answer(id);
  expect((await db.words.get(words[0].id))!.difficultyRecovery).toEqual(
    words[0].difficultyRecovery,
  );
  expect((await db.words.get(words[1].id))!.manuallyDifficult).toBe(true);
});

it('leaves no obsolete rows after sessions, Undo, restores and interrupted files', async () => {
  const id = await earlierLibrary();
  await packFinishedSessions(db, idle);
  for (let i = 0; i < 3; i++) {
    await advance(id);
    await answer(id);
    await undoAnswer('practice');
    await answer(id);
  }
  const { file } = await packLibrary();
  for (let i = 0; i < 3; i++) await restoreWithRollback(file);
  await finishSession(id);
  const journal = await raw<{ id: string }>('sessionJournal');
  expect(journal.filter((row) => !row.id.startsWith('journey:'))).toEqual([]);
  const used = JSON.stringify(await raw('sessions'));
  for (const { key } of await raw<{ key: string }>('sessionSnapshots')) expect(used).toContain(key);
  expect(await db.staging.count()).toBe(0);
  const copies = (await db.deviceState.toArray()).filter(({ key }) =>
    key.startsWith('restore-rollback-'),
  );
  expect(copies).toHaveLength(1);
  // A tab closed while it checked a file: its rows go at a later start, a fresh check stays.
  const [old, fresh] = [await stageFile(file), await stageFile(file)];
  await db.staging
    .where('id')
    .equals(old.id)
    .modify({ at: Date.now() - 48 * 3_600_000 });
  await discardAbandoned();
  expect(await db.staging.orderBy('id').uniqueKeys()).toEqual([fresh.id]);
});

it('its stored forms are refused by the check every version makes before an upload', async () => {
  const id = await earlierLibrary();
  await packFinishedSessions(db, idle);
  await advance(id);
  const rows = await raw<Session>('sessions');
  expect(rows).toHaveLength(3);
  // v0.17.7 would read these rows as they are; it validates each one before it sends anything.
  for (const row of rows) expect(rowSchemas.sessions.safeParse(row).success).toBe(false);
  for (const row of await db.sessions.toArray())
    expect(rowSchemas.sessions.safeParse(row).success).toBe(true);
});

it('every write of an answer is study progress to the upload schedule', async () => {
  const s = await practice(4);
  const seen: string[][] = [];
  const watch = (parts: object) => {
    const tables = portableTables.filter((name) =>
      Object.keys(parts).some((key) => key.includes(`/${name}/`)),
    );
    if (tables.length) seen.push(tables);
  };
  Dexie.on('storagemutated', watch);
  try {
    for (let i = 0; i < 3; i++) {
      await answer(s.id);
      await advance(s.id);
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  } finally {
    Dexie.on.storagemutated.unsubscribe(watch);
  }
  expect(seen.length).toBeGreaterThan(0);
  for (const tables of seen)
    expect(tables.some((name) => name === 'sessions' || name === 'attempts')).toBe(true);
});
