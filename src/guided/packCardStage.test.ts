import { beforeEach, expect, it } from 'vitest';
import { db } from '../db/database';
import { defaultConfig, type Session } from '../domain/models';
import { advance, finishSession, submitAnswer } from '../practice/engine';
import { excludeFromPack, restoreToPack } from '../vocabulary/exclusions';
import { guidedFixture } from './fixture';
import { continuePack } from './continuePack';
import { orderedMembers } from './policy';
import { packProgression } from './progression';
import { sessionProgress } from './activity';
import {
  rateIntroduction,
  revealIntroduction,
  saveGuidedPreferences,
  syncLearning,
} from './service';

// v0.16.6 (issue #18 §5): an ongoing pack card shows the session's real progress and the pack's
// own status, never an empty stage block. Synthetic data only.
const packId = 'guided-pack';
const fixture = guidedFixture(12, false);
const journey = async () => (await db.packLearning.get(packId))!;

beforeEach(async () => {
  await db.delete();
  await db.open();
  await db.words.bulkPut(fixture.words);
  await db.packs.bulkPut(fixture.packs);
  await db.examples.bulkPut(fixture.examples);
  await db.settings.put(fixture.settings);
});

async function stage() {
  const pack = (await db.packs.get(packId))!;
  const members = orderedMembers(await db.words.toArray(), packId, pack.wordOrder);
  return packProgression(
    packId,
    members,
    await db.packLearning.get(packId),
    await db.sessions.toArray(),
    await db.attempts.toArray(),
    await db.examples.toArray(),
  );
}

async function introduceGroup() {
  const group = (await journey()).groups.at(-1)!;
  for (const id of group.wordIds) {
    await revealIntroduction(packId, group.id, id);
    await rateIntroduction(packId, group.id, id, 'unfamiliar');
  }
  return (await db.sessions.toArray()).find((row) => row.status === 'active' && row.guided)!;
}

async function answerOne(id: string) {
  const s = (await db.sessions.get(id))!;
  const q = s.questions[s.index];
  const target = q.targets.find((word) => !s.resolved.includes(word.id))!;
  if (q.exercise === 'mental')
    await db.sessions.update(s.id, { mentalRevealedIds: [...(s.mentalRevealedIds ?? []), q.id] });
  await submitAnswer(s.id, target.id, q.choices.length ? target.id : q.expected[0], {
    hint: false,
    durationMs: 100,
    assessment: q.exercise === 'mental' ? 'knew' : undefined,
  });
  await advance(s.id);
}

it('an ongoing group practice shows its answered count and the pack readiness (partial groups)', async () => {
  await saveGuidedPreferences(packId, { groupSize: 5, retrieval: 'typed' });
  await continuePack(packId);
  const practice = await introduceGroup();
  let current = await stage();
  expect(current.next).toBe('resume');
  expect(current.action).toBe('Resume practice');
  expect(current.label).toBe('Practice in progress');
  expect(current.session).toEqual({ answered: 0, planned: sessionProgress(practice).planned });
  expect(current.session!.planned).toBeGreaterThan(0);
  // No next-group unlock yet: the pack's own Preparation progress, never an empty block.
  expect(current.nextGroupUnlock).toBeUndefined();
  expect(current.status).toEqual({
    label: 'Preparation progress',
    percent: current.preparation.percent,
    detail: `${12 - current.preparation.ready} of 12 words remaining`,
  });
  // Resumed after reload: the saved session state gives the same count.
  await answerOne(practice.id);
  current = await stage();
  expect(current.session!.answered).toBe(1);
});

it('an ongoing pack practice after a completed group shows Next group progress', async () => {
  await saveGuidedPreferences(packId, { groupSize: 5, retrieval: 'typed' });
  await continuePack(packId);
  await finishSession((await introduceGroup()).id);
  await syncLearning(packId);
  const href = await continuePack(packId);
  const id = new URL(href, 'http://localhost').searchParams.get('session')!;
  expect((await db.sessions.get(id))!.status).toBe('active');
  const current = await stage();
  expect(current.next).toBe('resume');
  expect(current.session?.answered).toBe(0);
  expect(current.nextGroupUnlock?.detail).toMatch(/^Group 2/);
  expect(current.status).toBeUndefined();
});

it('all words introduced: readiness with the ready count, and excluded words leave the counts', async () => {
  await saveGuidedPreferences(packId, { groupSize: 15, retrieval: 'typed' });
  await continuePack(packId);
  const practice = await introduceGroup();
  let current = await stage();
  expect(current.pending).toHaveLength(0);
  expect(current.status?.label).toBe('Preparation progress');
  expect(current.status?.detail).toMatch(/ of 12 words remaining$/);
  await excludeFromPack(fixture.words[11].id, packId);
  current = await stage();
  expect(current.status?.detail).toMatch(/ of 11 words remaining$/);
  expect(current.session?.planned).toBe(
    sessionProgress((await db.sessions.get(practice.id))!).planned,
  );
  await restoreToPack(fixture.words[11].id, packId);
  current = await stage();
  expect(current.status?.detail).toMatch(/ of 12 words remaining$/);
});

it('an ongoing Final exam counts its saved responses', async () => {
  const words = fixture.words;
  const exam = {
    id: 'exam-ongoing',
    config: { ...defaultConfig, mode: 'exam', packIds: [packId], feedbackMode: 'deferred' },
    seed: 1,
    startedAt: new Date().toISOString(),
    status: 'active',
    index: 0,
    resolved: [],
    hintedQuestionIds: [],
    planned: 3,
    officialExam: { packId, contents: [] },
    questions: words.slice(0, 3).map((word, i) => ({
      id: `q${i}`,
      exercise: 'ja-en-type',
      skill: 'meaning',
      prompt: word.japanese,
      expected: word.meanings,
      choices: [],
      targets: [word],
    })),
    exam: { responses: { q0: { kind: 'text', value: 'x' }, q2: { kind: 'skip' } } },
  } as unknown as Session;
  expect(sessionProgress(exam)).toEqual({ answered: 2, planned: 3 });
  await db.sessions.put(exam);
  const current = await stage();
  expect(current.label).toBe('Exam in progress');
  expect(current.action).toBe('Resume exam');
  expect(current.session).toEqual({ answered: 2, planned: 3 });
  expect(current.status?.label).toBe('Preparation progress');
});

it('an unlimited session has no planned total', () => {
  const session = {
    config: { ...defaultConfig, unlimited: true },
    questions: [],
    index: 0,
    resolved: [],
  } as unknown as Session;
  expect(sessionProgress(session)).toEqual({ answered: 0, planned: undefined });
});
