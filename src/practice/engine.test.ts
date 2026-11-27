import { beforeEach, describe, it, expect } from 'vitest';
import { db } from '../db/database';
import { defaultConfig as adaptiveDefaults, defaultSettings } from '../domain/models';
import { starterWords } from '../domain/starter';
import {
  generateQuestions,
  startSession,
  submitAnswer,
  advance,
  selectPool,
  acceptManually,
} from './engine';
const defaultConfig = { ...adaptiveDefaults, adaptive: false, maxRetries: 0 };
const words = starterWords();
beforeEach(async () => {
  await db.delete();
  await db.open();
  await db.words.bulkAdd(words);
  await db.settings.put(defaultSettings);
});
describe('session engine', () => {
  it('rejects insufficient eligible vocabulary instead of fabricating choices', () => {
    expect(() =>
      generateQuestions([words[0]], { ...defaultConfig, exercises: ['matching'] }, 1),
    ).toThrow(/eligible/);
    expect(() =>
      generateQuestions([words[34]], { ...defaultConfig, exercises: ['reading'] }, 1),
    ).toThrow(/eligible/);
  });
  it('generates deterministic targets and exact planned lengths', () => {
    for (const count of [1, 6, 7, 12, 13]) {
      const c = { ...defaultConfig, count };
      const q = generateQuestions(words, c, 42);
      expect(q.reduce((n, q) => n + q.targets.length, 0)).toBe(count);
      expect(q.map((q) => [q.exercise, q.targets.map((w) => w.id)])).toEqual(
        generateQuestions(words, c, 42).map((q) => [q.exercise, q.targets.map((w) => w.id)]),
      );
    }
  });
  it('never generates a one-pair matching round, even at a session boundary', () => {
    expect(() =>
      generateQuestions(words, { ...defaultConfig, count: 1, exercises: ['matching'] }, 1),
    ).toThrow(/two/);
    for (const count of [2, 3, 6, 7, 13, 19]) {
      const q = generateQuestions(words, { ...defaultConfig, count, exercises: ['matching'] }, 3);
      expect(q.reduce((n, q) => n + q.targets.length, 0)).toBe(count);
      expect(q.every((q) => q.targets.length >= 2)).toBe(true);
    }
  });
  it('explains counts that a small matching pool cannot fill without one-pair rounds', () => {
    expect(() =>
      generateQuestions(
        words.slice(0, 2),
        { ...defaultConfig, count: 5, exercises: ['matching'] },
        1,
      ),
    ).toThrow(/even question count/);
    const q = generateQuestions(
      words.slice(0, 3),
      { ...defaultConfig, count: 4, exercises: ['matching'] },
      1,
    );
    expect(q.map((q) => q.targets.length)).toEqual([2, 2]);
  });
  it('prevents duplicate submissions and persists completion', async () => {
    const s = await startSession({ ...defaultConfig, count: 1, exercises: ['ja-en-type'] });
    const q = s.questions[0];
    await Promise.all([
      submitAnswer(s.id, q.targets[0].id, q.expected[0], { hint: false, durationMs: 10 }),
      submitAnswer(s.id, q.targets[0].id, q.expected[0], { hint: false, durationMs: 10 }),
    ]);
    expect(await db.attempts.count()).toBe(1);
    await advance(s.id);
    expect((await db.sessions.get(s.id))?.status).toBe('completed');
  });
  it('counts matching errors as attempts and correct targets as planned progress', async () => {
    const s = await startSession({ ...defaultConfig, count: 6, exercises: ['matching'] });
    const q = s.questions[0];
    const a = q.targets[0],
      b = q.targets[1];
    await submitAnswer(s.id, a.id, b.id, { hint: false, durationMs: 10 });
    expect((await db.sessions.get(s.id))?.resolved).toHaveLength(0);
    await advance(s.id);
    await submitAnswer(s.id, a.id, a.id, { hint: false, durationMs: 10 });
    expect((await db.sessions.get(s.id))?.resolved).toEqual([a.id]);
    expect(await db.attempts.count()).toBe(2);
    expect((await db.sessions.get(s.id))?.planned).toBe(6);
    await advance(s.id);
    await submitAnswer(s.id, a.id, a.id, { hint: false, durationMs: 10 });
    expect(await db.attempts.count()).toBe(2);
  });
  it('keeps manual overrides separate and preserves expected answer snapshots', async () => {
    const s = await startSession({ ...defaultConfig, count: 1, exercises: ['ja-en-type'] });
    const q = s.questions[0];
    await submitAnswer(s.id, q.targets[0].id, 'my alternative', { hint: false, durationMs: 3 });
    await acceptManually(s.id, 'my alternative');
    expect((await db.attempts.toArray())[0].result).toBe('manual');
    expect((await db.words.get(q.targets[0].id))?.meanings).toContain('my alternative');
    expect((await db.attempts.toArray())[0].expected).not.toContain('my alternative');
  });
  it('keeps unpracticed separate from weak selection and excludes archives', () => {
    expect(selectPool(words, [], { ...defaultConfig, selection: 'weak' })).toHaveLength(0);
    expect(selectPool([{ ...words[0], archived: true }], [], defaultConfig)).toHaveLength(0);
    expect(selectPool(words, [], { ...defaultConfig, selection: 'unpracticed' })).toHaveLength(60);
  });
  it('extends unlimited sessions and survives database reopening', async () => {
    const s = await startSession({ ...defaultConfig, unlimited: true, exercises: ['ja-en-type'] });
    for (const q of s.questions) {
      await submitAnswer(s.id, q.targets[0].id, q.expected[0], { hint: false, durationMs: 2 });
      await advance(s.id);
    }
    db.close();
    await db.open();
    const saved = await db.sessions.get(s.id);
    expect(saved?.status).toBe('active');
    expect(saved!.questions.length).toBeGreaterThan(s.questions.length);
    expect(await db.attempts.count()).toBe(s.questions.length);
  });
});
