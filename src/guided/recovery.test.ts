import { beforeEach, expect, it } from 'vitest';
import { db } from '../db/database';
import { guidedFixture } from './fixture';
import { currentGroup, recoverLearning } from './lifecycle';
import { recentPacks, touchPackActivity } from './activity';
import {
  finishGroup,
  rateIntroduction,
  revealIntroduction,
  startLearning,
  syncLearning,
} from './service';
import { advance, submitAnswer } from '../practice/engine';
import { createBackup, restoreBackup } from '../transfer/files';
import { checkedSnapshot } from '../sync/snapshot';
import { undoAnswer } from '../practice/undo';

const packId = 'guided-pack';
const state = async () => (await db.packLearning.get(packId))!;
beforeEach(async () => {
  await db.delete();
  await db.open();
  const f = guidedFixture(25, false);
  await db.words.bulkPut(f.words);
  await db.packs.bulkPut(f.packs);
  await db.settings.put(f.settings);
});
async function introduce(count: number) {
  for (let i = 0; i < count; i++) {
    const g = currentGroup(await state())!;
    const id = g.wordIds.find((id) => !g.introduced[id])!;
    await revealIntroduction(packId, g.id, id);
    await rateIntroduction(packId, g.id, id, 'partial');
  }
}
for (const count of [0, 3])
  it(`continues the same group from introduction ${count + 1} after early finish and portable reload`, async () => {
    await startLearning(packId);
    await introduce(count);
    const before = (await state()).groups[0];
    await finishGroup(packId);
    await restoreBackup(checkedSnapshot(await createBackup()));
    await startLearning(packId, true);
    const after = (await state()).groups[0];
    expect((await state()).groups).toHaveLength(1);
    expect(after.id).toBe(before.id);
    expect(after.wordIds).toEqual(before.wordIds);
    expect(after.introduced).toEqual(before.introduced);
    expect(after.wordIds.find((id) => !after.introduced[id])).toBe(before.wordIds[count]);
    expect(await db.attempts.count()).toBe(0);
  });

for (const phase of ['practice', 'check'] as const)
  it(`keeps exact ${phase} questions, feedback, submitted work and undo protection across early exit`, async () => {
    await startLearning(packId);
    await introduce(10);
    let learning = await state();
    let s = (await db.sessions.get(learning.groups[0].sessionIds[0]))!;
    if (phase === 'check') {
      // Synthetic completed practice isolates check continuation behavior.
      await db.sessions.update(s.id, { status: 'completed' });
      await syncLearning(packId);
      learning = await state();
      s = (await db.sessions.get(learning.groups[0].sessionIds.at(-1)!))!;
    }
    const q = s.questions[0];
    if (q.exercise === 'mental') await db.sessions.update(s.id, { mentalRevealedIds: [q.id] });
    await submitAnswer(s.id, q.targets[0].id, 'wrong', {
      hint: false,
      durationMs: 100,
      assessment: q.exercise === 'mental' ? 'partial' : undefined,
    });
    const before = (await db.sessions.get(s.id))!;
    const attempts = await db.attempts.toArray();
    await finishGroup(packId);
    expect((await state()).groups[0].phase).toBe(phase);
    expect((await db.sessions.get(s.id))?.status).toBe('abandoned');
    await restoreBackup(checkedSnapshot(await createBackup()));
    await startLearning(packId, true);
    const resumed = (await db.sessions.get(s.id))!;
    expect(resumed.questions).toEqual(before.questions);
    expect(resumed.feedback).toEqual(before.feedback);
    expect(resumed.index).toBe(before.index);
    expect(resumed.resolved).toEqual(before.resolved);
    expect(resumed.status).toBe('active');
    expect(await db.attempts.toArray()).toEqual(attempts);
    expect(await db.undoCheckpoints.get(`guided:${packId}`)).toBeUndefined();
    await advance(s.id);
    expect(await db.attempts.toArray()).toEqual(attempts);
  });

it('projects legacy unfinished discovery read-only and recovers it ahead of a later group without rewriting membership', async () => {
  await startLearning(packId);
  await introduce(3);
  const learning = await state();
  const original = structuredClone(learning.groups[0]);
  Object.assign(learning.groups[0], { phase: 'complete', finishedEarly: true, checkSkipped: true });
  learning.groups.push({
    ...structuredClone(learning.groups[0]),
    id: 'later-group',
    wordIds: guidedFixture(25, false)
      .words.slice(10, 20)
      .map((w) => w.id),
    introduced: {},
    phase: 'discover',
    finishedEarly: false,
  });
  await db.packLearning.put(learning);
  const projected = recoverLearning(learning, await db.words.toArray(), []);
  expect(currentGroup(projected)?.id).toBe(original.id);
  expect(await state()).toEqual(learning);
  await startLearning(packId, true);
  expect(currentGroup(await state())?.id).toBe(original.id);
  expect((await state()).groups[0].introduced).toEqual(original.introduced);
  expect((await state()).groups[1]).toEqual({ ...learning.groups[1], deferred: true });
  await restoreBackup(checkedSnapshot(await createBackup()));
  expect(currentGroup(await state())?.wordIds).toEqual(original.wordIds);
});

it('orders recent activity across validated synchronization, excludes edits and keeps undo after activity timestamps change', async () => {
  await startLearning(packId);
  await introduce(1);
  await touchPackActivity([packId]);
  await undoAnswer(`guided:${packId}`);
  expect(Object.keys((await state()).groups[0].introduced)).toHaveLength(0);
  await db.packs.update(packId, { lastLearningAt: '2026-01-01T00:00:00.000Z' });
  await db.packs.update('shared-pack', { lastLearningAt: '2026-02-01T00:00:00.000Z' });
  await db.packs.update(packId, { name: 'A renamed pack' });
  const snapshot = checkedSnapshot(await createBackup());
  await restoreBackup(snapshot);
  expect(recentPacks(await db.packs.toArray(), [], []).map((p) => p.id)).toEqual([
    'shared-pack',
    packId,
  ]);
  await touchPackActivity([packId]);
  expect(recentPacks(await db.packs.toArray(), [], [])[0].id).toBe(packId);
});

it('preserves a later active group while recovering history and excludes its words from earlier practice', async () => {
  await startLearning(packId);
  await introduce(3);
  const learning = await state();
  const earlier = structuredClone(learning.groups[0]);
  const laterIds = guidedFixture(25, false)
    .words.slice(10, 20)
    .map((w) => w.id);
  // Seed the already saved later session before reinstating the legacy contradiction.
  Object.assign(learning.groups[0], {
    phase: 'complete',
    nextGroupUnlocked: true,
    introduced: Object.fromEntries(earlier.wordIds.map((id) => [id, { source: 'shared' }])),
  });
  learning.groups.push({
    ...structuredClone(earlier),
    id: 'later',
    wordIds: laterIds,
    introduced: Object.fromEntries(laterIds.map((id) => [id, { source: 'shared' as const }])),
    phase: 'practice',
    sessionIds: [],
  });
  await db.packLearning.put(learning);
  await syncLearning(packId);
  const later = (await db.sessions.where('status').equals('active').first())!;
  const contradictory = await state();
  Object.assign(contradictory.groups[0], {
    phase: 'complete',
    finishedEarly: true,
    introduced: earlier.introduced,
  });
  await db.packLearning.put(contradictory);
  await startLearning(packId);
  expect((await state()).groups[1].resumeSessionId).toBe(later.id);
  expect((await db.sessions.get(later.id))?.questions).toEqual(later.questions);
  await restoreBackup(checkedSnapshot(await createBackup()));
  await introduce(7);
  const earlierSession = (await db.sessions.where('status').equals('active').first())!;
  expect(
    earlierSession.questions.every(
      (q) =>
        q.targets.every((w) => !laterIds.includes(w.id)) &&
        q.choices.every((c) => !laterIds.includes(c.id)),
    ),
  ).toBe(true);
  await db.sessions.update(earlierSession.id, { status: 'completed' });
  await syncLearning(packId);
  await finishGroup(packId, true);
  await startLearning(packId, true);
  expect((await db.sessions.get(later.id))?.status).toBe('active');
  expect((await db.sessions.get(later.id))?.questions).toEqual(later.questions);
});

it('clears a legacy revealed card when later shared introductions already cover it', async () => {
  await startLearning(packId);
  const learning = await state();
  const g = learning.groups[0];
  const id = g.wordIds[0];
  Object.assign(g, { phase: 'complete', finishedEarly: true, revealedWordId: id });
  learning.groups.push({
    ...structuredClone(g),
    id: 'later-shared',
    wordIds: [id],
    introduced: { [id]: { source: 'discovered', familiarity: 'partial' } },
    revealedWordId: undefined,
    finishedEarly: false,
    phase: 'complete',
  });
  await db.packLearning.put(learning);
  await startLearning(packId);
  expect((await state()).groups[0].introduced[id]).toEqual({ source: 'shared' });
  expect((await state()).groups[0].revealedWordId).toBeUndefined();
  await restoreBackup(checkedSnapshot(await createBackup()));
  expect(currentGroup(await state())?.id).toBe(g.id);
});
