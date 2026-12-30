import { beforeEach, expect, it, vi } from 'vitest';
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
import { createBackup } from '../backup/snapshot';
import { restoreBackup } from '../backup/restore';
import { guidedFixture } from './fixture';
import { continuePack } from './continuePack';
import {
  rateIntroduction,
  revealIntroduction,
  saveGuidedPreferences,
  startLearning,
  syncLearning,
} from './service';
import {
  canIntroduceNext,
  guidedActivity,
  groupPreparation,
  groupPreparationPercent,
  packProgression,
  preparationPercent,
} from './progression';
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
  expect((await journey()).groups.at(-1)).toMatchObject({
    phase: 'complete',
    sessionIds: [guided.id],
  });
  expect(await db.sessions.where('status').equals('active').count()).toBe(0);
}

it('checks only assigned members during introductions and rejects a removed target', async () => {
  await startLearning(packId);
  const group = (await journey()).groups[0];
  const [removed, next] = group.wordIds;
  await db.words.update(removed, { packIds: [] });
  const scan = vi.spyOn(db.words, 'where');
  try {
    await revealIntroduction(packId, group.id, removed);
    expect((await journey()).groups[0].revealedWordId).toBeUndefined();
    await revealIntroduction(packId, group.id, next);
    await rateIntroduction(packId, group.id, next, 'unfamiliar');
    expect((await journey()).groups[0].introduced[next]).toMatchObject({
      familiarity: 'unfamiliar',
    });
    expect(scan).not.toHaveBeenCalledWith('packIds');
  } finally {
    scan.mockRestore();
  }
});

it('uses the same group, live questions and coverage in the exercise and the full report', async () => {
  await startLearning(packId);
  async function check() {
    const saved = await journey();
    const sessions = await db.sessions.toArray();
    const activity = guidedActivity(packId, fixture.words, saved, sessions);
    const report = packProgression(packId, fixture.words, saved, sessions, [], fixture.examples);
    expect(activity).toEqual({
      group: report.group,
      groupNumber: report.groupNumber,
      active: report.active,
      coverage: report.allowed.length,
    });
    return activity!;
  }
  const { group } = await check();
  for (const id of group.wordIds) {
    await revealIntroduction(packId, group.id, id);
    await rateIntroduction(packId, group.id, id, 'unfamiliar');
  }
  const { active } = await check();
  expect(active?.guided?.groupId).toBe(group.id);
  const oldAttempts = vi.spyOn(db.attempts, 'toArray');
  try {
    await syncLearning(packId);
    expect(oldAttempts).not.toHaveBeenCalled();
  } finally {
    oldAttempts.mockRestore();
  }
  const saved = await journey();
  const removed = active!.questions[0].targets[0].id;
  expect(
    guidedActivity(
      packId,
      fixture.words.filter((w) => w.id !== removed),
      saved,
      [active!],
    ),
  ).toBeUndefined();
  await finishSession(active!.id);
  await syncLearning(packId);
  expect(
    guidedActivity(packId, fixture.words, await journey(), await db.sessions.toArray()),
  ).toBeUndefined();
});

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

it('finishes a 76-word introduction normally and keeps the next group behind the actual weighted gate', async () => {
  const full = guidedFixture(76, false);
  const words = full.words.map((word, i) => ({
    ...word,
    japanese: `よみ${i}`,
    reading: `よみ${i}`,
    readings: [],
    meanings: [`test meaning ${i}`],
    acceptedJapanese: [],
  }));
  await db.words.bulkPut(words);
  await db.packs.bulkPut(full.packs);
  await db.examples.clear();
  await saveGuidedPreferences(packId, { retrieval: 'typed' });
  await continuePack(packId);
  const group = (await journey()).groups[0];
  for (const id of group.wordIds) {
    await revealIntroduction(packId, group.id, id);
    await rateIntroduction(packId, group.id, id, 'unfamiliar');
  }
  let guided = (await db.sessions.where('status').equals('active').first())!;
  expect(guided.guided?.phase).toBe('practice');
  expect(guided.questions).toHaveLength(16);
  while (guided.status === 'active') {
    const question = guided.questions[guided.index];
    await submitAnswer(guided.id, question.targets[0].id, 'incorrect', {
      hint: false,
      durationMs: 1,
    });
    await advance(guided.id);
    guided = (await db.sessions.get(guided.id))!;
  }
  await syncLearning(packId);
  expect(await db.sessions.toArray()).toEqual([guided]);
  expect((await journey()).groups[0]).toMatchObject({ phase: 'complete', finishedEarly: false });
  async function credit(
    exercise: Session['config']['exercises'][number],
    from: number,
    to: number,
  ) {
    let row = await startSession({
      ...full.settings.config,
      count: to - from,
      wordIds: group.wordIds.slice(from, to),
      maxRetries: 0,
      exercises: [exercise],
    });
    while (row.status === 'active') {
      await answerCurrent(row);
      await advance(row.id);
      row = (await db.sessions.get(row.id))!;
    }
  }
  const stage = async () =>
    packProgression(
      packId,
      words,
      await journey(),
      await db.sessions.toArray(),
      await db.attempts.toArray(),
      [],
    );
  await credit('ja-en-type', 0, 5);
  await credit('word-building', 0, 1);
  expect((await stage()).groupProgress?.percent).toBeCloseTo((100 * (5 * 14 + 15)) / (10 * 63), 10);
  expect((await stage()).next).toBe('group-practice');
  await startLearning(packId, true);
  expect((await journey()).groups).toHaveLength(1);
  const [first, repeated] = await Promise.all([continuePack(packId), continuePack(packId)]);
  expect(repeated).toBe(first);
  const preparation = await session(first);
  expect(
    preparation.questions.every(
      (q) =>
        q.targets.every(({ id }) => group.wordIds.includes(id)) &&
        q.choices.every(({ id }) => group.wordIds.includes(id)),
    ),
  ).toBe(true);
  await finishSession(preparation.id);
  await credit('ja-en-type', 5, 8);
  await credit('word-building', 1, 4);
  await credit('mental', 0, 4);
  expect((await stage()).groupProgress?.percent).toBeCloseTo(40, 10);
  expect((await stage()).nextGroupUnlock?.percent).toBeGreaterThanOrEqual(40);
  expect((await stage()).nextGroupUnlock?.ready).toBe(true);
  expect((await journey()).groups[0].nextGroupUnlocked).toBe(true);
  await Promise.all([continuePack(packId), continuePack(packId), startLearning(packId, true)]);
  const saved = await journey();
  expect(saved.groups).toHaveLength(2);
  expect(saved.groups[1].wordIds).toEqual(words.slice(10, 20).map(({ id }) => id));
  expect((await stage()).group?.id).toBe(saved.groups[1].id);
});

it('defers saved premature groups without discarding the thirteen encountered words', async () => {
  const full = guidedFixture(76, false);
  await db.words.bulkPut(full.words);
  await db.packs.bulkPut(full.packs);
  await continuePack(packId);
  await finishIntroduction();
  const saved = await journey();
  const ids = (from: number, to: number) => full.words.slice(from, to).map((w) => w.id);
  saved.groups.push(
    {
      id: 'premature-2',
      wordIds: ids(10, 20),
      phase: 'discover',
      sessionIds: [],
      introduced: Object.fromEntries(
        ids(10, 13).map((id) => [id, { source: 'discovered', familiarity: 'partial' }]),
      ),
      finishedEarly: false,
      checkSkipped: false,
    },
    {
      id: 'premature-3',
      wordIds: ids(20, 30),
      phase: 'discover',
      sessionIds: [],
      introduced: {},
      finishedEarly: false,
      checkSkipped: false,
    },
  );
  const firstLaterWord = full.words[10];
  await db.words.put({ ...firstLaterWord, familiarity: 'partial' });
  await db.packLearning.put(saved);
  await restoreBackup(await createBackup());
  const preparation = await session(await continuePack(packId));
  expect(preparation.config.preparationGroupId).toBe(saved.groups[0].id);
  expect(
    preparation.questions.every((q) => q.targets.every((w) => ids(0, 10).includes(w.id))),
  ).toBe(true);
  expect((await journey()).groups).toEqual(saved.groups);
  expect((await db.words.get(firstLaterWord.id))?.familiarity).toBe('partial');
  await finishSession(preparation.id);
  const restored = await journey();
  restored.groups[0].nextGroupUnlocked = true;
  await db.packLearning.put(restored);
  expect(await continuePack(packId)).toBe('/packs/guided-pack/learn');
  expect((await journey()).groups.slice(1)).toMatchObject([
    saved.groups[1],
    { ...saved.groups[2], deferred: true },
  ]);
  const stage = packProgression(packId, full.words, await journey(), [], [], full.examples);
  expect(stage.allowed).toHaveLength(13);
  expect(stage.group?.id).toBe('premature-2');
  await revealIntroduction(packId, 'premature-3', ids(20, 21)[0]);
  expect((await journey()).groups[2].revealedWordId).toBeUndefined();
});

it('uses exact eligibility and shows the real percentage against the 40% gate (21A)', async () => {
  await startLearning(packId);
  const group = (await journey()).groups[0];
  group.phase = 'complete';
  const base = packPreparation(fixture.words, [], fixture.examples);
  const allowed = fixture.words.slice(0, 10);
  const score = (value: number, remaining: 'ja-en-type' | 'matching') => ({
    ...base,
    entries: base.entries.map((entry) => ({ ...entry, percent: value, remaining: [remaining] })),
  });
  // This represents a legacy score for a matching-only remainder with no safe partner.
  const singleton = { ...group, wordIds: [allowed[0].id] };
  expect(canIntroduceNext(singleton, score(17, 'matching'), [allowed[0]], [])).toBe(true);
  expect(canIntroduceNext(group, score(17, 'matching'), allowed, [])).toBe(false);
  expect(canIntroduceNext(group, score(17, 'ja-en-type'), [], [])).toBe(false);
  expect(canIntroduceNext(group, packPreparation([], []), [], [])).toBe(false);
  for (const [actual, shown] of [
    [0, 0],
    [17, 17],
    [30, 30],
    [39.99, 39],
    [40 - 5e-14, 40],
    [40, 40],
    [56, 56],
  ]) {
    const eligible = canIntroduceNext(group, score(actual, 'ja-en-type'), allowed, []);
    expect(eligible).toBe(actual > 39.9999);
    expect(groupPreparationPercent(actual)).toBe(shown);
  }
});

it('names stages plainly and measures a group introduction by the group, not the pack (PA-05, PA-06)', async () => {
  await saveGuidedPreferences(packId, { groupSize: 5 });
  const stageNow = async () =>
    packProgression(
      packId,
      fixture.words,
      await journey(),
      await db.sessions.toArray(),
      await db.attempts.toArray(),
      fixture.examples,
    );
  expect((await stageNow()).label).toBe('Not started');
  await continuePack(packId);
  const group = (await journey()).groups[0];
  for (const id of group.wordIds.slice(0, 4)) {
    await revealIntroduction(packId, group.id, id);
    await rateIntroduction(packId, group.id, id, 'partial');
  }
  const introducing = await stageNow();
  expect(introducing.label).toBe('Introducing group 1');
  // 4 of the group's 5 words, not 4 of the pack's 12.
  expect(introducing.percent).toBe(80);
  expect(introducing.detail).toBe('4 of 5 words introduced');
});
