import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db/database';
import { plannedCount, type Session } from '../domain/models';
import { finishSession } from '../practice/engine';
import { createBackup } from '../backup/snapshot';
import { restoreBackup } from '../backup/restore';
import { guidedFixture } from './fixture';
import { continuePack } from './continuePack';
import {
  DEFAULT_READINESS_QUESTIONS,
  guidedPreferencesSchema,
  packLearningSchema,
  readinessQuestionCount,
} from './models';
import {
  rateIntroduction,
  revealIntroduction,
  saveGuidedPreferences,
  syncLearning,
} from './service';

/** D34 option A (v0.16.4): questions per readiness practice session, per pack. */
const packId = 'guided-pack';
const journey = async () => (await db.packLearning.get(packId))!;
const session = async (href: string) =>
  (await db.sessions.get(new URL(href, 'http://localhost').searchParams.get('session')!))!;

async function load(size: number) {
  const fixture = guidedFixture(size, false);
  await db.words.bulkPut(fixture.words);
  await db.packs.bulkPut(fixture.packs);
  await db.examples.bulkPut(fixture.examples);
  await db.settings.put(fixture.settings);
}

/** Introduce every word of the current group and finish its guided session. */
async function introduceGroup() {
  expect(await continuePack(packId)).toBe('/packs/guided-pack/learn');
  const group = (await journey()).groups.at(-1)!;
  for (const id of group.wordIds) {
    await revealIntroduction(packId, group.id, id);
    await rateIntroduction(packId, group.id, id, 'unfamiliar');
  }
  const guided = (await db.sessions.toArray()).find((s) => s.status === 'active' && s.guided);
  if (guided) await finishSession(guided.id);
  await syncLearning(packId);
}

/** A one-group pack: after its introduction the next pack practice is readiness practice. */
async function readiness(size = 12): Promise<Session> {
  await load(size);
  await saveGuidedPreferences(packId, { groupSize: 15 });
  await introduceGroup();
  const next = await session(await continuePack(packId));
  expect(next.config).toMatchObject({ preparation: true, packActivity: 'preparation' });
  expect(next.config.preparationGroupId).toBeUndefined();
  return next;
}

beforeEach(async () => {
  await db.delete();
  await db.open();
});

describe('questions per readiness practice session (D34)', () => {
  it('defaults to 10 without writing the preference', async () => {
    const s = await readiness();
    expect(s.config.count).toBe(DEFAULT_READINESS_QUESTIONS);
    expect(plannedCount(s.questions)).toBe(10);
    expect('questionCount' in (await journey()).preferences).toBe(false);
    expect(readinessQuestionCount(guidedPreferencesSchema.parse({}))).toBe(10);
  });

  for (const count of [5, 20])
    it(`plans the chosen ${count} questions`, async () => {
      await load(12);
      await saveGuidedPreferences(packId, { groupSize: 15, questionCount: count });
      await introduceGroup();
      const s = await session(await continuePack(packId));
      expect(s.config.count).toBe(count);
      expect(plannedCount(s.questions)).toBe(count);
    });

  it('plans what remains eligible when the pool is smaller than the selection', async () => {
    await load(2);
    await saveGuidedPreferences(packId, { questionCount: 10000 });
    await introduceGroup();
    const s = await session(await continuePack(packId));
    expect(s.config.count).toBe(10000);
    expect(plannedCount(s.questions)).toBeGreaterThan(0);
    expect(plannedCount(s.questions)).toBeLessThan(40);
  });

  it('keeps group practice, its scope and its plan unchanged', async () => {
    await load(12);
    await saveGuidedPreferences(packId, { groupSize: 5, questionCount: 3 });
    await introduceGroup();
    const s = await session(await continuePack(packId));
    expect(s.config.preparationGroupId).toBeDefined();
    expect(s.config.count).toBe(10);
  });

  it('leaves a planned session unchanged when the preference changes, and resumes it', async () => {
    const s = await readiness();
    await saveGuidedPreferences(packId, { questionCount: 30 });
    expect(await continuePack(packId)).toContain(s.id);
    const resumed = (await db.sessions.get(s.id))!;
    expect(resumed.config.count).toBe(10);
    expect(resumed.questions).toEqual(s.questions);
    await finishSession(s.id);
    const next = await session(await continuePack(packId));
    expect(next.config.count).toBe(30);
  });

  it('keeps the value through a backup round trip and older backups without it', async () => {
    await load(4);
    await saveGuidedPreferences(packId, { questionCount: 25, includePrevious: true });
    const backup = await createBackup();
    expect(backup.packLearning[0].preferences.questionCount).toBe(25);
    await saveGuidedPreferences(packId, { questionCount: 7 });
    await restoreBackup(backup);
    expect((await journey()).preferences.questionCount).toBe(25);
    // A backup written before v0.16.4 has no value: restored as is, read as 10.
    const older = structuredClone(backup);
    delete older.packLearning[0].preferences.questionCount;
    await restoreBackup(older);
    expect('questionCount' in (await journey()).preferences).toBe(false);
    expect(readinessQuestionCount((await journey()).preferences)).toBe(10);
    // Other preferences are untouched by a count change.
    await saveGuidedPreferences(packId, { questionCount: 15 });
    expect((await journey()).preferences).toMatchObject({
      groupSize: 10,
      objective: 'balanced',
      retrieval: 'mixed',
      includePrevious: true,
      questionCount: 15,
    });
  });

  it('refuses values outside the question count range', () => {
    for (const value of [0, -1, 2.5, 10001, '10'])
      expect(guidedPreferencesSchema.safeParse({ questionCount: value }).success).toBe(false);
    for (const value of [1, 10, 10000])
      expect(guidedPreferencesSchema.parse({ questionCount: value }).questionCount).toBe(value);
  });

  it('an older client keeps the library valid and only resets the count to 10', () => {
    // The v0.16.3 schema: the same object without the optional field (zod strips unknown keys).
    const older = guidedPreferencesSchema.omit({ questionCount: true });
    const saved = packLearningSchema.parse({
      version: 1,
      packId,
      preferences: { groupSize: 5, questionCount: 30, includePrevious: true },
      groups: [],
    });
    const parsed = older.parse(saved.preferences);
    expect(parsed).toEqual({
      groupSize: 5,
      objective: 'balanced',
      retrieval: 'mixed',
      includePrevious: true,
    });
    expect(readinessQuestionCount(parsed)).toBe(10);
  });
});
