import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { KotobaDB } from '../db/database';
import { changesAfter, lastChange, trimLog } from '../db/changeLog';
import type { Held } from '../db/tableObserver';
import { attempt } from '../test-fixtures';
import { outline, type SavedSession } from '../domain/savedSession';
import { observedSkills } from '../progression/observedSkills';
import { groupAttempts, metricsByWord, recentAccuracy } from './metrics';
import { AttemptHistory, markOf, observeAttemptHistory } from './attemptHistory';
import { createHistorySaver, createSessionSaver } from './savedHistory';
import { observeSessions } from './savedSessions';
import { defaultConfig, exerciseIds, type Attempt, type Session } from '../domain/models';
import { generateQuestions } from '../practice/engine';
import { starterWords } from '../domain/starter';

const db = new KotobaDB('saved-history');
const cleanups: (() => void)[] = [];
beforeEach(() => db.open());
afterEach(async () => {
  cleanups.splice(0).forEach((stop) => stop());
  vi.restoreAllMocks();
  await db.delete();
});

const session = (id: string, overrides: Partial<Session>): Session => ({
  id,
  config: defaultConfig,
  seed: 1,
  startedAt: '2026-01-01T00:00:00.000Z',
  status: 'active',
  questions: generateQuestions(starterWords().slice(0, 6), { ...defaultConfig, count: 4 }, 1),
  index: 1,
  resolved: [],
  hintedQuestionIds: [],
  planned: 4,
  ...overrides,
});
const results = ['correct', 'incorrect', 'skipped', 'revealed'] as const;
const attempts = Array.from({ length: 240 }, (_, i) =>
  attempt(i, {
    vocabularyId: `w${i % 17}`,
    sessionId: `${i % 5 === 0 ? 'isolated:' : ''}s${Math.floor(i / 12)}`,
    exercise: exerciseIds[i % (exerciseIds.length - 1)],
    result: results[(i * 7) % 4],
    readingAssisted: i % 9 === 0 ? true : i % 9 === 1 ? undefined : false,
    ...(i % 11 === 0 ? { preparationSupport: true } : {}),
    ...(i % 13 === 0 ? { assessment: 'knew' as const } : {}),
    expected: ['答え', `meaning ${i % 3}`],
  }),
);

/** Everything a page reads from a history equals what the attempts themselves give. */
function expectSame(history: AttemptHistory, rows: Attempt[]) {
  rows = [...rows].sort((a, b) => (a.id < b.id ? -1 : 1));
  const plain = (metrics: Iterable<[string, object]>) =>
    new Map([...metrics].map(([id, m]) => [id, { ...m }] as const));
  expect(history.size).toBe(rows.length);
  expect(new Map(history.attemptsByWord)).toEqual(groupAttempts(rows));
  expect(new Map(history.attemptsBySession)).toEqual(groupAttempts(rows, 'sessionId'));
  expect(plain(history.metrics)).toEqual(plain(metricsByWord(rows)));
  expect(new Map(history.marks)).toEqual(
    new Map([...groupAttempts(rows)].map(([id, own]) => [id, own.map(markOf)])),
  );
  expect(new Map(history.skills)).toEqual(
    new Map([...groupAttempts(rows)].map(([id, own]) => [id, observedSkills(own)])),
  );
  expect(recentAccuracy(history)).toEqual(recentAccuracy(rows));
  for (const [id, own] of groupAttempts(rows, 'sessionId')) {
    const entry = history.sessions.get(id)!;
    expect([...entry.words].sort()).toEqual([...new Set(own.map((a) => a.vocabularyId))].sort());
    expect(entry.last).toBe(
      own
        .map((a) => a.timestamp)
        .sort()
        .at(-1),
    );
  }
}
/** One page: follows the history and saves it. */
function page(target = db) {
  const saver = createHistorySaver(target);
  let history: AttemptHistory | undefined;
  let from: Held<AttemptHistory> | undefined;
  const fail = vi.fn();
  const stop = observeAttemptHistory(
    target,
    (next, seq, start) => {
      history = next;
      from ??= start;
      saver.take(next, seq, start);
    },
    fail,
  );
  const close = () => {
    stop();
    saver.stop();
  };
  cleanups.push(close);
  return {
    saver,
    close,
    fail,
    startedFromSaved: () => !!from,
    async current() {
      const rows = await target.attempts.toCollection().toArray();
      await vi.waitFor(() => expect(history?.size).toBe(rows.length));
      await vi.waitFor(() => expectSame(history!, rows));
      expect(fail).not.toHaveBeenCalled();
      return history!;
    },
  };
}

it('starts from the saved history and rereads only what changed since', async () => {
  await db.attempts.bulkAdd(attempts.slice(0, 200));
  const first = page();
  await first.current();
  expect(first.startedFromSaved()).toBe(false);
  await first.saver.flush();
  first.close();

  // Later answers, an edited and an undone one happen after the save.
  await db.attempts.bulkAdd(attempts.slice(200));
  await db.attempts.update(attempts[3].id, { result: 'correct', automaticResult: 'incorrect' });
  await db.attempts.delete(attempts[20].id);
  const whole = vi.spyOn(db.attempts, 'toArray');
  const rows = vi.spyOn(db.attempts, 'bulkGet');
  const second = page();
  await second.current();
  expect(second.startedFromSaved()).toBe(true);
  expect(whole).not.toHaveBeenCalled();
  expect(rows.mock.calls.flatMap(([ids]) => ids).length).toBe(42);
  // Saving again writes the changed words only, and the next start needs no replay at all.
  await second.saver.flush();
  second.close();
  rows.mockClear();
  const third = page();
  await third.current();
  expect(rows).not.toHaveBeenCalled();
});

it.each([
  ['a damaged word', () => db.wordHistory.update('w3', { attempts: '{"k":[' })],
  ['a missing session', () => db.sessionHistory.clear()],
  [
    'a gap inside the log',
    async () => {
      await db.attempts.delete(attempts[0].id);
      const gap = await lastChange(db.changeLog);
      await db.attempts.put(attempts[1]);
      await db.changeLog.delete(gap);
    },
  ],
  ['a missing word', () => db.wordHistory.delete('w3')],
  ['an unfinished save', () => db.derivedState.update('history', { complete: undefined })],
  ['another format', () => db.derivedState.update('history', { format: 99 })],
  ['a dropped log', () => db.changeLog.clear()],
])('derives the history again after %s', async (_name, damage) => {
  await db.attempts.bulkAdd(attempts);
  const first = page();
  await first.current();
  await first.saver.flush();
  first.close();
  await damage();
  const second = page();
  await second.current();
});

it('stops using a saved history whose text turns out to be unreadable', async () => {
  await db.attempts.bulkAdd(attempts);
  const first = page();
  await first.current();
  await first.saver.flush();
  first.close();
  await db.wordHistory
    .where('id')
    .equals('w3')
    .modify((row) => {
      row.attempts = row.attempts.replace('{', '[');
    });
  let history: AttemptHistory | undefined;
  cleanups.push(observeAttemptHistory(db, (next) => (history = next), vi.fn()));
  await vi.waitFor(() => expect(history).toBeDefined());
  expect(history!.attemptsByWord.get('w4')).toBeDefined();
  expect(() => history!.attemptsByWord.get('w3')).toThrow();
  await vi.waitFor(async () => expect(await db.derivedState.count()).toBe(0));
  await page().current();
});

it('derives everything again for another release, whose predecessor may have written unlogged', async () => {
  await db.attempts.bulkAdd(attempts);
  const first = page();
  await first.current();
  await first.saver.flush();
  first.close();
  await db.derivedState.update('history', { release: '0.0.1' });
  // A returned older release edits an answer without the change log.
  const raw = await new Promise<IDBDatabase>((resolve) => {
    const request = indexedDB.open(db.name);
    request.onsuccess = () => resolve(request.result);
  });
  const store = raw.transaction('attempts', 'readwrite').objectStore('attempts');
  store.put({ ...attempts[2], result: 'correct', manuallyAccepted: true });
  await new Promise((resolve) => (store.transaction.oncomplete = resolve));
  raw.close();
  const second = page();
  await second.current();
  expect(second.startedFromSaved()).toBe(false);
  await second.saver.flush();
  expect((await db.derivedState.get('history'))?.release).not.toBe('0.0.1');
});

it('keeps one valid saved history when two tabs save at once', async () => {
  await db.attempts.bulkAdd(attempts.slice(0, 150));
  const peer = new KotobaDB(db.name);
  const a = page();
  const b = page(peer);
  await Promise.all([a.current(), b.current()]);
  const saving = [a.saver.flush(), b.saver.flush()];
  await db.attempts.bulkAdd(attempts.slice(150));
  await Promise.all(saving);
  await Promise.all([a.current(), b.current()]);
  await Promise.all([a.saver.flush(), b.saver.flush()]);
  a.close();
  b.close();
  peer.close();
  await db.attempts.delete(attempts[1].id);
  await page().current();
});

it('replaces the history after a restore or reset', async () => {
  await db.attempts.bulkAdd(attempts);
  const first = page();
  await first.current();
  await first.saver.flush();
  await db.transaction('rw', db.library, async () => {
    await db.attempts.clear();
    await db.attempts.bulkAdd(attempts.slice(0, 30));
  });
  await first.current();
  await first.saver.flush();
  first.close();
  const second = page();
  await second.current();
  expect(second.startedFromSaved()).toBe(true);
});

it('logs each write in its own transaction, once per row, without gaps after an abort', async () => {
  await db.attempts.bulkAdd(attempts.slice(0, 3));
  const start = await lastChange(db.changeLog);
  await db
    .transaction('rw', db.attempts, async () => {
      await db.attempts.delete(attempts[0].id);
      throw new Error('roll back');
    })
    .catch(() => undefined);
  expect(await lastChange(db.changeLog)).toBe(start);
  await db.transaction('rw', db.library, async () => {
    await db.attempts.update(attempts[0].id, { answer: 'one' });
    await db.attempts.update(attempts[0].id, { answer: 'two' });
  });
  await db.attempts.update(attempts[1].id, { answer: 'three' });
  const changes = await changesAfter(db.changeLog, start);
  expect(changes?.tables.get('attempts')).toEqual(new Set([attempts[0].id, attempts[1].id]));
  expect(await db.changeLog.count()).toBe(3);
  await db.words.clear();
  expect((await changesAfter(db.changeLog, start))?.tables.get('words')).toBeNull();
  // Dropped entries are noticed; the newest always remains.
  for (let i = 0; i < 12; i++) await db.attempts.update(attempts[i % 3].id, { answer: `${i}` });
  await trimLog(db.changeLog, 4);
  expect(await db.changeLog.count()).toBe(4);
  expect(await changesAfter(db.changeLog, start)).toBeUndefined();
  const last = await lastChange(db.changeLog);
  expect((await changesAfter(db.changeLog, last))?.tables.size).toBe(0);
  expect(await changesAfter(db.changeLog, last + 5)).toBeUndefined();
});

it('keeps ended sessions as outlines and ongoing ones whole', async () => {
  const rows = [
    session('a', { status: 'completed', endedAt: '2026-01-02T00:00:00.000Z' }),
    session('b', { status: 'active' }),
    session('c', { status: 'abandoned' }),
  ];
  await db.sessions.bulkAdd(rows);
  const follow = () => {
    const saver = createSessionSaver(db);
    let seen: SavedSession[] | undefined;
    const stop = observeSessions(
      db,
      (next, seq, from) => {
        seen = next;
        saver.take(next, seq, from);
      },
      vi.fn(),
    );
    cleanups.push(stop, saver.stop);
    return {
      saver,
      stop,
      current: async () => {
        const expected = (await db.sessions.toCollection().toArray()).map(outline);
        await vi.waitFor(() => expect(seen).toEqual(expected));
        return seen!;
      },
    };
  };
  const first = follow();
  const seen = await first.current();
  expect(seen[1]).toEqual(rows[1]);
  expect(seen[0]).toMatchObject({ questions: [], questionCount: rows[0].questions.length });
  await first.saver.flush();
  first.stop();
  await db.sessions.update('b', { status: 'completed', endedAt: '2026-01-03T00:00:00.000Z' });
  await db.sessions.update('c', { status: 'active' });
  await db.sessions.delete('a');
  const whole = vi.spyOn(db.sessions, 'toArray');
  const second = follow();
  await vi.waitFor(async () => {
    expect((await second.current()).map(({ id }) => id)).toEqual(['b', 'c']);
  });
  await second.saver.flush();
  expect(await db.sessionIndex.toCollection().primaryKeys()).toEqual(['b']);
  expect(whole).not.toHaveBeenCalled();
});

it('aborts even a caught write if IndexedDB reports a log insertion failure', async () => {
  await db.attempts.add(attempts[0]);
  const add = IDBObjectStore.prototype.add;
  vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (
    this: IDBObjectStore,
    value,
    ...args
  ) {
    // Give the log entry an already used key to force an asynchronous request error.
    return add.call(this, this.name === 'changeLog' ? { ...value, seq: 1 } : value, ...args);
  });
  await expect(
    db.transaction('rw', db.attempts, async () => {
      await db.attempts.put(attempts[1]).catch(() => undefined);
    }),
  ).rejects.toThrow();
  expect(await db.attempts.count()).toBe(1);
});

it('tracks imported IDs containing delimiters across a restart and an Undo', async () => {
  const edited = { ...attempts[0], id: 'legacy,id%2C' };
  await db.attempts.bulkPut([edited, attempts[1]]);
  const first = page();
  await first.current();
  await first.saver.flush();
  first.close();
  const next = page();
  await next.current();
  expect(next.startedFromSaved()).toBe(true);
  await db.attempts.delete(edited.id);
  await next.current();
});
