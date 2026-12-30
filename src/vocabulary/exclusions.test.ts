import { beforeEach, describe, expect, it } from 'vitest';
import { db, deletePack, deleteWord } from '../db/database';
import { guidedFixture } from '../guided/fixture';
import { packProgression } from '../guided/progression';
import { orderedMembers } from '../guided/policy';
import {
  rateIntroduction,
  revealIntroduction,
  saveGuidedPreferences,
  startLearning,
  syncLearning,
} from '../guided/service';
import { advance, libraryWords, startSession, submitAnswer } from '../practice/engine';
import { createBackup } from '../backup/snapshot';
import { restoreBackup } from '../backup/restore';
import { defaultConfig, type Config } from '../domain/models';
import { excludeFromPack, restoreToPack } from './exclusions';
import { activeExclusions, exclusionKey, parseExclusions, readExclusions } from './exclusionRows';

// Synthetic verification only (D38): never the owner's learning database.
const packId = 'guided-pack';
async function seed(size = 15) {
  const f = guidedFixture(size, false);
  await db.words.bulkPut(f.words);
  await db.packs.bulkPut(f.packs);
  await db.examples.bulkPut(f.examples);
  await db.settings.put(f.settings);
  await saveGuidedPreferences(packId, { groupSize: 5 });
  return f;
}
const journey = async () => (await db.packLearning.get(packId))!;
const group = async () => (await journey()).groups.at(-1)!;
async function members() {
  const pack = (await db.packs.get(packId))!;
  return orderedMembers(
    await db.words.where('packIds').equals(packId).toArray(),
    packId,
    pack.wordOrder,
  );
}
async function stage() {
  const [sessions, attempts, examples] = await Promise.all([
    db.sessions.toArray(),
    db.attempts.toArray(),
    db.examples.toArray(),
  ]);
  return packProgression(packId, await members(), await journey(), sessions, attempts, examples);
}
async function introduceNext(familiarity: 'unfamiliar' | 'familiar' = 'unfamiliar') {
  const g = await group();
  const words = new Set((await members()).map((w) => w.id));
  const id = g.wordIds.find((id) => words.has(id) && !g.introduced[id])!;
  await revealIntroduction(packId, g.id, id);
  await rateIntroduction(packId, g.id, id, familiarity);
  return id;
}
const activeGuided = async () =>
  (await db.sessions.toArray()).find((s) => s.status === 'active' && s.guided?.packId === packId);

beforeEach(async () => {
  await db.delete();
  await db.open();
});

describe('excluding a word from a pack (D38)', () => {
  it('removes a pending word from the introduction and continues with the next one', async () => {
    const f = await seed();
    await startLearning(packId);
    const g = await group();
    await introduceNext();
    await introduceNext();
    const excluded = g.wordIds[2];
    await excludeFromPack(excluded, packId);
    await syncLearning(packId);
    const word = (await db.words.get(excluded))!;
    expect(word.packIds).not.toContain(packId);
    expect(word.meanings).toEqual(f.words[2].meanings);
    expect(await db.metadata.get(exclusionKey(packId, excluded))).toBeTruthy();
    expect(await introduceNext()).toBe(g.wordIds[3]);
    expect(await introduceNext()).toBe(g.wordIds[4]);
    // The introduction is over without the excluded word; practice never targets it.
    const session = (await activeGuided())!;
    expect(session.questions.some((q) => q.targets.some((t) => t.id === excluded))).toBe(false);
    const current = await stage();
    expect(current.allowed.map((w) => w.id)).not.toContain(excluded);
    expect((await members()).length).toBe(14);
  });

  it('moves on to practice when the last remaining word of the introduction is excluded', async () => {
    await seed();
    await startLearning(packId);
    const g = await group();
    for (let i = 0; i < 4; i++) await introduceNext();
    await excludeFromPack(g.wordIds[4], packId);
    await syncLearning(packId);
    expect((await group()).phase).toBe('practice');
    expect(await activeGuided()).toBeTruthy();
  });

  it('completes a group whose every word is excluded without recording answers', async () => {
    await seed();
    await startLearning(packId);
    const g = await group();
    for (const id of g.wordIds) await excludeFromPack(id, packId);
    await syncLearning(packId);
    expect((await journey()).groups[0].phase).toBe('complete');
    expect(await db.attempts.count()).toBe(0);
  });

  it('keeps independent memberships and leaves library-wide practice only without one', async () => {
    const f = await seed();
    const shared = f.words[2].id; // also in shared-pack
    const only = f.words[5].id;
    await excludeFromPack(shared, packId);
    await excludeFromPack(only, packId);
    expect((await db.words.get(shared))!.packIds).toEqual(['shared-pack']);
    const library = await db.transaction('r', db.tables, () => libraryWords());
    expect(library.map((w) => w.id)).toContain(shared);
    expect(library.map((w) => w.id)).not.toContain(only);
    const config: Config = {
      ...defaultConfig,
      packIds: [],
      adaptive: false,
      exercises: ['ja-en-type'],
      count: 100,
      selection: 'random',
    };
    const session = await startSession(config);
    const targets = new Set(session.questions.flatMap((q) => q.targets.map((t) => t.id)));
    expect(targets.has(shared)).toBe(true);
    expect(targets.has(only)).toBe(false);
    // Restoring makes it eligible again; deleting the pack returns it to the library too.
    await restoreToPack(only, packId);
    expect((await db.words.get(only))!.packIds).toContain(packId);
    expect(await db.metadata.get(exclusionKey(packId, only))).toBeUndefined();
    await excludeFromPack(only, packId);
    await deletePack(packId);
    expect(await readExclusions(db.metadata)).toEqual([]);
  });

  it('drops pending questions of an active practice session and keeps recorded answers', async () => {
    await seed(8);
    const config: Config = {
      ...defaultConfig,
      packIds: [packId],
      adaptive: false,
      exercises: ['ja-en-type'],
      count: 8,
      selection: 'random',
      maxRetries: 0,
    };
    const session = await startSession(config);
    const first = session.questions[0];
    await submitAnswer(session.id, first.targets[0].id, first.expected[0], {
      hint: false,
      durationMs: 100,
      questionId: first.id,
      revision: 0,
    });
    const excluded = session.questions[3].targets[0].id;
    await excludeFromPack(excluded, packId);
    const after = (await db.sessions.get(session.id))!;
    expect(after.status).toBe('active');
    expect(after.questions[0].id).toBe(first.id);
    expect(after.questions.slice(1).some((q) => q.targets.some((t) => t.id === excluded))).toBe(
      false,
    );
    expect(after.planned).toBe(7);
    expect(await db.attempts.count()).toBe(1);
    await advance(session.id);
    expect((await db.sessions.get(session.id))!.index).toBe(1);
  });

  it('restores a word with its introduction kept and without changing other progress', async () => {
    await seed();
    await startLearning(packId);
    const id = await introduceNext();
    const before = (await journey()).groups[0].introduced;
    await excludeFromPack(id, packId);
    await restoreToPack(id, packId);
    expect((await journey()).groups[0].introduced).toEqual(before);
    expect((await members()).map((w) => w.id)).toContain(id);
  });

  it('travels in backups as a metadata row, ignores rows made obsolete and is removed with the word', async () => {
    const f = await seed();
    await excludeFromPack(f.words[6].id, packId);
    const backup = await createBackup();
    expect(parseExclusions(backup.metadata)).toEqual([
      expect.objectContaining({ packId, wordId: f.words[6].id }),
    ]);
    await restoreBackup(JSON.parse(JSON.stringify(backup)));
    expect((await readExclusions(db.metadata)).length).toBe(1);
    // An older client may add the pack back; the membership wins.
    const rows = await readExclusions(db.metadata);
    const words = await db.words.toArray();
    const readded = words.map((w) => (w.id === f.words[6].id ? { ...w, packIds: [packId] } : w));
    expect(activeExclusions(rows, readded, new Set([packId]))).toEqual([]);
    expect(activeExclusions(rows, words, new Set([packId]))).toHaveLength(1);
    await deleteWord(f.words[6].id);
    expect(await readExclusions(db.metadata)).toEqual([]);
  });
});
