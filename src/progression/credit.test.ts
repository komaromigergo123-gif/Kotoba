import { beforeEach, describe, expect, it } from 'vitest';
import { db, deleteWord } from '../db/database';
import { guidedFixture } from '../guided/fixture';
import { guidedConfig, planGuidedQuestions } from '../guided/policy';
import { guidedPreferencesSchema } from '../guided/models';
import {
  rateIntroduction,
  revealIntroduction,
  saveGuidedPreferences,
  startLearning,
} from '../guided/service';
import { undoAnswer } from '../practice/undo';
import { createBackup } from '../backup/snapshot';
import { restoreBackup } from '../backup/restore';
import type { ExerciseId } from '../domain/models';
import { packPreparation } from './policy';
import { preparationSkills, preparationWeights, skillProgress } from './skills';
import { creditFor, creditKey, FAMILIARITY_CREDIT, parseCredits, readCredits } from './credit';

// Synthetic verification only (D39).
const packId = 'guided-pack';
beforeEach(async () => {
  await db.delete();
  await db.open();
});

describe('introduction familiarity credit (D39)', () => {
  it('grants the four easiest recognition exercises: 21% when all nine apply', () => {
    const { words } = guidedFixture(1, false);
    const all = () => true;
    expect(preparationSkills(words[0], [], [], all, true).percent).toBeCloseTo(21);
    expect(preparationSkills(words[0], [], [], all, false).percent).toBe(0);
    expect(FAMILIARITY_CREDIT.reduce((sum, id) => sum + preparationWeights[id], 0)).toBe(21);
    // An inapplicable credited exercise is not replaced: weights are normalized over the rest.
    const noSentences = (id: ExerciseId) =>
      id !== 'sentence-choice' && id !== 'sentence-completion';
    const progress = preparationSkills(words[0], [], [], noSentences, true);
    expect(progress.percent).toBeCloseTo((100 * 14) / (100 - 7 - 16));
    expect(progress.remaining).toEqual(
      expect.not.arrayContaining(['ja-en-choice', 'en-ja-choice', 'matching']),
    );
    expect(skillProgress([], true)).toEqual(new Set(FAMILIARITY_CREDIT));
  });

  it('records a credit row for Already familiar only, never an attempt, and Undo withdraws it', async () => {
    const f = guidedFixture(10, false);
    await db.words.bulkPut(f.words);
    await db.packs.bulkPut(f.packs);
    await db.settings.put(f.settings);
    await saveGuidedPreferences(packId, { groupSize: 5 });
    await startLearning(packId);
    const group = (await db.packLearning.get(packId))!.groups[0];
    const [first, second] = group.wordIds;
    await revealIntroduction(packId, group.id, first);
    await rateIntroduction(packId, group.id, first, 'unfamiliar');
    await revealIntroduction(packId, group.id, second);
    await rateIntroduction(packId, group.id, second, 'familiar');
    expect(guidedPreferencesSchema.parse({}).includePrevious).toBe(false);
    expect(guidedPreferencesSchema.parse({ includePrevious: true }).includePrevious).toBe(true);
    const old = parseCredits([{ key: creditKey(second, packId), value: new Date().toISOString() }]);
    expect(skillProgress([], creditFor(old, second)).has('word-building')).toBe(false);
    expect(
      skillProgress([], creditFor(await readCredits(db.metadata), second)).has('word-building'),
    ).toBe(true);
    expect(new Set(await readCredits(db.metadata))).toEqual(new Set([second]));
    expect(await db.attempts.count()).toBe(0);
    const words = await db.words.where('packIds').equals(packId).toArray();
    const credited = packPreparation(words, [], [], undefined, await readCredits(db.metadata));
    expect(credited.entries.find((e) => e.word.id === second)!.percent).toBeGreaterThan(0);
    expect(credited.entries.find((e) => e.word.id === first)!.percent).toBe(0);
    expect(await undoAnswer(`guided:${packId}`)).toBe(true);
    expect(await db.metadata.get(creditKey(second, packId))).toBeUndefined();
    await revealIntroduction(packId, group.id, second);
    await rateIntroduction(packId, group.id, second, 'unfamiliar');
    expect(new Set(await readCredits(db.metadata))).toEqual(new Set());
  });

  it('grants nothing to earlier Already familiar ratings and survives a backup', async () => {
    const f = guidedFixture(10, true); // word 1 is a legacy familiar rating
    await db.words.bulkPut(f.words);
    await db.packs.bulkPut(f.packs);
    await db.settings.put(f.settings);
    expect(new Set(await readCredits(db.metadata))).toEqual(new Set());
    await db.metadata.put({
      key: creditKey(f.words[4].id, packId),
      value: '2026-12-20T00:00:00.000Z',
    });
    const backup = await createBackup();
    expect(new Set(parseCredits(backup.metadata))).toEqual(new Set([f.words[4].id]));
    await restoreBackup(JSON.parse(JSON.stringify(backup)));
    expect(new Set(await readCredits(db.metadata))).toEqual(new Set([f.words[4].id]));
    await deleteWord(f.words[4].id);
    expect(new Set(await readCredits(db.metadata))).toEqual(new Set());
  });

  it('skips credited recognition exercises in introduction practice when recall remains', () => {
    const { words, examples } = guidedFixture(6, false);
    const preferences = guidedPreferencesSchema.parse({ retrieval: 'typed' });
    const config = guidedConfig(
      preferences,
      packId,
      words.map((w) => w.id),
    );
    const credits = new Set(words.map((w) => w.id));
    for (let seed = 0; seed < 12; seed++) {
      const questions = planGuidedQuestions(
        words,
        [],
        [],
        examples,
        preferences,
        config,
        seed,
        false,
        new Map(),
        credits,
      );
      expect(questions.length).toBeGreaterThan(0);
      expect(
        questions.filter((q) => q.exercise === 'ja-en-choice' || q.exercise === 'en-ja-choice'),
      ).toEqual([]);
    }
  });
});

it('rechecks only opted-in credit after a new difficulty, even after recovery, and preserves earned work', async () => {
  const { attempt } = await import('../test-fixtures');
  const f = guidedFixture(10, false);
  await db.words.bulkPut(f.words);
  await db.packs.bulkPut(f.packs);
  await db.settings.put({
    ...f.settings,
    familiarityPolicy: { auto: ['matching', 'word-building'], recheck: ['word-building'] },
  });
  await startLearning(packId);
  const group = (await db.packLearning.get(packId))!.groups[0];
  const id = group.wordIds[0];
  await revealIntroduction(packId, group.id, id);
  await rateIntroduction(packId, group.id, id, 'familiar');
  await db.settings.update('user', { familiarityPolicy: undefined });
  const grants = await readCredits(db.metadata);
  const history = Array.from({ length: 5 }, (_, i) =>
    attempt(i, {
      vocabularyId: id,
      sessionId: 's' + i,
      timestamp: new Date(Date.now() + 1000 + i).toISOString(),
      result: i < 2 ? 'incorrect' : 'correct',
    }),
  );
  const remaining = (attempts: typeof history) =>
    packPreparation(f.words, attempts, [], undefined, grants).entries.find((e) => e.word.id === id)!
      .remaining;
  expect(remaining([])).not.toContain('word-building');
  expect(remaining(history.slice(0, 1))).not.toContain('word-building');
  expect(remaining(history.slice(0, 2))).toContain('word-building');
  expect(remaining(history)).toContain('word-building');
  expect(remaining(history)).not.toContain('matching');
  const earned = attempt(6, { exercise: 'word-building', skill: 'construction', vocabularyId: id });
  expect(remaining([earned, ...history])).not.toContain('word-building');
});
