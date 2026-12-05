import { beforeEach, expect, it } from 'vitest';
import { archiveWords, db } from '../db/database';
import { type Session } from '../domain/models';
import {
  startSession,
  submitAnswer,
  advance,
  finishSession,
  acceptManually,
} from '../practice/engine';
import { undoAnswer } from '../practice/undo';
import { createBackup, restoreBackup } from '../transfer/files';
import { guidedFixture } from './fixture';
import { continuePack } from './continuePack';
import {
  finishGroup,
  rateIntroduction,
  revealIntroduction,
  saveGuidedPreferences,
  startLearning,
  syncLearning,
} from './service';
import { groupPreparation, packProgression, preparationPercent } from './progression';
import { packPreparation } from '../progression/policy';

const packId = 'guided-pack';
const fixture = guidedFixture(12, false);
const journey = async () => (await db.packLearning.get(packId))!;
const session = async (href: string) =>
  (await db.sessions.get(new URL(href, 'http://localhost').searchParams.get('session')!))!;

beforeEach(async () => {
  await db.delete();
  await db.open();
  await db.words.bulkPut(fixture.words);
  await db.packs.bulkPut(fixture.packs);
  await db.examples.bulkPut(fixture.examples);
  await db.settings.put(fixture.settings);
});

async function answerCurrent(s: Session) {
  const q = s.questions[s.index];
  const target = q.targets.find((word) => !s.resolved.includes(word.id))!;
  if (q.exercise === 'mental')
    await db.sessions.update(s.id, {
      mentalRevealedIds: [...(s.mentalRevealedIds ?? []), q.id],
    });
  const answer =
    q.exercise === 'sentence-choice'
      ? (q.choices.find((choice) => q.expected.includes(choice.label))?.id ?? q.expected[0])
      : q.choices.length
        ? target.id
        : q.expected[0];
  return submitAnswer(s.id, target.id, answer, {
    hint: false,
    durationMs: 100,
    assessment: q.exercise === 'mental' ? 'knew' : undefined,
  });
}

async function finishIntroduction() {
  const group = (await journey()).groups.at(-1)!;
  for (const id of group.wordIds) {
    await revealIntroduction(packId, group.id, id);
    await rateIntroduction(packId, group.id, id, 'unfamiliar');
  }
  const guided = (await db.sessions.toArray()).find(
    (row) => row.status === 'active' && row.guided,
  )!;
  await finishSession(guided.id);
  await syncLearning(packId);
  await finishGroup(packId, true);
}

it('alternates introductions and scoped preparation, keeps a saved activity intact and persists access after undo and restore', async () => {
  await saveGuidedPreferences(packId, { groupSize: 5, retrieval: 'typed' });
  expect(await continuePack(packId)).toBe('/packs/guided-pack/learn');
  await finishIntroduction();
  const original = (await journey()).groups[0];
  await startLearning(packId, true);
  expect((await journey()).groups).toHaveLength(1);
  const initial = await session(await continuePack(packId));
  expect(initial.config).toMatchObject({ introducedOnly: true, preparation: true });
  const allowed = new Set(original.wordIds);
  for (const q of initial.questions) {
    expect(q.targets.every((word) => allowed.has(word.id))).toBe(true);
    if (q.exercise !== 'sentence-choice')
      expect(q.choices.every((choice) => allowed.has(choice.id))).toBe(true);
  }
  expect(await continuePack(packId)).toContain(initial.id);
  await finishSession(initial.id);

  // Unrestricted practice contributes shared checked evidence for the introduced group.
  for (const exercise of ['ja-en-type', 'reading', 'word-building'] as const) {
    const practice = await startSession({
      ...fixture.settings.config,
      count: 5,
      unlimited: false,
      wordIds: original.wordIds,
      exercises: [exercise],
    });
    let row = practice;
    while (row.status === 'active') {
      expect(await answerCurrent(row)).toMatchObject({ result: 'correct' });
      await advance(row.id);
      row = (await db.sessions.get(row.id))!;
    }
  }
  expect((await journey()).groups[0].nextGroupUnlocked).toBe(true);
  expect(await undoAnswer('practice')).toBe(true);
  const reopened = (await db.sessions.toArray()).find((row) => row.status === 'active')!;
  await finishSession(reopened.id);
  await restoreBackup(await createBackup());
  await archiveWords([original.wordIds[0]]);
  expect((await journey()).groups[0].nextGroupUnlocked).toBe(true);
  expect(await continuePack(packId)).toBe('/packs/guided-pack/learn');
  expect((await journey()).groups[0].introduced).toEqual(original.introduced);
  expect((await journey()).groups[1].wordIds).toEqual(
    fixture.words.slice(5, 10).map((word) => word.id),
  );
});

it('uses full pack eligibility and floors percentage display at the threshold', async () => {
  await saveGuidedPreferences(packId, { groupSize: 5 });
  await continuePack(packId);
  await finishIntroduction();
  const learning = await journey();
  const preparation = packPreparation(fixture.words, [], fixture.examples);
  const stage = packProgression(packId, fixture.words, learning, [], [], fixture.examples);
  expect(stage.groupProgress).toEqual(groupPreparation(learning.groups[0], preparation));
  expect(stage.next).toBe('group-practice');
  expect(preparationPercent(39.99)).toBe('39%');
  expect(preparationPercent(40)).toBe('40%');
  expect(preparation.entries[0].remaining).toContain('matching');
});

it('opens full-pack preparation after the final short introduction', async () => {
  const saved = await db.words.toArray();
  await db.words.bulkDelete(saved.slice(2).map((word) => word.id));
  await continuePack(packId);
  await finishIntroduction();
  const next = await session(await continuePack(packId));
  expect(next.config.preparation).toBe(true);
  expect((await journey()).groups[0].wordIds).toHaveLength(2);
  expect((await journey()).groups).toHaveLength(1);
});

it('records a group unlock immediately when manual acceptance crosses the threshold', async () => {
  await saveGuidedPreferences(packId, { groupSize: 5, retrieval: 'typed' });
  await continuePack(packId);
  await finishIntroduction();
  const group = (await journey()).groups[0];
  const [wordId, ...otherIntroduced] = group.wordIds;
  await archiveWords(otherIntroduced);
  const config = {
    ...fixture.settings.config,
    adaptive: false,
    count: 1,
    wordIds: [wordId],
  };
  for (const exercise of ['reading', 'word-building'] as const) {
    const s = await startSession({ ...config, exercises: [exercise] });
    expect(await answerCurrent(s)).toMatchObject({ result: 'correct' });
    await advance(s.id);
  }

  const s = await startSession({ ...config, exercises: ['ja-en-type'] });
  await submitAnswer(s.id, wordId, 'unlisted equivalent', { hint: false, durationMs: 1 });
  expect((await journey()).groups[0].nextGroupUnlocked).toBeFalsy();
  await acceptManually(s.id);
  expect((await journey()).groups[0].nextGroupUnlocked).toBe(true);
  await finishSession(s.id);
  expect(await undoAnswer('practice')).toBe(true);
  expect((await journey()).groups[0].nextGroupUnlocked).toBe(true);
  await finishSession(s.id);
  expect(await continuePack(packId)).toBe('/packs/guided-pack/learn');
});
