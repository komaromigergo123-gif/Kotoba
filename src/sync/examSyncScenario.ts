/**
 * Test-only scenario (D14 review): an interrupted sectioned final exam moves between two devices
 * through synchronization. Shared by the local engine test and the opt-in hosted test, so both
 * check the same journey: editable responses travel in format 16, each device edits on top of the
 * other's answers, one submission scores the exam exactly once, and an offline edit made after
 * that submission is preserved as an ordinary conflict instead of reopening or rescoring it.
 */
import { expect, vi } from 'vitest';
import { db } from '../db/database';
import { defaultConfig, type Example, type Word } from '../domain/models';
import { starterWords } from '../domain/starter';
import { packLearningSchema } from '../guided/models';
import { finalExamConfig, packContents } from '../progression/policy';
import { previewOfficialExam, startSession } from '../practice/engine';
import {
  enterExamSection,
  ExamChangedError,
  saveExamResponse,
  setExamPaused,
  submitExam,
} from '../practice/examSession';
import { registry, seeded } from '../practice/exercises';
import type { Backup } from '../backup/snapshot';
import { SyncEngine, readSyncState, type Transport } from './engine';

const packId = 'synced-exam-pack';
const words = Array.from({ length: 8 }, (_, index): Word => ({
  ...starterWords()[0],
  id: `synced-exam-word-${index}`,
  japanese: String.fromCodePoint(0x4e10 + index),
  reading: `よみ${index}`,
  meanings: [`synced meaning ${index}`],
  packIds: [packId],
  familiarity: 'familiar',
}));
const examples: Example[] = [];

async function seedExamPack() {
  await db.words.bulkPut(words);
  await db.packs.put({ id: packId, name: 'Synced exam pack', description: '', starter: false });
  await db.packLearning.put(
    packLearningSchema.parse({
      version: 1,
      packId,
      preferences: {},
      groups: [
        {
          id: 'group-0',
          wordIds: words.map((word) => word.id),
          introduced: Object.fromEntries(words.map((word) => [word.id, { source: 'discovered' }])),
          phase: 'complete',
          sessionIds: [],
          nextGroupUnlocked: true,
        },
      ],
    }),
  );
  // Access earned by an earlier exam over the same vocabulary unlocks a retake.
  const contents = packContents(words, examples);
  await db.sessions.put({
    id: 'synced-earlier-exam',
    seed: 1,
    status: 'completed',
    index: 0,
    resolved: [],
    config: finalExamConfig(defaultConfig, packId, words),
    officialExam: { packId, contents },
    startedAt: words[0].createdAt,
    endedAt: words[0].createdAt,
    hintedQuestionIds: [],
    // Portable sessions need a question at their index.
    questions: [
      registry['ja-en-type'].generate(words[0], words, seeded(1), defaultConfig, words.length),
    ],
    planned: 1,
  });
}

/** All local tables, including the device's synchronization state: one device's storage. */
async function saveDevice() {
  const rows: Record<string, unknown[]> = {};
  for (const table of db.tables) rows[table.name] = await table.toArray();
  return rows;
}
async function loadDevice(rows: Record<string, unknown[]>) {
  await db.transaction('rw', db.tables, async () => {
    for (const table of db.tables) {
      await table.clear();
      await table.bulkPut(rows[table.name] as never[]);
    }
  });
}
const answer = (text: string) => ({ kind: 'answer' as const, answer: text, durationMs: 5 });

export async function sectionedExamAcrossDevices(t: {
  transport: () => Transport;
  owner: string;
  /** Start a new, empty device. */
  fresh: () => Promise<void>;
  /** The library stored on the server. */
  stored: () => Promise<{ revision: number; snapshot: Backup } | undefined>;
}) {
  const engine = () => new SyncEngine(t.transport(), t.owner);
  // Device A begins the exam, drafts one answer and uploads the library (format 16).
  await t.fresh();
  await seedExamPack();
  const contents = packContents(words, examples);
  const plan = await previewOfficialExam(defaultConfig, packId, words, contents);
  const exam = await startSession(
    finalExamConfig(defaultConfig, packId, words),
    false,
    { packId, contents },
    plan,
  );
  const [q1, q2, q3] = exam.questions;
  await enterExamSection(exam.id, 0);
  await saveExamResponse(exam.id, { questionId: q1.id, expected: null, response: answer('A') }, 1);
  await engine().connect(true);
  const first = (await t.stored())!;
  expect(first.snapshot.version).toBe(16);
  expect(
    first.snapshot.sessions.find((s) => s.id === exam.id)?.exam?.responses[q1.id],
  ).toMatchObject({ answer: 'A' });
  expect(first.snapshot.sessions.find((s) => s.id === exam.id)?.exam?.timing).toEqual(
    exam.exam?.timing,
  );
  const current = (await db.sessions.get(exam.id))!;
  expect(await setExamPaused(exam.id, current.revision!, true)).toBe(true);
  await engine().sync(true);
  const deviceA = await saveDevice();

  // Device B downloads the interrupted exam, edits A's answer on top of it and adds another.
  await t.fresh();
  await engine().connect();
  const onB = (await db.sessions.get(exam.id))!;
  expect(onB.status).toBe('active');
  expect(onB.index).toBe(1);
  expect(onB.exam?.timing?.state).toBe('paused');
  expect(await setExamPaused(exam.id, onB.revision!, false)).toBe(true);
  const resumed = (await db.sessions.get(exam.id))!.exam!.timing;
  expect(resumed?.state).toBe('running');
  expect(onB.exam?.entered).toEqual([0]);
  await saveExamResponse(exam.id, {
    questionId: q1.id,
    expected: onB.exam!.responses[q1.id],
    response: answer(q1.expected[0]),
  });
  await saveExamResponse(exam.id, { questionId: q2.id, expected: null, response: answer('B') }, 2);
  await engine().sync(true);
  const deviceB = await saveDevice();

  // Device A receives B's answers; its outdated editor could no longer overwrite them.
  await loadDevice(deviceA);
  await engine().sync(true);
  const onA = (await db.sessions.get(exam.id))!;
  expect(onA.exam?.timing).toEqual(resumed);
  expect(onA.exam!.responses[q1.id]).toMatchObject({ answer: q1.expected[0] });
  expect(onA.exam!.responses[q2.id]).toMatchObject({ answer: 'B' });
  await expect(
    saveExamResponse(exam.id, { questionId: q1.id, expected: null, response: answer('stale A') }),
  ).rejects.toThrow('changed in another tab or on another device');
  // A submits exactly the state it reviewed, and uploads the scored exam.
  expect(await submitExam(exam.id, undefined, onA.revision)).toBe(true);
  await engine().sync(true);
  const submitted = (await t.stored())!;
  expect(submitted.snapshot.sessions.find((s) => s.id === exam.id)?.exam?.timing?.state).toBe(
    'finished',
  );
  const scored = submitted.snapshot.attempts.filter((a) => a.sessionId === exam.id);
  expect(submitted.snapshot.sessions.find((s) => s.id === exam.id)?.status).toBe('completed');
  expect(scored.map((a) => [a.questionId, a.result]).sort()).toEqual(
    [
      [q1.id, 'correct'],
      [q2.id, 'incorrect'],
    ].sort(),
  );

  // Device B, offline since its upload, keeps answering: an ordinary conflict preserves both
  // libraries, and the server keeps the single submission unchanged.
  await loadDevice(deviceB);
  await saveExamResponse(exam.id, { questionId: q3.id, expected: null, response: answer('late') });
  await expect(engine().sync(true)).rejects.toThrow('Conflicting offline changes');
  const state = (await readSyncState())!;
  expect(state.conflict?.revision).toBe(submitted.revision);
  expect((await t.stored())!.revision).toBe(submitted.revision);
  // Choosing the server library keeps the submitted exam, scored once.
  await engine().resolve('remote', submitted.revision);
  expect((await db.sessions.get(exam.id))?.status).toBe('completed');
  expect(await db.attempts.where('sessionId').equals(exam.id).count()).toBe(2);
  expect(await submitExam(exam.id)).toBe(false);
  return { examId: exam.id };
}

/**
 * v0.14.7 (D20): a timed exam that runs out on one device. Continues on the account left by
 * `sectionedExamAcrossDevices`. Device A begins a retake and uploads it; device B downloads it
 * and, after the deadline, submits it automatically. The answers saved before the deadline are
 * scored once, the timing travels as expired, and device A's late edit is refused and changes
 * nothing on the server.
 */
export async function expiredExamAcrossDevices(t: {
  transport: () => Transport;
  owner: string;
  fresh: () => Promise<void>;
  stored: () => Promise<{ revision: number; snapshot: Backup } | undefined>;
}) {
  const engine = () => new SyncEngine(t.transport(), t.owner);
  await t.fresh();
  await engine().connect();
  const contents = packContents(words, examples);
  const plan = await previewOfficialExam(defaultConfig, packId, words, contents);
  const exam = await startSession(
    finalExamConfig(defaultConfig, packId, words),
    false,
    { packId, contents },
    plan,
  );
  const timing = exam.exam!.timing!;
  if (timing.state !== 'running') throw new Error('A new exam starts running.');
  const [q1, q2, q3] = exam.questions;
  await enterExamSection(exam.id, 0);
  await saveExamResponse(exam.id, { questionId: q1.id, expected: null, response: answer('A') });
  await saveExamResponse(exam.id, {
    questionId: q2.id,
    expected: null,
    response: answer(q2.expected[0]),
  });
  await engine().sync(true);
  const deviceA = await saveDevice();

  // Device B downloads the running exam; its clock passes the deadline before anyone submits.
  await t.fresh();
  await engine().connect();
  expect((await db.sessions.get(exam.id))?.exam?.timing).toEqual(timing);
  const late = vi.spyOn(Date, 'now').mockReturnValue(timing.deadline + 1000);
  try {
    await expect(
      saveExamResponse(exam.id, { questionId: q3.id, expected: null, response: answer('late') }),
    ).rejects.toThrow(ExamChangedError);
    expect(await submitExam(exam.id, undefined, undefined, timing.deadline)).toBe(true);
    expect(await submitExam(exam.id, undefined, undefined, timing.deadline)).toBe(false);
  } finally {
    late.mockRestore();
  }
  await engine().sync(true);
  const expired = (await t.stored())!;
  const synced = expired.snapshot.sessions.find((s) => s.id === exam.id)!;
  expect(synced.status).toBe('completed');
  expect(synced.exam?.timing).toEqual({
    policy: timing.policy,
    limitMs: timing.limitMs,
    state: 'finished',
    elapsedMs: timing.limitMs,
    expired: true,
  });
  const scored = () =>
    expired.snapshot.attempts
      .filter((a) => a.sessionId === exam.id)
      .map((a) => [a.questionId, a.result])
      .sort();
  expect(scored()).toEqual(
    [
      [q1.id, 'incorrect'],
      [q2.id, 'correct'],
    ].sort(),
  );

  // Device A, with the exam still running locally, cannot add an answer after the deadline.
  await loadDevice(deviceA);
  const stale = vi.spyOn(Date, 'now').mockReturnValue(timing.deadline + 2000);
  try {
    await expect(
      saveExamResponse(exam.id, { questionId: q3.id, expected: null, response: answer('late') }),
    ).rejects.toThrow(ExamChangedError);
  } finally {
    stale.mockRestore();
  }
  await engine().sync(true);
  expect((await t.stored())!.revision).toBe(expired.revision);
  expect((await db.sessions.get(exam.id))?.exam?.timing).toEqual(synced.exam?.timing);
  expect(await db.attempts.where('sessionId').equals(exam.id).count()).toBe(2);
  expect(await submitExam(exam.id)).toBe(false);
}
