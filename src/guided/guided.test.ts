import { packLearningSchema } from './models';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import Dexie, { type Table } from 'dexie';
import { archiveWords, db, deletePack, deleteWord, initialize, KotobaDB } from '../db/database';
import { plannedCount, type Session, type Word } from '../domain/models';
import { advance, startSession, submitAnswer } from '../practice/engine';
import { commitImport, previewRows } from '../transfer/files';
import { createBackup, validateBackup } from '../backup/snapshot';
import { restoreBackup } from '../backup/restore';
import { allRows, observeRows, type Row } from '../db/tableObserver';
import { canUndo, undoAnswer, warmUndoGuard } from '../practice/undo';
import { guidedFixture } from './fixture';
import { guidedPreferencesSchema, type PackLearning } from './models';
import { packProgression } from './progression';
import {
  completedIds,
  guidedConfig,
  orderedMembers,
  plannedGroups,
  planGuidedQuestions,
} from './policy';
import {
  finishGroup,
  rateIntroduction,
  revealIntroduction,
  saveGuidedPreferences,
  startLearning,
  syncLearning,
} from './service';

const packId = 'guided-pack';
const options = { hint: false, durationMs: 100 };
async function seed(size = 50, evidence = true) {
  const f = guidedFixture(size, evidence);
  await db.words.bulkPut(f.words);
  await db.packs.bulkPut(f.packs);
  await db.sessions.bulkPut(f.sessions);
  await db.attempts.bulkPut(f.attempts);
  await db.examples.bulkPut(f.examples);
  await db.settings.put(f.settings);
  return f;
}
const state = async () => (await db.packLearning.get(packId))!;
async function recordAlreadyUnlockedGroup() {
  const journey = await state();
  journey.groups.at(-1)!.nextGroupUnlocked = true;
  await db.packLearning.put(journey);
}
const active = async () =>
  (await db.sessions.toArray()).find((s) => s.status === 'active' && s.guided?.packId === packId);

async function currentStage(words: Word[], saved?: PackLearning) {
  const [sessions, attempts, examples] = await Promise.all([
    db.sessions.toArray(),
    db.attempts.toArray(),
    db.examples.toArray(),
  ]);
  return packProgression(packId, words, saved, sessions, attempts, examples);
}

// Model a saved review from a release that could launch this guided phase.
async function saveLegacyReview(wordId: string): Promise<Session> {
  const learning = await state();
  const group = learning.groups.at(-1)!;
  const source = (await db.sessions.bulkGet(group.sessionIds)).find(
    (session) => session?.guided?.phase === 'practice',
  )!;
  const question = source.questions.find((q) => q.targets.some((word) => word.id === wordId))!;
  const review: Session = {
    id: 'legacy-review-' + group.id,
    config: { ...source.config, count: plannedCount([question]), maxRetries: 0 },
    seed: source.seed,
    startedAt: source.startedAt,
    status: 'active',
    questions: [question],
    index: 0,
    resolved: [],
    hintedQuestionIds: [],
    planned: plannedCount([question]),
    guided: { packId, groupId: group.id, phase: 'difficult' },
  };
  await db.sessions.add(review);
  group.sessionIds.push(review.id);
  await db.packLearning.put(learning);
  return review;
}

it('gives unfamiliar words recognition practice and familiar words recall in the same introduction', () => {
  const { words, examples } = guidedFixture(10, false);
  const current = words.map((word, i) => ({
    ...word,
    familiarity: i < 5 ? ('unfamiliar' as const) : ('familiar' as const),
  }));
  const preferences = guidedPreferencesSchema.parse({ retrieval: 'typed' });
  const config = guidedConfig(
    preferences,
    packId,
    words.map(({ id }) => id),
  );
  const counts = { unfamiliar: 0, familiar: 0 };
  for (let seed = 0; seed < 24; seed++) {
    const first = planGuidedQuestions(current, [], [], examples, preferences, config, seed).slice(
      0,
      10,
    );
    expect(new Set(first.map((question) => question.targets[0].id)).size).toBe(10);
    for (const question of first)
      if (question.choices.length) counts[question.targets[0].familiarity as keyof typeof counts]++;
  }
  expect(counts.unfamiliar).toBeGreaterThan(60);
  expect(counts.familiar).toBeLessThan(35);
});

async function discover() {
  while ((await state()).groups.at(-1)?.phase === 'discover') {
    const g = (await state()).groups.at(-1)!;
    const id = g.wordIds.find((id) => !g.introduced[id])!;
    await revealIntroduction(packId, g.id, id);
    await rateIntroduction(packId, g.id, id, 'unfamiliar');
  }
}
async function answerSession(s: Session, fail = false) {
  for (let i = 0; i < 100; i++) {
    const current = (await db.sessions.get(s.id))!;
    if (current.status !== 'active') return;
    const q = current.questions[current.index];
    const assessment =
      q.exercise === 'mental' ? (fail ? ('partial' as const) : ('knew' as const)) : undefined;
    if (assessment)
      await db.sessions.update(s.id, {
        mentalRevealedIds: [...(current.mentalRevealedIds ?? []), q.id],
      });
    await submitAnswer(
      s.id,
      q.targets[0].id,
      fail ? 'wrong synthetic answer' : q.choices.length ? q.targets[0].id : q.expected[0],
      { ...options, assessment, questionId: q.id, revision: current.revision ?? 0 },
    );
    await advance(s.id);
  }
  throw new Error('Session did not finish');
}
beforeEach(async () => {
  await db.delete();
  await db.open();
});

describe('guided pack acquisition', () => {
  it('ends optional review when moving on and accepts legacy orphaned reviews without changing evidence', async () => {
    const f = await seed(15, false);
    await startLearning(packId);
    await discover();
    await answerSession((await active())!);
    await syncLearning(packId);
    const review = await saveLegacyReview(f.words[0].id);
    expect(review.guided?.phase).toBe('difficult');
    await recordAlreadyUnlockedGroup();
    await startLearning(packId, true);
    expect((await db.sessions.get(review.id))?.status).toBe('abandoned');
    await discover();
    await answerSession((await active())!);
    await syncLearning(packId);
    const currentReview = await saveLegacyReview(f.words[10].id);
    // Recreate the older-release state found in the read-only exported backup.
    await db.sessions.put(review);
    const original = await createBackup();
    const repaired = validateBackup(original);
    expect(original.sessions.find((s) => s.id === review.id)?.status).toBe('active');
    expect(repaired.sessions.find((s) => s.id === review.id)?.status).toBe('abandoned');
    expect(repaired.sessions.find((s) => s.id === currentReview.id)?.status).toBe('active');
    expect(repaired.attempts).toEqual(original.attempts);
    expect(repaired.sessions.map((s) => s.questions)).toEqual(
      original.sessions.map((s) => s.questions),
    );
    // Conflicting sessions within the current group remain invalid.
    const invalid = structuredClone(original);
    invalid.sessions.push({ ...currentReview, id: 'duplicate-current-review' });
    invalid.packLearning[0].groups.at(-1)!.sessionIds.push('duplicate-current-review');
    expect(() => validateBackup(invalid)).toThrow('conflicting guided sessions');
    const name = `v051-review-repair-${crypto.randomUUID()}`;
    const legacy = new Dexie(name);
    legacy
      .version(5)
      .stores(
        Object.fromEntries(
          db.tables.map((t) => [
            t.name,
            [t.schema.primKey.src, ...t.schema.indexes.map((i) => i.src)].join(','),
          ]),
        ),
      );
    await legacy.open();
    await legacy.table('sessions').bulkPut(original.sessions);
    await legacy.table('packLearning').bulkPut(original.packLearning);
    await legacy.table('attempts').bulkPut(original.attempts);
    legacy.close();
    const migrated = new KotobaDB(name);
    try {
      await migrated.open();
      expect((await migrated.sessions.get(review.id))?.status).toBe('abandoned');
      expect((await migrated.sessions.get(currentReview.id))?.status).toBe('active');
      expect(await migrated.attempts.toArray()).toEqual(original.attempts);
      expect((await migrated.sessions.get(review.id))?.questions).toEqual(review.questions);
    } finally {
      await migrated.delete();
    }
  });
  it('uses source order, shared evidence and durable hidden/revealed discovery without creating attempts', async () => {
    const f = await seed();
    expect((await currentStage(f.words)).action).toBe('Start learning');
    await Promise.all([startLearning(packId), startLearning(packId)]);
    let l = await state(),
      g = l.groups[0];
    expect(l.groups).toHaveLength(1);
    expect(g.wordIds).toEqual(f.words.slice(0, 10).map((w) => w.id));
    expect(Object.keys(g.introduced)).toEqual([f.words[1].id, f.words[2].id]);
    expect(g.revealedWordId).toBeUndefined();
    const id = f.words[0].id;
    await rateIntroduction(packId, g.id, id, 'familiar');
    expect((await state()).groups[0].introduced[id]).toBeUndefined();
    await revealIntroduction(packId, g.id, id);
    const backup = await createBackup();
    await restoreBackup(backup);
    expect((await state()).groups[0].revealedWordId).toBe(id);
    await Promise.all([
      rateIntroduction(packId, g.id, id, 'partial'),
      rateIntroduction(packId, g.id, id, 'familiar'),
    ]);
    l = await state();
    g = l.groups[0];
    expect(g.introduced[id].familiarity).toBe('partial');
    expect(g.revealedWordId).toBeUndefined();
    expect(await db.attempts.count()).toBe(2);
    expect((await db.words.get(id))?.familiarity).toBe('partial');
    expect((await currentStage(f.words, l)).action).toBe('Resume introduction');
  });

  it.each([false, true])(
    'protects future words, Quick Practice and the ordinary session with previous groups enabled=%s',
    async (previous) => {
      const f = await seed();
      const ordinary = await startSession({
        ...f.settings.config,
        exercises: ['ja-en-type'],
        wordIds: [f.words[20].id],
        count: 1,
      });
      await startLearning(packId);
      await discover();
      const s = (await active())!;
      expect(s.guided?.phase).toBe('practice');
      const ids = new Set((await state()).groups[0].wordIds);
      expect(s.questions.length).toBeGreaterThanOrEqual(10);
      expect(s.questions.length).toBeLessThanOrEqual(20);
      expect(new Set(s.questions.flatMap((q) => q.targets.map((w) => w.id)))).toEqual(ids);
      for (const q of s.questions) {
        expect(q.exercise).not.toBe('introduction');
        expect(q.exercise).not.toBe('matching');
        expect(q.targets.every((w) => ids.has(w.id))).toBe(true);
        expect(q.choices.every((c) => ids.has(c.id))).toBe(true);
      }
      await answerSession(s);
      await syncLearning(packId);
      expect(await active()).toBeUndefined();
      expect(await db.settings.get('user')).toEqual(f.settings);
      expect((await db.sessions.get(ordinary.id))?.status).toBe('active');
      expect(
        validateBackup(await createBackup()).sessions.filter((s) => s.status === 'active'),
      ).toEqual([ordinary]);
      expect((await state()).groups[0].phase).toBe('complete');
      await recordAlreadyUnlockedGroup();
      expect((await currentStage(f.words, await state())).next).toBe('introduce');
      if (previous) await saveGuidedPreferences(packId, { includePrevious: true });
      await Promise.all([startLearning(packId, true), startLearning(packId, true)]);
      expect((await state()).groups).toHaveLength(2);
      await discover();
      const second = (await active())!;
      const earlier = second.questions.filter((q) => ids.has(q.targets[0].id));
      if (previous) expect(earlier.length).toBeGreaterThan(0);
      else expect(earlier).toEqual([]);
      expect(earlier.length / second.questions.length).toBeLessThanOrEqual(0.26);
      expect(
        second.questions.every((q) => q.targets.every((w) => Number(w.id.slice(-4)) < 20)),
      ).toBe(true);
    },
  );

  for (const size of [1, 5, 13, 220])
    it(`completes a ${size}-word collection with stable groups and previously unlocked continuation`, async () => {
      const f = await seed(size, false);
      await saveGuidedPreferences(
        packId,
        guidedPreferencesSchema.parse({ retrieval: 'mental', objective: 'production' }),
      );
      await startLearning(packId);
      for (let n = 0; n < Math.ceil(size / 10); n++) {
        await discover();
        const practice = (await active())!;
        // The Mental recall preference uses only the current meaning-and-reading form (AUD-06).
        expect(practice.questions.every((q) => q.exercise === 'mental' && !q.recallDirection)).toBe(
          true,
        );
        await answerSession(practice);
        await syncLearning(packId);
        expect(await active()).toBeUndefined();
        if (n < Math.ceil(size / 10) - 1) {
          await recordAlreadyUnlockedGroup();
          await startLearning(packId, true);
        }
      }
      const l = await state();
      expect(l.groups.map((g) => g.wordIds.length)).toEqual(
        Array.from({ length: Math.ceil(size / 10) }, (_, i) => Math.min(10, size - i * 10)),
      );
      expect(completedIds(l, await db.attempts.toArray()).size).toBe(size);
      expect((await currentStage(f.words, l)).pending).toHaveLength(0);
      expect(l.completedCollection).toBe(true);
      const added = { ...guidedFixture(1, false).words[0], id: 'added-later' };
      await db.words.add(added);
      await recordAlreadyUnlockedGroup();
      expect((await currentStage([...f.words, added], await state())).action).toBe(
        'Learn new words',
      );
      await startLearning(packId, true);
      expect((await state()).groups.at(-1)?.wordIds).toEqual([added.id]);
    }, 30000);

  it('honors future group sizes, explicit import row ordering and deterministic legacy fallback', async () => {
    await seed(13, false);
    await startLearning(packId);
    const ids = (await state()).groups[0].wordIds;
    await saveGuidedPreferences(packId, guidedPreferencesSchema.parse({ groupSize: 5 }));
    await Promise.all([
      saveGuidedPreferences(packId, { objective: 'production' }),
      saveGuidedPreferences(packId, { retrieval: 'mental' }),
    ]);
    expect((await state()).preferences).toMatchObject({
      groupSize: 5,
      objective: 'production',
      retrieval: 'mental',
    });
    expect((await state()).groups[0].wordIds).toEqual(ids);
    await discover();
    await answerSession((await active())!);
    await syncLearning(packId);
    await recordAlreadyUnlockedGroup();
    await startLearning(packId, true);
    expect((await state()).groups[1].wordIds).toHaveLength(3);
    await commitImport(
      await previewRows([
        {
          id: 'z-first',
          japanese: '空',
          reading: 'そら',
          meanings: '["sky"]',
          packs: '["Ordered"]',
        },
        {
          id: 'a-second',
          japanese: '花',
          reading: 'はな',
          meanings: '["flower"]',
          packs: '["Ordered"]',
        },
      ]),
    );
    const p = (await db.packs.toArray()).find((p) => p.name === 'Ordered')!;
    expect(p.wordOrder).toEqual(['z-first', 'a-second']);
    expect(orderedMembers(await db.words.toArray(), p.id, p.wordOrder).map((w) => w.id)).toEqual(
      p.wordOrder,
    );
    const sameDate = (await db.words.toArray()).map((w) => ({
      ...w,
      createdAt: '2026-01-01T00:00:00.000Z',
    }));
    expect(orderedMembers(sameDate, p.id).map((w) => w.id)).toEqual(['a-second', 'z-first']);
  });

  it('preserves feedback and check progress through backups, reconciles membership and retains deleted history', async () => {
    const f = await seed(13, false);
    await startLearning(packId);
    await discover();
    let s = (await active())!;
    // Force a checked response so feedback is persisted before advancement.
    const index = s.questions.findIndex((q) => q.exercise !== 'mental');
    await db.sessions.update(s.id, { index });
    s = (await active())!;
    const q = s.questions[s.index];
    await submitAnswer(s.id, q.targets[0].id, 'wrong', {
      ...options,
      questionId: q.id,
      revision: 0,
    });
    const saved = await db.sessions.get(s.id);
    await restoreBackup(await createBackup());
    expect(await db.sessions.get(s.id)).toEqual(saved);
    // Archiving updates the unanswered questions at once (v0.17.0); what follows changes nothing.
    await archiveWords([f.words[4].id]);
    const immutable = (await db.sessions.get(s.id))!.questions;
    expect(immutable.slice(0, index + 1)).toEqual(saved!.questions.slice(0, index + 1));
    await db.words.update(f.words[5].id, { packIds: [] });
    await syncLearning(packId);
    expect((await db.sessions.get(s.id))?.status).toBe('abandoned');
    expect((await db.sessions.get(s.id))?.questions).toEqual(immutable);
    expect(
      (await active())?.questions.every((q) =>
        q.targets.every((w) => ![f.words[4].id, f.words[5].id].includes(w.id)),
      ),
    ).toBe(true);
    await deleteWord(q.targets[0].id);
    const b = await createBackup();
    expect(b.packLearning[0].deletedVocabularyIds).toContain(q.targets[0].id);
    await restoreBackup(b);
    expect(await db.attempts.count()).toBe(1);
    await syncLearning(packId);
    await archiveWords([f.words[4].id], false);
    await syncLearning(packId);
    await deletePack(packId);
    expect((await state()).packDeleted).toBe(true);
    expect(await db.words.count()).toBe(12);
    expect(validateBackup(await createBackup()).packLearning).toHaveLength(1);
  });

  it('rates a new word without rereading the library, and Undo still notices any edit (v0.17.7)', async () => {
    const f = await seed(5, false);
    await startLearning(packId);
    const stops = [db.words, db.packs, db.examples].map((table) =>
      observeRows(table as Table<Row, string>, vi.fn(), vi.fn()),
    );
    try {
      await warmUndoGuard();
      await vi.waitFor(async () => {
        const whole = vi.spyOn(db.words, 'toArray');
        await db.transaction('r', db.library, () => allRows(db.words));
        expect(whole).not.toHaveBeenCalled();
      });
      const g = (await state()).groups[0];
      const [first, second] = g.wordIds;
      const reads = [db.words, db.packs, db.examples].map((table) => vi.spyOn(table, 'toArray'));
      await revealIntroduction(packId, g.id, first);
      await rateIntroduction(packId, g.id, first, 'unfamiliar');
      for (const read of reads) expect(read).not.toHaveBeenCalled();
      const checkpoint = async () => (await db.undoCheckpoints.get(`guided:${packId}`))!;
      expect(await canUndo(await checkpoint())).toBe(true);
      expect(await canUndo(await checkpoint(), true)).toBe(true);
      const { notes } = f.words.at(-1)!;
      await db.words.update(f.words.at(-1)!.id, { notes: 'edited' });
      expect(await canUndo(await checkpoint())).toBe(false);
      await db.words.update(f.words.at(-1)!.id, { notes });
      expect(await undoAnswer(`guided:${packId}`)).toBeTruthy();
      expect((await state()).groups[0].introduced[first]).toBeUndefined();
      expect((await state()).groups[0].introduced[second]).toBeUndefined();
    } finally {
      vi.restoreAllMocks();
      for (const stop of stops) stop();
    }
  });

  it('leaves unintroduced/unpracticed early finishes available and shares encounters across packs without attempts', async () => {
    const f = await seed(5, false);
    await startLearning(packId);
    const g = (await state()).groups[0];
    await revealIntroduction(packId, g.id, f.words[0].id);
    await rateIntroduction(packId, g.id, f.words[0].id, 'unfamiliar');
    await finishGroup(packId);
    expect(completedIds(await state(), []).size).toBe(0);
    expect((await currentStage(f.words, await state())).action).toBe('Resume introduction');
    await startLearning(packId, true);
    expect((await state()).groups).toHaveLength(1);
    expect((await state()).groups[0].introduced[f.words[0].id].source).toBe('discovered');
    await db.words.update(f.words[0].id, { packIds: [packId, 'shared-pack'] });
    await startLearning('shared-pack');
    const shared = (await db.packLearning.get('shared-pack'))!;
    expect(shared.groups[0].introduced[f.words[0].id].source).toBe('shared');
    expect(await db.attempts.count()).toBe(0);
  });

  it('rejects corrupt guided backups before mutation and retains v0.1–v0.3 backups', async () => {
    await seed(5);
    await startLearning(packId);
    const b = await createBackup();
    await expect(
      restoreBackup({
        ...b,
        packLearning: [
          {
            ...b.packLearning[0],
            groups: [{ ...b.packLearning[0].groups[0], sessionIds: ['missing'] }],
          },
        ],
      }),
    ).rejects.toThrow();
    expect(await db.words.count()).toBe(5);
    for (const version of [1, 2, 3]) {
      const { packLearning: _, ...old } = b;
      expect(validateBackup({ ...old, version }).packLearning).toEqual([]);
    }
  });

  it('continues the original unintroduced group after an early finish without awarding missing practice', async () => {
    const f = await seed(20, false);
    await startLearning(packId);
    await finishGroup(packId);
    await startLearning(packId, true);
    const learning = await state();
    expect(learning.groups).toHaveLength(1);
    expect(learning.groups[0].wordIds).toEqual(f.words.slice(0, 10).map((w) => w.id));
    expect(completedIds(learning, [])).toEqual(new Set());
    expect(await db.attempts.count()).toBe(0);
  });

  it('adds the v4 table to v3 data without changing vocabulary, attempts or settings', async () => {
    const f = guidedFixture(5);
    const name = `guided-migration-${crypto.randomUUID()}`;
    const old = new Dexie(name);
    old.version(3).stores({
      words: 'id',
      packs: 'id',
      sessions: 'id,status,startedAt',
      attempts: 'id',
      examples: 'id',
      settings: 'id',
      metadata: 'key',
    });
    await old.open();
    await old.table('words').bulkPut(f.words);
    await old.table('attempts').bulkPut(f.attempts);
    await old.table('settings').put(f.settings);
    old.close();
    const migrated = new KotobaDB(name);
    try {
      await migrated.open();
      expect(migrated.verno).toBe(16);
      expect(await migrated.words.toArray()).toEqual(f.words);
      expect(await migrated.attempts.toArray()).toEqual(f.attempts);
      expect(await migrated.settings.get('user')).toEqual(f.settings);
      expect(await migrated.packLearning.count()).toBe(0);
    } finally {
      await migrated.delete();
    }
  });
});

it('keeps two paused packs and ordinary evidence while finishing another pack early', async () => {
  const f = await seed(15, false);
  const ordinary = await startSession({
    ...f.settings.config,
    packIds: [packId],
    exercises: ['ja-en-type'],
    count: 2,
  });
  await submitAnswer(ordinary.id, ordinary.questions[0].targets[0].id, 'wrong', options);
  await startLearning(packId);
  await discover();
  const a = (await active())!;
  await startLearning('shared-pack');
  const b = (await db.packLearning.get('shared-pack'))!;
  const id = b.groups[0].wordIds[0];
  // The shared encounter means this pack can already have practice prepared.
  await syncLearning('shared-pack');
  const before = await db.sessions.get(a.id);
  const evidence = await db.attempts.toArray();
  await finishGroup('shared-pack');
  await syncLearning(packId);
  expect(await db.sessions.get(a.id)).toEqual(before);
  expect(await db.attempts.toArray()).toEqual(evidence);
  expect((await db.sessions.get(ordinary.id))?.status).toBe('active');
  expect(id).toBeTruthy();
  const original = await createBackup();
  expect(validateBackup(original).sessions).toEqual(original.sessions);
});

it('repairs explicitly finished guided sessions on existing v7 startup and synchronized reconciliation only', async () => {
  const f = await seed(10, false);
  await startLearning(packId);
  await discover();
  const s = (await active())!;
  await submitAnswer(s.id, s.questions[0].targets[0].id, 'wrong', options);
  const interrupted = (await db.sessions.get(s.id))!;
  await finishGroup(packId);
  const legacy = await state();
  Object.assign(legacy.groups[0], {
    phase: 'complete',
    finishedEarly: false,
    resumeSessionId: undefined,
  });
  await db.packLearning.put(legacy);
  await db.sessions.put(interrupted); // Existing contradictory state, immutable evidence intact.
  const evidence = await db.attempts.toArray();
  const historyScan = vi.spyOn(db.sessions, 'toArray');
  try {
    await initialize();
    expect(historyScan).not.toHaveBeenCalled();
  } finally {
    historyScan.mockRestore();
  }
  expect((await db.sessions.get(s.id))?.status).toBe('abandoned');
  expect((await db.sessions.get(s.id))?.questions).toEqual(interrupted.questions);
  expect(await db.attempts.toArray()).toEqual(evidence);
  const review = await saveLegacyReview(f.words[0].id);
  await db.sessions.put(interrupted); // A later sync can introduce the same contradiction.
  await syncLearning(packId);
  expect((await db.sessions.get(s.id))?.status).toBe('abandoned');
  expect(await db.sessions.get(review.id)).toEqual(review);
  expect(await db.attempts.toArray()).toEqual(evidence);
});

it('projects only unassigned members in source order without changing a started group', async () => {
  const f = await seed(23, false);
  const order = f.words.map((w) => w.id).reverse();
  await db.packs.update(packId, { wordOrder: order });
  const members = orderedMembers(f.words, packId, order);
  const partitions = plannedGroups(members, [], 10);
  expect(partitions.map((g) => g.length)).toEqual([10, 10, 3]);
  await startLearning(packId);
  const [first] = (await state()).groups;
  expect(first.wordIds).toEqual(partitions[0].map((w) => w.id));
  await saveGuidedPreferences(packId, { groupSize: 5 });
  const saved = await state();
  expect(saved.groups[0].wordIds).toEqual(first.wordIds);
  const edited = members.filter((w) => w.id !== order[11]);
  const plans = plannedGroups(edited, saved.groups, saved.preferences.groupSize);
  expect(plans.map((g) => g.length)).toEqual([5, 5, 2]);
  expect(plans.flat().map((w) => w.id)).toEqual(order.slice(10).filter((id) => id !== order[11]));
});

it('covers every live member exactly once after sync, exclusions, additions and restoration', async () => {
  const f = guidedFixture(23, false);
  const started = packLearningSchema.parse({
    version: 1,
    packId,
    preferences: { groupSize: 5 },
    groups: [
      {
        id: 'existing',
        phase: 'practice',
        introduced: {},
        sessionIds: [],
        wordIds: f.words.slice(0, 10).map((w) => w.id),
      },
    ],
  });
  const first = structuredClone(started.groups[0]);
  const extra = { ...f.words[0], id: 'added' };
  for (const active of [f.words, [...f.words.slice(3, 19), extra], [extra, ...f.words].reverse()]) {
    const ids = new Set(active.map((w) => w.id));
    const saved = started.groups.flatMap((g) => g.wordIds).filter((id) => ids.has(id));
    const upcoming = plannedGroups(active, started.groups, started.preferences.groupSize);
    const all = [...saved, ...upcoming.flat().map((w) => w.id)];
    expect(all.length).toBe(ids.size);
    expect(new Set(all)).toEqual(ids);
    expect(started.groups[0]).toEqual(first);
  }
});
