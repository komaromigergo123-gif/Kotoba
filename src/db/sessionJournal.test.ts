import Dexie from 'dexie';
import { beforeEach, describe, expect, it } from 'vitest';
import { advance, finishSession, startSession, submitAnswer } from '../practice/engine';
import { undoAnswer } from '../practice/undo';
import { defaultConfig, type Session } from '../domain/models';
import { starterWords } from '../domain/starter';
import { createBackup } from '../backup/snapshot';
import { db, initialize, KotobaDB } from './database';
import { difference, identical, patched } from './patch';
import { forgetVersions, type JournalRow } from './sessionJournal';

// Constant writes per answer (v0.18.0, issue #27 phase 3).
const words = starterWords()
  .slice(0, 40)
  .map((word) => ({ ...word, packIds: [] }));
beforeEach(async () => {
  forgetVersions();
  await db.delete();
  await db.open();
  await initialize();
  await db.words.bulkPut(words);
});
/** The rows as IndexedDB holds them, below every layer. */
async function stored<T>(table: string): Promise<T[]> {
  const raw = db.backendDB().transaction(table).objectStore(table).getAll();
  return new Promise((resolve, reject) => {
    raw.onsuccess = () => resolve(raw.result as T[]);
    raw.onerror = () => reject(raw.error);
  });
}
const start = (count: number, extra: Partial<Session['config']> = {}) =>
  startSession({
    ...defaultConfig,
    adaptive: false,
    exercises: ['ja-en-type'],
    count,
    ...extra,
  });
async function answer(id: string, text = 'wrong') {
  const s = (await db.sessions.get(id))!;
  const q = s.questions[s.index];
  return submitAnswer(id, q.targets[0].id, text, { hint: false, durationMs: 1 });
}
const size = (rows: unknown[]) => JSON.stringify(rows).length;

describe('patches', () => {
  it('turn any version into any other and leave both untouched', () => {
    let seed = 7;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const value = (depth: number): unknown => {
      const kind = random(depth ? 6 : 4);
      if (kind === 0) return random(5);
      if (kind === 1) return ['a', 'b', undefined, null][random(4)];
      if (kind === 2) return random(2) === 0;
      if (kind === 3) return [];
      if (kind === 4) return Array.from({ length: random(5) }, () => value(depth - 1));
      return Object.fromEntries(
        Array.from({ length: random(5) }, () => ['klmno'[random(5)], value(depth - 1)]),
      );
    };
    for (let i = 0; i < 4000; i++) {
      const [from, to] = [value(4), value(4)];
      const [a, b] = [structuredClone(from), structuredClone(to)];
      const patch = difference(from, to);
      expect(patch === undefined).toBe(identical(from, to));
      expect(identical(patched(from, structuredClone(patch)), to)).toBe(true);
      expect(identical(from, a) && identical(to, b)).toBe(true);
    }
  });
});

describe('a session in progress', () => {
  it('writes about the same for an answer of a short and of a long session', async () => {
    const written: Record<number, number> = {};
    for (const count of [5, 40]) {
      const s = await start(count, { maxRetries: 0 });
      await answer(s.id);
      await advance(s.id);
      const before = await stored<JournalRow>('sessionJournal');
      await answer(s.id);
      const rows = await stored<JournalRow>('sessionJournal');
      written[count] =
        size(rows.slice(before.length)) +
        size((await stored<Session>('sessions')).filter((row) => row.status === 'active')) +
        size(await stored('undoCheckpoints'));
      expect(rows.length).toBeGreaterThan(before.length);
      await finishSession(s.id);
    }
    expect(written[40]).toBeLessThan(written[5] * 1.1);
    expect(written[40]).toBeLessThan(8_000);
  });
  it('reads the same from memory, from storage and on another connection', async () => {
    const s = await start(6);
    await answer(s.id);
    await advance(s.id);
    await answer(s.id, 'other');
    const [session, checkpoint, backup] = [
      await db.sessions.get(s.id),
      await db.undoCheckpoints.get('practice'),
      await createBackup(),
    ];
    forgetVersions();
    expect(await db.sessions.get(s.id)).toEqual(session);
    forgetVersions();
    expect(await db.undoCheckpoints.get('practice')).toEqual(checkpoint);
    forgetVersions();
    expect((await createBackup()).sessions).toEqual(backup.sessions);
    const other = new KotobaDB();
    try {
      forgetVersions();
      expect(await other.sessions.toArray()).toEqual([session]);
      expect(await other.sessions.where('status').equals('active').first()).toEqual(session);
      const seen: Session[] = [];
      await other.sessions.each((row) => seen.push(row));
      expect(seen).toEqual([session]);
      expect(await other.sessions.filter((row) => row.questions.length >= 6).count()).toBe(1);
      expect(await other.sessions.bulkGet([s.id, 'none'])).toEqual([session, undefined]);
    } finally {
      other.close();
    }
  });
  it('returns to every earlier state with Undo, also after reopening', async () => {
    const s = await start(6);
    for (let i = 0; i < 4; i++) {
      const before = (await db.sessions.get(s.id))!;
      await answer(s.id, i % 2 ? 'wrong' : before.questions[i].expected[0]);
      if (i % 2) await advance(s.id);
      forgetVersions();
      expect(await undoAnswer('practice')).toBe(true);
      const after = (await db.sessions.get(s.id))!;
      expect({ ...after, revision: 0 }).toEqual({ ...before, revision: 0 });
      await answer(s.id, 'again');
      await advance(s.id);
    }
    expect(await db.attempts.count()).toBe(4);
  });
  it('is stored whole when it ends, without a journal, and can still be undone', async () => {
    const s = await start(2, { maxRetries: 0 });
    for (let i = 0; i < 2; i++) {
      await answer(s.id);
      await advance(s.id);
    }
    const [row] = await stored<Session>('sessions');
    expect(row).toMatchObject({ status: 'completed' });
    expect(row.questions).toHaveLength(2);
    expect(await stored('sessionJournal')).toEqual([]);
    forgetVersions();
    expect((await db.sessions.get(s.id))?.questions.map((q) => q.id)).toEqual(
      row.questions.map((q) => q.id),
    );
    const checkpoint = await db.undoCheckpoints.get('practice');
    if (checkpoint) {
      expect(await undoAnswer('practice')).toBe(true);
      expect((await db.sessions.get(s.id))?.status).toBe('active');
    }
  });
  it('keeps an interrupted write out, in storage and in memory', async () => {
    const s = await start(4);
    await answer(s.id);
    const before = await db.sessions.get(s.id);
    const undo = await db.undoCheckpoints.get('practice');
    await expect(
      db.transaction('rw', db.library, async () => {
        await db.sessions.update(s.id, { index: 3 });
        await db.undoCheckpoints.delete('practice');
        throw new Error('Interrupted');
      }),
    ).rejects.toThrow('Interrupted');
    expect(await db.sessions.get(s.id)).toEqual(before);
    expect(await db.undoCheckpoints.get('practice')).toEqual(undo);
    await advance(s.id);
    forgetVersions();
    expect((await db.sessions.get(s.id))?.index).toBe(1);
  });
  it('continues a session and its Undo that an earlier version stored whole', async () => {
    const s = await start(4);
    await answer(s.id);
    const session = (await db.sessions.get(s.id))!;
    const checkpoint = (await db.undoCheckpoints.get('practice'))!;
    // As v0.17.7 left them.
    const raw = db
      .backendDB()
      .transaction(['sessions', 'undoCheckpoints', 'sessionJournal'], 'readwrite');
    raw.objectStore('sessions').put(session);
    raw.objectStore('undoCheckpoints').put(checkpoint);
    raw.objectStore('sessionJournal').clear();
    await new Promise((resolve) => (raw.oncomplete = resolve));
    forgetVersions();
    expect(await db.sessions.get(s.id)).toEqual(session);
    await advance(s.id);
    await answer(s.id);
    forgetVersions();
    expect((await db.sessions.get(s.id))?.index).toBe(1);
    expect(await undoAnswer('practice')).toBe(true);
    expect((await db.sessions.get(s.id))?.feedback).toBeUndefined();
    const [row] = await stored<{ questions?: unknown }>('sessions');
    expect(row.questions).toBeUndefined();
  });
  it('leaves nothing behind when sessions are deleted or cleared', async () => {
    const s = await start(4);
    await answer(s.id);
    const undo = await db.undoCheckpoints.get('practice');
    await db.sessions.delete(s.id);
    expect((await stored<JournalRow>('sessionJournal')).filter((row) => row.id === s.id)).toEqual(
      [],
    );
    // The Undo record is whole again and still describes the deleted session.
    expect(await db.undoCheckpoints.get('practice')).toEqual(undo);
    await start(4);
    await db.sessions.clear();
    expect(await stored('sessionJournal')).toEqual([]);
  });
  it('offers no Undo when its session was replaced from outside', async () => {
    const s = await start(4);
    await answer(s.id);
    const raw = db.backendDB().transaction('sessionJournal', 'readwrite');
    raw.objectStore('sessionJournal').clear();
    await new Promise((resolve) => (raw.oncomplete = resolve));
    forgetVersions();
    expect((await db.undoCheckpoints.toArray())[0].guard).toBe('unreadable');
    expect(await undoAnswer('practice')).toBe(false);
    expect(await db.attempts.count()).toBe(1);
  });
  it('refuses a second session with the same ID without touching the first', async () => {
    const s = await start(4);
    await answer(s.id);
    const before = await db.sessions.get(s.id);
    await expect(db.sessions.add({ ...s, index: 2 })).rejects.toThrow();
    forgetVersions();
    expect(await db.sessions.get(s.id)).toEqual(before);
  });
});

it('equals plain storage through a long random history', async () => {
  // The same writes to a database without the journal are the reference.
  const plain = new Dexie('plain-reference');
  plain.version(1).stores({ sessions: 'id,status,startedAt', undoCheckpoints: 'scope' });
  await plain.delete();
  await plain.open();
  let seed = 11;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const template = await start(12);
  await db.sessions.clear();
  const ids = ['a', 'b', 'c'];
  for (let step = 0; step < 400; step++) {
    const id = ids[random(3)];
    const known = (await db.sessions.get(id)) ?? { ...template, id };
    const questions = known.questions.slice();
    const at = random(questions.length);
    const kind = random(9);
    if (kind === 0) questions.splice(at, 0, { ...questions[0], id: `new-${step}` });
    if (kind === 1 && questions.length > 3) questions.splice(at, 1);
    if (kind === 2) questions[at] = { ...questions[at], prompt: `edited ${step}` };
    const next: Session = {
      ...known,
      questions,
      index: random(5),
      revision: step,
      resolved: random(2) ? [...known.resolved, `r${step}`] : [],
      status: random(12) ? 'active' : 'completed',
    };
    if (random(3)) delete next.formGuidance;
    else next.formGuidance = { questionId: 'q', message: String(step) };
    const checkpoint = {
      scope: 'practice',
      session: known,
      expectedSession: next,
      createdSessions: [],
      guard: 'g',
    };
    const abort = !random(10);
    for (const target of [db, plain]) {
      await target
        .transaction('rw', ['sessions', 'undoCheckpoints'], async () => {
          if (kind === 3) await target.table('sessions').delete(id);
          else if (kind === 4) await target.table('sessions').update(id, { index: step });
          else await target.table('sessions').put(next);
          if (kind > 5) await target.table('undoCheckpoints').put(checkpoint);
          if (abort) throw new Error('abort');
        })
        .catch(() => undefined);
    }
    if (!random(4)) forgetVersions();
    for (const table of ['sessions', 'undoCheckpoints'])
      expect(await db.table(table).toArray()).toEqual(await plain.table(table).toArray());
  }
  plain.close();
});
