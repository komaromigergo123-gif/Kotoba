import { beforeEach, expect, it, vi } from 'vitest';
import { canonical } from '../domain/canonical';
import { defaultConfig, type Session } from '../domain/models';
import { starterWords } from '../domain/starter';
import { finishSession, startSession, submitAnswer, advance } from '../practice/engine';
import { createBackup } from '../backup/snapshot';
import { undoAnswer } from '../practice/undo';
import { db, initialize, KotobaDB } from './database';
import { packFinishedSessions, type SnapshotRow } from './snapshots';

// One stored copy of the words and sentences of finished sessions (v0.18.0, issue #27 phase 2.3).
const words = starterWords()
  .slice(0, 8)
  .map((word) => ({ ...word, packIds: [] }));
async function raw<T>(table: string): Promise<T[]> {
  const request = db.backendDB().transaction(table).objectStore(table).getAll();
  return new Promise((resolve) => (request.onsuccess = () => resolve(request.result as T[])));
}
async function rawPut(table: string, rows: unknown[]) {
  const trans = db.backendDB().transaction(table, 'readwrite');
  for (const row of rows) trans.objectStore(table).put(row);
  await new Promise((resolve) => (trans.oncomplete = resolve));
}
async function practiced() {
  const s = await startSession({
    ...defaultConfig,
    adaptive: false,
    exercises: ['ja-en-type'],
    count: 8,
    maxRetries: 0,
  });
  for (let i = 0; i < 8; i++) {
    const now = (await db.sessions.get(s.id))!;
    await submitAnswer(s.id, now.questions[i].targets[0].id, 'wrong', {
      hint: false,
      durationMs: 1,
    });
    if (i < 7) await advance(s.id);
  }
  const before = (await db.sessions.get(s.id))!;
  await finishSession(s.id);
  return { id: s.id, before };
}
beforeEach(async () => {
  vi.restoreAllMocks();
  await db.delete();
  await db.open();
  await initialize();
  await db.words.bulkPut(words);
});
const idle = async () => undefined;

it('stores each word version once and returns every session as it was', async () => {
  const sessions: Session[] = [];
  for (let i = 0; i < 4; i++) {
    const { id, before } = await practiced();
    const session = (await db.sessions.get(id))!;
    expect(session.questions).toEqual(before.questions);
    sessions.push(session);
  }
  expect((await raw('sessionSnapshots')).length).toBe(words.length);
  const [row] = await raw<{ questions: { targets: { $: string }[] }[] }>('sessions');
  expect(row.questions[0].targets[0]).toEqual({ $: expect.any(String) });
  const size = (value: unknown) => JSON.stringify(value).length;
  expect(size(await raw('sessions'))).toBeLessThan(size(sessions) * 0.7);
  // An edited word is a new version; what was practiced keeps the old one.
  await db.words.update(words[0].id, {
    meanings: ['edited'],
    updatedAt: '2030-01-01T00:00:00.000Z',
  });
  await practiced();
  expect((await raw('sessionSnapshots')).length).toBe(words.length + 1);
  const other = new KotobaDB();
  const all = await other.sessions.bulkGet(sessions.map(({ id }) => id));
  other.close();
  expect(all).toEqual(sessions);
});
it('gives every reader its own copy', async () => {
  const { id } = await practiced();
  const one = (await db.sessions.get(id))!;
  one.questions[0].targets[0].meanings.push('changed by a reader');
  expect((await db.sessions.get(id))!.questions[0].targets[0].meanings).not.toContain(
    'changed by a reader',
  );
});
it('can return to a finished session with Undo', async () => {
  const { id } = await practiced();
  if (await undoAnswer('practice')) {
    const session = (await db.sessions.get(id))!;
    expect(session.status).toBe('active');
    expect(session.questions[7].targets[0].japanese).toBeTruthy();
  }
});
it('keeps synchronized rows to the character and leaves other rows alone', async () => {
  const { id } = await practiced();
  const text = canonical((await db.sessions.get(id))!);
  const odd = JSON.stringify(await db.sessions.get(id)); // Not canonical: stored as it is.
  const rows = [
    { key: `sessions/${id}`, text },
    { key: 'sessions/odd', text: odd },
    { key: 'words/w', text: '{"id":"w","questions":[]}' },
  ];
  await db.syncRows.bulkPut(rows);
  expect(await db.syncRows.bulkGet(rows.map(({ key }) => key))).toEqual(rows);
  expect(await db.syncRows.where('key').startsWith('sessions/').toArray()).toEqual(
    [rows[1], rows[0]].sort((a, b) => (a.key < b.key ? -1 : 1)),
  );
  const stored = await raw<{ key: string; text?: string }>('syncRows');
  expect(stored.filter((row) => row.text === undefined).map(({ key }) => key)).toEqual([
    `sessions/${id}`,
  ]);
  await db.syncRows.clear();
  expect(await raw('syncSnapshots')).toEqual([]);
  expect(await raw('sessionSnapshots')).toHaveLength(words.length);
});
it('packs what earlier versions stored whole, in steps, without changing the library', async () => {
  const { id } = await practiced();
  const session = (await db.sessions.get(id))!;
  const whole = Array.from({ length: 45 }, (_, i) => ({ ...session, id: `old-${i}` }));
  await db.sessions.clear();
  await rawPut('sessions', whole);
  await rawPut(
    'syncRows',
    whole.map((row) => ({ key: `sessions/${row.id}`, text: canonical(row) })),
  );
  const [before, log, texts] = [
    (await createBackup()).sessions,
    await db.changeLog.count(),
    await db.syncRows.toArray(),
  ];
  // Interrupted after two steps, both kinds of rows are readable; it continues later.
  let steps = 0;
  await packFinishedSessions(db, idle, () => steps++ >= 2);
  expect((await raw<object>('sessions')).filter((row) => 'packed' in row)).toHaveLength(40);
  expect((await createBackup()).sessions).toEqual(before);
  await packFinishedSessions(db, idle);
  for (const table of ['sessions', 'syncRows'])
    expect((await raw<object>(table)).every((row) => 'packed' in row)).toBe(true);
  expect((await createBackup()).sessions).toEqual(before);
  expect(await db.syncRows.toArray()).toEqual(texts);
  expect(await db.changeLog.count()).toBe(log);
  // Once done it is not looked for again.
  const wait = vi.fn(idle);
  await packFinishedSessions(db, wait);
  expect(wait).not.toHaveBeenCalled();
});
it('never reuses a stored entry with other content', async () => {
  const { id } = await practiced();
  const session = (await db.sessions.get(id))!;
  const entries = await raw<SnapshotRow>('sessionSnapshots');
  await db.sessions.clear();
  // As if another word had the same hash.
  await rawPut('sessionSnapshots', [{ key: entries[0].key, value: { id: 'another' } }]);
  await db.sessions.put(session);
  expect(await db.sessions.get(id)).toEqual(session);
  expect((await raw<object>('sessions')).some((row) => 'packed' in row)).toBe(false);
});
