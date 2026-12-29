import { afterEach, expect, it, vi } from 'vitest';
import { KotobaDB } from '../db/database';
import { attempt } from '../test-fixtures';
import { observeAttemptHistory, type AttemptHistory } from './attemptHistory';
import { groupAttempts, metricsByWord } from './metrics';

let cleanup: (() => void) | undefined;
const db = new KotobaDB('attempt-history');

afterEach(async () => {
  cleanup?.();
  await db.delete();
  vi.restoreAllMocks();
});

it('matches a full read after commits, cross-connection edits, deletion, and replacement', async () => {
  const first = attempt(1, { vocabularyId: 'a', sessionId: 'one' });
  const second = attempt(2, { vocabularyId: 'b', sessionId: 'two' });
  await db.attempts.bulkAdd([second, first]);
  const all = vi.spyOn(db.attempts, 'toArray');
  const indexed = vi.spyOn(db.attempts, 'bulkGet');
  const fail = vi.fn();
  let view: AttemptHistory | undefined;
  cleanup = observeAttemptHistory(db, (next) => (view = next), fail);
  async function expectCurrent() {
    const rows = await db.attempts.toCollection().toArray();
    await vi.waitFor(() => {
      expect(view?.size).toBe(rows.length);
      expect(new Map(view?.metrics)).toEqual(metricsByWord(rows));
      expect(new Map(view?.attemptsByWord)).toEqual(groupAttempts(rows));
      expect(new Map(view?.attemptsBySession)).toEqual(groupAttempts(rows, 'sessionId'));
      expect(fail).not.toHaveBeenCalled();
    });
  }
  await expectCurrent();
  const unaffected = view!.metrics.get('b');
  const answer = attempt(0, { vocabularyId: 'a', sessionId: 'one', result: 'incorrect' });
  await db.attempts.add(answer);
  await expectCurrent();
  expect(view!.metrics.get('b')).toBe(unaffected);
  expect(indexed).toHaveBeenLastCalledWith([answer.id]);
  expect(all).toHaveBeenCalledTimes(1);

  const peer = new KotobaDB(db.name);
  try {
    await peer.attempts.put({ ...answer, vocabularyId: 'b', sessionId: 'two', result: 'correct' });
    await expectCurrent();
    await expect(
      peer.transaction('rw', peer.attempts, async () => {
        await peer.attempts.delete(first.id);
        throw new Error('roll back');
      }),
    ).rejects.toThrow('roll back');
    await expectCurrent();
    await peer.attempts.delete(first.id);
    await expectCurrent();
    expect(all).toHaveBeenCalledTimes(1);

    await peer.transaction('rw', peer.attempts, async () => {
      await peer.attempts.clear();
      await peer.attempts.bulkPut(Array.from({ length: 60 }, (_, i) => attempt(i + 100)));
    });
    await expectCurrent();
    expect(all).toHaveBeenCalledTimes(2);

    db.close();
    await peer.attempts.put(first);
    await db.open();
    await expectCurrent();
    expect(all.mock.calls.length).toBeGreaterThanOrEqual(3);
  } finally {
    peer.close();
  }
});
