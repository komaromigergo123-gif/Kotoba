import { beforeEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { createBackup, validateBackup, type Backup } from '../backup/snapshot';
import { db, deletePack, deleteWord, initialize, saveWord } from '../db/database';
import { defaultConfig, now, type Example, type Session } from '../domain/models';
import { starterWords } from '../domain/starter';
import {
  saveGuidedPreferences,
  startLearning,
  revealIntroduction,
  rateIntroduction,
} from '../guided/service';
import { finishSession, startSession, submitAnswer, advance } from '../practice/engine';
import { undoAnswer } from '../practice/undo';
import { registry, seeded } from '../practice/exercises';
import { globalDifficultConfig } from '../practice/quickPractice';
import { dismissalKey, readDismissals } from '../progression/dismissals';
import { wordMetrics } from '../analytics/metrics';
import { attempt } from '../test-fixtures';
import { freshGeneration, generationOf } from '../study/generation';
import { excludeFromPack, restoreToPack } from '../vocabulary/exclusions';
import { readExclusions } from '../vocabulary/exclusionRows';
import {
  hasPendingChanges,
  readSyncState,
  reviewConflict,
  SyncEngine,
  type Transport,
} from './engine';
import { createMemoryAccount } from './memoryAccount';
import { mergeLibraries, mergeOrder, mergeSet, type Choices } from './merge';
import { recoveryCopies } from './recovery';
import { content } from './snapshot';

// Two synthetic devices share one in-memory account. Each device is the whole database, including
// its synchronization state, swapped in and out of the one fake IndexedDB.
type Device = Map<string, unknown[]>;
let remote: { revision: number; snapshot: Backup | null };
const readRemote = () => (overRows ? account.snapshot() : remote);
const receipts = new Map<string, { revision: number; hash: string }>();
let loseAcknowledgement = false;
const transport: Transport = {
  receipt: async (id) => receipts.get(id) ?? null,
  pull: async () => structuredClone(remote),
  push: async (revision, snapshot, _generation, operation) => {
    const hash = createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
    await operation?.record(hash);
    if (revision !== remote.revision) throw new Error('Revision conflict');
    remote = { revision: revision + 1, snapshot: structuredClone(snapshot) };
    if (operation) receipts.set(operation.id, { revision: remote.revision, hash });
    if (loseAcknowledgement) {
      loseAcknowledgement = false;
      throw new Error('Network lost after commit');
    }
    return remote.revision;
  },
};
/** `merge.rows.test.ts` runs every scenario of this file over rows as well (v0.17.7). */
const overRows = (globalThis as { KOTOBA_ROWS?: boolean }).KOTOBA_ROWS;
let account = createMemoryAccount();
const engine = (): Pick<SyncEngine, 'connect' | 'sync' | 'resolve'> =>
  overRows ? account.engine('owner') : new SyncEngine(transport, 'owner');
const devices = { A: new Map() as Device, B: new Map() as Device };
let current: keyof typeof devices = 'A';
const dump = async () => {
  const rows: Device = new Map();
  for (const table of db.tables) rows.set(table.name, await table.toArray());
  return rows;
};
async function on(name: keyof typeof devices) {
  if (name === current) return;
  devices[current] = await dump();
  current = name;
  await db.transaction('rw', db.tables, async () => {
    for (const table of db.tables) {
      await table.clear();
      await table.bulkPut(devices[name].get(table.name) ?? []);
    }
  });
}
const words = starterWords().slice(0, 12);
const pack = words[0].packIds[0];
beforeEach(async () => {
  await db.delete();
  await db.open();
  await initialize();
  remote = { revision: 0, snapshot: null };
  account = createMemoryAccount();
  receipts.clear();
  loseAcknowledgement = false;
  await db.packs.bulkPut([
    { id: pack, name: 'Pack', description: '', starter: false },
    { id: 'second', name: 'Second', description: '', starter: false },
  ]);
  await db.words.bulkPut(words.map((word) => ({ ...word, packIds: [pack] })));
  await engine().connect(true);
  current = 'A';
  devices.B = await dump();
});
/** Answers `count` questions of a new or given ordinary session. */
async function answer(count: number, session?: Session) {
  session ??= await startSession({
    ...defaultConfig,
    adaptive: false,
    exercises: ['ja-en-type'],
    count: 10,
  });
  for (let i = 0; i < count; i++) {
    const state = (await db.sessions.get(session.id))!;
    const question = state.questions[state.index];
    await submitAnswer(state.id, question.targets[0].id, question.expected[0], {
      hint: false,
      durationMs: 1,
    });
    if (i < count - 1 || count === 10) await advance(state.id);
  }
  return (await db.sessions.get(session.id))!;
}
const attemptIds = async () => (await db.attempts.toCollection().primaryKeys()).map(String).sort();
/** Both devices end with the same valid library, equal to the account's. */
async function settled() {
  for (const name of ['A', 'B', 'A', 'B'] as const) {
    await on(name);
    await engine().sync();
  }
  const library = async () => content({ ...(await createBackup()), undoCheckpoints: [] });
  const b = await library();
  await on('A');
  expect(await library()).toBe(b);
  expect(content({ ...readRemote().snapshot!, undoCheckpoints: [] })).toBe(b);
  validateBackup(await createBackup());
  expect(await hasPendingChanges((await readSyncState())!)).toBe(false);
}

it('merges sets and orders without losing either side’s additions or removals', () => {
  expect(mergeSet(['a', 'b', 'c'], ['a', 'c', 'x'], ['b', 'c', 'y'])).toEqual(['c', 'x', 'y']);
  expect(mergeOrder(['a', 'b', 'c'], ['a', 'b', 'c', 'x'], ['c', 'a', 'b', 'y'])).toEqual([
    'c',
    'a',
    'b',
    'y',
    'x',
  ]);
  expect(mergeOrder(['a', 'b', 'c'], ['b', 'a', 'c'], ['c', 'a', 'b'])).toBeUndefined();
});

describe('device preferences stay on the device (40)', () => {
  it('ten answers on one device and theme, shortcut and pack changes on the other never conflict', async () => {
    await answer(10);
    await on('B');
    await db.settings.update('user', {
      theme: 'light',
      shortcuts: { continue: ['KeyJ'] } as never,
    });
    // Neither is a pending change, so nothing is uploaded for them.
    expect(await hasPendingChanges((await readSyncState())!)).toBe(false);
    await engine().sync();
    expect(readRemote().revision).toBe(1);
    await db.packs.update(pack, { lastLearningAt: now() });
    await engine().sync();
    await on('A');
    await engine().sync();
    expect(await db.attempts.count()).toBe(10);
    expect((await db.settings.get('user'))!.theme).toBe('dark');
    await on('B');
    await engine().sync();
    expect(await db.attempts.count()).toBe(10);
    expect(await db.settings.get('user')).toMatchObject({
      theme: 'light',
      shortcuts: { continue: ['KeyJ'] },
    });
    // Earlier versions still read a valid settings row with the account's own theme.
    expect(readRemote().snapshot!.settings[0].theme).toBe('dark');
    expect(readRemote().snapshot!.settings[0].shortcuts).toBeUndefined();
  });
  it.skipIf(overRows)(
    'an earlier version’s theme change reaches the account without changing this device',
    async () => {
      remote.snapshot!.settings[0].theme = 'light';
      remote.revision++;
      await engine().sync();
      expect((await db.settings.get('user'))!.theme).toBe('dark');
      expect(await hasPendingChanges((await readSyncState())!)).toBe(false);
      await db.settings.update('user', { dailyGoal: { enabled: true, minutes: 30 } });
      await engine().sync();
      expect(readRemote().snapshot!.settings[0]).toMatchObject({
        theme: 'light',
        dailyGoal: { minutes: 30 },
      });
    },
  );
  it('the daily goal and a pack’s question count are shared', async () => {
    await db.settings.update('user', { dailyGoal: { enabled: true, minutes: 45 } });
    await on('B');
    await saveGuidedPreferences(pack, { questionCount: 25, learnedQuestionCount: 60 });
    await settled();
    expect((await db.settings.get('user'))!.dailyGoal).toEqual({ enabled: true, minutes: 45 });
    expect((await db.packLearning.get(pack))!.preferences).toMatchObject({
      questionCount: 25,
      learnedQuestionCount: 60,
    });
    // Unlimited again on one device is Unlimited on the other.
    await on('A');
    await saveGuidedPreferences(pack, { learnedQuestionCount: undefined });
    await settled();
    await on('B');
    await settled();
    expect((await db.packLearning.get(pack))!.preferences.learnedQuestionCount).toBeUndefined();
  });
});

describe('compatible work on two devices combines (39)', () => {
  for (const order of ['AB', 'BA'] as const)
    it(`offline practice on both devices, reconnecting ${order}`, async () => {
      await answer(3);
      const first = await attemptIds();
      await on('B');
      await answer(4);
      const second = await attemptIds();
      expect(first.some((id) => second.includes(id))).toBe(false);
      for (const name of order) {
        await on(name as 'A' | 'B');
        await engine().sync();
      }
      await settled();
      expect(await attemptIds()).toEqual([...first, ...second].sort());
      // One ordinary practice stays open; the other ends with every answer kept.
      const sessions = await db.sessions.toArray();
      expect(sessions.filter((s) => s.status === 'active')).toHaveLength(1);
      expect(sessions.filter((s) => s.status === 'completed')).toHaveLength(1);
      expect((await readSyncState())!.conflict).toBeUndefined();
      // Another synchronization changes nothing and uploads nothing.
      const { revision } = readRemote();
      await engine().sync(true);
      expect(readRemote().revision).toBe(revision);
    });

  it('counts an answer once when an acknowledgement was lost and the other device moved on', async () => {
    await answer(2);
    loseAcknowledgement = true;
    account.loseAcknowledgement();
    await expect(engine().sync()).rejects.toThrow('Network lost');
    await on('B');
    await engine().sync();
    await db.words.update(words[3].id, { notes: 'From B', updatedAt: now() });
    await engine().sync();
    receipts.clear();
    account.forgetReceipts(); // The receipt expired as well.
    await on('A');
    await db.words.update(words[4].id, { notes: 'From A', updatedAt: now() });
    await settled();
    expect(await db.attempts.count()).toBe(2);
    expect((await db.words.get(words[3].id))!.notes).toBe('From B');
    expect((await db.words.get(words[4].id))!.notes).toBe('From A');
  });

  it('keeps answers of a practice whose words the other device edited, and asks the new wording', async () => {
    const session = await answer(1);
    await engine().sync();
    await on('B');
    await engine().sync();
    const next = session.questions[3].targets[0];
    const { savePracticeWord } = await import('../practice/editing');
    const word = (await db.words.get(next.id))!;
    await savePracticeWord(
      { ...word, meanings: ['edited meaning'], meaningDetails: undefined },
      word,
    );
    await on('A');
    await advance(session.id);
    await answer(1, session);
    await settled();
    const merged = (await db.sessions.get(session.id))!;
    expect(merged.index).toBe(1);
    expect(await db.attempts.count()).toBe(2);
    const asked = merged.questions.find((q) => q.targets.some((t) => t.id === next.id));
    expect(asked?.expected).toContain('edited meaning');
  });

  it('undo after a combination removes exactly that answer on both devices', async () => {
    await answer(2);
    await on('B');
    await db.settings.update('user', { dailyGoal: { enabled: false, minutes: 20 } });
    await engine().sync();
    await on('A');
    await engine().sync();
    const before = await attemptIds();
    expect(before).toHaveLength(2);
    // Nothing about the words changed, so the answer can still be undone.
    expect(await undoAnswer('practice')).toBe(true);
    await settled();
    expect(await attemptIds()).toHaveLength(1);
    expect(await db.corrections.count()).toBe(1);
  });

  it('an answer undone on one device does not return from the other', async () => {
    await answer(2);
    await engine().sync();
    await on('B');
    await engine().sync();
    await db.words.update(words[5].id, { notes: 'Offline edit', updatedAt: now() });
    await on('A');
    expect(await undoAnswer('practice')).toBe(true);
    await settled();
    expect(await db.attempts.count()).toBe(1);
    expect(await db.corrections.count()).toBe(1);
    expect((await db.words.get(words[5].id))!.notes).toBe('Offline edit');
  });

  it('a finished practice on one device keeps the answers given on the other', async () => {
    const session = await answer(1);
    await engine().sync();
    await on('B');
    await engine().sync();
    await finishSession(session.id);
    await on('A');
    await advance(session.id);
    await answer(2, session);
    await settled();
    expect(await db.attempts.count()).toBe(3);
    expect((await db.sessions.get(session.id))!.status).toBe('completed');
  });
});

describe('exclusions and deletions (39)', () => {
  for (const order of ['AB', 'BA'] as const) {
    it(`an exclusion stands beside the other device’s practice (${order})`, async () => {
      await excludeFromPack(words[0].id, pack);
      await on('B');
      await answer(2);
      await saveWord(
        { ...(await db.words.get(words[0].id))!, tags: ['new'] },
        await db.words.get(words[0].id),
      );
      for (const name of order) {
        await on(name as 'A' | 'B');
        await engine().sync();
      }
      await settled();
      const word = (await db.words.get(words[0].id))!;
      expect(word.packIds).not.toContain(pack);
      expect(word.tags).toContain('new');
      expect(await readExclusions(db.metadata)).toHaveLength(1);
      await restoreToPack(words[0].id, pack);
      await settled();
      expect((await db.words.get(words[0].id))!.packIds).toContain(pack);
      expect(await readExclusions(db.metadata)).toHaveLength(0);
    });

    it(`a deleted word stays deleted while its answers elsewhere are kept (${order})`, async () => {
      const example: Example = {
        id: 'sentence',
        japanese: '水を飲む',
        translation: 'Drink water',
        vocabularyIds: [words[0].id],
        segments: [],
      };
      await db.examples.put(example);
      await settled();
      await deleteWord(words[0].id);
      await on('B');
      const session = await startSession({
        ...defaultConfig,
        exercises: ['ja-en-type'],
        wordIds: [words[0].id, words[1].id],
        count: 2,
      });
      await answer(1, session);
      for (const name of order) {
        await on(name as 'A' | 'B');
        await engine().sync();
      }
      await settled();
      expect(await db.words.get(words[0].id)).toBeUndefined();
      expect(await db.examples.get('sentence')).toBeUndefined();
      expect(await db.attempts.count()).toBe(1);
      const merged = (await db.sessions.get(session.id))!;
      expect(merged.status).toBe('abandoned');
      expect(merged.deletedVocabularyIds).toContain(words[0].id);
    });
  }

  it('a deleted pack stays deleted and its words are kept', async () => {
    await deletePack(pack);
    await on('B');
    await answer(1);
    await db.packs.update(pack, { lastLearningAt: now() });
    await settled();
    expect(await db.packs.get(pack)).toBeUndefined();
    expect(await db.words.count()).toBe(words.length);
    expect((await db.words.toArray()).every((word) => !word.packIds.includes(pack))).toBe(true);
    expect(await db.attempts.count()).toBe(1);
  });
});

/** The two devices diverge on `edit`s of one library and the review lists what collides. */
async function collide(a: () => Promise<unknown>, b: () => Promise<unknown>) {
  await a();
  await engine().sync();
  await on('B');
  await b();
  await expect(engine().sync()).rejects.toThrow('Conflicting offline');
  return (await reviewConflict('owner'))!;
}
const decide = async (review: Awaited<ReturnType<typeof collide>>, side: 'local' | 'remote') => {
  const choices: Choices = Object.fromEntries(review.conflicts!.map((c) => [c.id, side]));
  await engine().resolve('combine', review.revision, review.library, choices);
};

describe('the same word edited on two devices (41)', () => {
  const edit = (id: string, change: object) => () =>
    db.words.update(id, { ...change, updatedAt: now() });

  it('combines unrelated fields, tags and accepted answers', async () => {
    await edit(words[0].id, { notes: 'From A', tags: ['a'] })();
    await on('B');
    await edit(words[0].id, { source: 'From B', tags: ['b'] })();
    await settled();
    expect(await db.words.get(words[0].id)).toMatchObject({ notes: 'From A', source: 'From B' });
    expect((await db.words.get(words[0].id))!.tags.sort()).toEqual(['a', 'b']);
  });

  it('asks about one field with both values and combines everything else', async () => {
    await answer(2);
    const review = await collide(
      edit(words[0].id, { notes: 'Note A', source: 'Book' }),
      edit(words[0].id, { notes: 'Note B', tags: ['b'] }),
    );
    expect(review.conflicts).toEqual([
      expect.objectContaining({ kind: 'field', field: 'Note', local: 'Note B', remote: 'Note A' }),
    ]);
    // Both versions stay stored, and nothing is chosen without the learner.
    expect((await recoveryCopies('owner')).map((c) => c.label)).toEqual(
      expect.arrayContaining(['local-conflict', 'remote-conflict']),
    );
    await expect(engine().resolve('combine', review.revision, review.library, {})).rejects.toThrow(
      'Choose a version for every difference',
    );
    expect((await db.words.get(words[0].id))!.notes).toBe('Note B');
    await decide(review, 'remote');
    await settled();
    expect(await db.words.get(words[0].id)).toMatchObject({
      notes: 'Note A',
      source: 'Book',
      tags: ['b'],
    });
    expect(await db.attempts.count()).toBe(2);
  });

  it('refuses a reviewed choice after either version changed', async () => {
    const review = await collide(
      edit(words[0].id, { reading: 'あ' }),
      edit(words[0].id, { reading: 'い' }),
    );
    await edit(words[1].id, { notes: 'Later' })();
    await expect(decide(review, 'local')).rejects.toThrow('The local library changed');
    const again = (await reviewConflict('owner'))!;
    remote.revision++;
    account.touch();
    await expect(decide(again, 'local')).rejects.toThrow('The remote library changed');
    expect((await db.words.get(words[1].id))!.notes).toBe('Later');
  });

  for (const side of ['local', 'remote'] as const)
    it(`deletion against an edit is a decision (${side})`, async () => {
      await db.examples.put({
        id: 'sentence',
        japanese: '水を飲む',
        translation: 'Drink water',
        vocabularyIds: [words[0].id],
        segments: [],
      });
      await settled();
      const review = await collide(
        () => deleteWord(words[0].id),
        edit(words[0].id, { notes: 'Worth keeping' }),
      );
      expect(review.conflicts).toEqual([
        expect.objectContaining({ kind: 'deleted', remote: 'Deleted' }),
      ]);
      await decide(review, side);
      await settled();
      const kept = side === 'local';
      expect((await db.words.get(words[0].id))?.notes).toBe(kept ? 'Worth keeping' : undefined);
      expect(!!(await db.examples.get('sentence'))).toBe(kept);
    });
});

describe('conflicting attempts and journeys fall back to a decision (39)', () => {
  it('the same practice answered on both devices keeps one version whole', async () => {
    const session = await answer(1);
    await settled();
    const review = await collide(
      async () => {
        await advance(session.id);
        await answer(1, session);
      },
      async () => {
        await advance(session.id);
        await answer(3, session);
      },
    );
    expect(review.conflicts).toEqual([
      expect.objectContaining({ kind: 'session', local: expect.stringContaining('4 answers') }),
    ]);
    await decide(review, 'remote');
    await settled();
    expect(await db.attempts.count()).toBe(2);
    expect((await db.sessions.get(session.id))!.index).toBe(1);
  });

  it('groups started on both devices ask which to continue and keep every introduction rating rule', async () => {
    const introduce = async (count: number, familiarity: 'familiar' | 'unfamiliar') => {
      await startLearning(pack);
      for (let i = 0; i < count; i++) {
        const group = (await db.packLearning.get(pack))!.groups.at(-1)!;
        const next = group.wordIds.find((id) => !group.introduced[id])!;
        await revealIntroduction(pack, group.id, next);
        await rateIntroduction(pack, group.id, next, familiarity);
      }
    };
    const review = await collide(
      () => introduce(2, 'familiar'),
      () => introduce(3, 'familiar'),
    );
    expect(review.conflicts!.map((c) => c.kind)).toEqual(['journey']);
    await decide(review, 'local');
    await settled();
    const learning = (await db.packLearning.get(pack))!;
    expect(learning.groups).toHaveLength(1);
    expect(Object.keys(learning.groups[0].introduced)).toHaveLength(3);
  });

  it('introductions of one shared group continue on both devices without a decision', async () => {
    await startLearning(pack);
    await settled();
    const rate = async (count: number) => {
      for (let i = 0; i < count; i++) {
        const group = (await db.packLearning.get(pack))!.groups[0];
        const next = group.wordIds.find((id) => !group.introduced[id])!;
        await revealIntroduction(pack, group.id, next);
        await rateIntroduction(pack, group.id, next, 'unfamiliar');
      }
    };
    await rate(2);
    await on('B');
    await rate(4);
    await settled();
    expect(Object.keys((await db.packLearning.get(pack))!.groups[0].introduced)).toHaveLength(4);
  });
});

describe('whole-library fallback', () => {
  it('a reset or restore on one device is never mixed with the other library', async () => {
    const base = await createBackup();
    const replaced = structuredClone(base);
    replaced.metadata.push(freshGeneration());
    expect(generationOf(replaced)).not.toBeNull();
    expect(mergeLibraries(base, replaced, base).status).toBe('unsupported');
  });
  it('without an acknowledged base the versions stay whole and both are kept', async () => {
    await db.words.update(words[0].id, { notes: 'A' });
    await db.deviceState.delete('sync-state');
    await engine().connect();
    const review = (await reviewConflict('owner'))!;
    expect(review.conflicts).toBeUndefined();
    expect(review.whole).toContain('no earlier synchronized version');
    await expect(engine().resolve('combine', review.revision)).rejects.toThrow('can’t be combined');
    expect((await db.words.get(words[0].id))!.notes).toBe('A');
  });
  it('an unknown field of a later version is compared, never dropped or chosen silently', async () => {
    const base = await createBackup();
    const [l, r] = [structuredClone(base), structuredClone(base)];
    Object.assign(l.words[0], { future: 'l' });
    Object.assign(r.words[0], { future: 'r' });
    const result = mergeLibraries(base, l, r);
    expect(result).toMatchObject({ status: 'conflicts', conflicts: [{ field: 'future' }] });
    Object.assign(l.words[0], { future: undefined });
    const merged = mergeLibraries(base, l, r);
    expect(merged.status === 'merged' && merged.merged.words[0]).toMatchObject({ future: 'r' });
  });
});

describe('random offline work on both devices', () => {
  // Deterministic pseudo-random sequences of ordinary actions; every collision is decided.
  const random = (seed: number) => () => {
    seed = (Math.imul(seed ^ (seed >>> 15), 2246822507) + 0x9e3779b9) | 0;
    return ((seed ^ (seed >>> 13)) >>> 0) / 2 ** 32;
  };
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8])
    it(`converges to one valid library with every answer counted once (seed ${seed})`, async () => {
      const next = random(seed);
      const pick = <T>(rows: T[]) => rows[Math.floor(next() * rows.length)];
      const made = new Set<string>();
      const undone = new Set<string>();
      const act = async () => {
        const word = pick(await db.words.toArray());
        const open = (await db.sessions.toArray()).find((s) => s.status === 'active' && !s.guided);
        const before = new Set(await attemptIds());
        await pick([
          () => answer(1 + Math.floor(next() * 2), open),
          () => answer(1, open),
          () => (open ? finishSession(open.id) : answer(1)),
          () => undoAnswer('practice'),
          () => db.words.update(word.id, { notes: `note ${next()}`, updatedAt: now() }),
          () => db.words.update(word.id, { tags: [...word.tags, `t${Math.floor(next() * 9)}`] }),
          () => excludeFromPack(word.id, pack),
          () => restoreToPack(word.id, pack),
          () => (next() < 0.3 ? deleteWord(word.id) : startLearning(pack)),
        ])();
        const after = new Set(await attemptIds());
        for (const id of after) if (!before.has(id)) made.add(id);
        for (const id of before) if (!after.has(id)) undone.add(id);
      };
      const dropped = new Set<string>();
      const reconnect = async (name: 'A' | 'B') => {
        await on(name);
        await engine()
          .sync()
          .catch(async () => {
            const review = (await reviewConflict('owner'))!;
            expect(review.whole).toBeUndefined();
            const local = await attemptIds();
            const theirs = readRemote().snapshot!.attempts.map((a) => a.id);
            await decide(review, pick(['local', 'remote'] as const));
            // Only a decision about one practice answered twice may leave an answer out.
            const kept = new Set(await attemptIds());
            const sessions = review.conflicts!.filter((c) => c.kind === 'session').length;
            for (const id of new Set([...local, ...theirs]))
              if (!kept.has(id) && !(await db.corrections.get(id))) {
                expect(sessions).toBeGreaterThan(0);
                dropped.add(id);
              }
          });
      };
      for (let round = 0; round < 3; round++) {
        for (const name of ['A', 'B'] as const) {
          await on(name);
          for (let i = 0; i < 3; i++) await act();
        }
        for (const name of pick([['A', 'B', 'A'] as const, ['B', 'A', 'B'] as const]))
          await reconnect(name);
      }
      await settled();
      const kept = await attemptIds();
      expect(new Set(kept).size).toBe(kept.length);
      for (const id of kept) expect(undone.has(id)).toBe(false);
      for (const id of made)
        if (!undone.has(id) && !dropped.has(id)) expect(kept, `answer ${id}`).toContain(id);
    });
});

// Issue #25 (D49): recovery of a retired skill and its dismissal combine like any other answer.
describe('Word building and retired dismissals on two devices', () => {
  const [word] = words;
  const missed = [0, 1].map((n) =>
    attempt(n, {
      id: `missed-${n}`,
      sessionId: 'missed',
      questionId: `missed-q${n}`,
      vocabularyId: word.id,
      exercise: 'word-building',
      variant: 'word-building',
      skill: 'construction',
      prompt: word.meanings[0],
      expected: [word.japanese],
      phase: 'initial',
      result: 'incorrect',
    }),
  );
  const state = async () =>
    wordMetrics(
      await db.attempts.where('vocabularyId').equals(word.id).toArray(),
      (await readDismissals(db.metadata)).get(word.id),
    );
  beforeEach(async () => {
    const question = {
      ...registry['ja-en-type'].generate(word, words, seeded(1), defaultConfig, 1),
      phase: 'initial' as const,
    };
    await db.sessions.put({
      id: 'missed',
      config: defaultConfig,
      seed: 1,
      startedAt: missed[0].timestamp,
      endedAt: missed[1].timestamp,
      status: 'completed',
      questions: missed.map((a) => ({ ...question, id: a.questionId })),
      index: 1,
      resolved: [word.id],
      hintedQuestionIds: [],
      planned: 2,
    });
    await db.attempts.bulkPut(missed);
    await engine().sync();
    await on('B');
    await engine().sync();
    await on('A');
  });
  const recall = async (count: number) => {
    for (let i = 0; i < count; i++) {
      const s = await startSession({ ...globalDifficultConfig(defaultConfig), packIds: [] });
      expect(s.questions).toHaveLength(1);
      const saved = (await db.sessions.get(s.id))!;
      const q = saved.questions[saved.index];
      expect(q.exercise).toBe('word-building');
      await submitAnswer(s.id, word.id, q.expected[0], { hint: false, durationMs: 1 });
      await advance(s.id);
    }
  };

  it('answers from both devices make one streak and the reason does not come back', async () => {
    await recall(2);
    await on('B');
    await new Promise((resolve) => setTimeout(resolve, 5));
    await recall(1);
    await settled();
    expect((await state()).weak).toBe(false);
    await on('B');
    expect((await state()).weak).toBe(false);
    expect(await db.attempts.bulkGet(['missed-0', 'missed-1'])).toEqual(missed);
  });

  it('a dismissal reaches the other device, and two of them keep the later time', async () => {
    const key = dismissalKey(word.id, 'production');
    await db.metadata.put({ key, value: '2026-01-01T00:00:00.000Z' });
    await on('B');
    expect((await state()).weak).toBe(true);
    await db.metadata.put({ key, value: '2026-02-01T00:00:00.000Z' });
    await answer(2);
    await settled();
    expect((await db.metadata.get(key))!.value).toBe('2026-02-01T00:00:00.000Z');
    expect((await state()).weakSkills.production).toBe(false);
    // The word is deleted on one device: nothing of it is left behind.
    await deleteWord(word.id);
    await settled();
    expect(await db.metadata.get(key)).toBeUndefined();
  });
});
