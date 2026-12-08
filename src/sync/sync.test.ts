import { beforeEach, expect, it } from 'vitest';
import { db, initialize, deleteWord } from '../db/database';
import { starterWords } from '../domain/starter';
import { createBackup, restoreBackup, type Backup } from '../transfer/files';
import { SyncEngine, readSyncState, type Transport } from './engine';
import { canonical, content, snapshotDelta, portable, MAX_SYNC_BYTES } from './snapshot';
import { startSession, submitAnswer } from '../practice/engine';
import { defaultConfig } from '../domain/models';
import { attempt } from '../test-fixtures';
import { undoAnswer } from '../practice/undo';
import { recentPacks } from '../guided/activity';
import { mkdirSync, writeFileSync } from 'node:fs';

let remote: { revision: number; snapshot: Backup | null };
let beforePush: (() => Promise<void>) | undefined;
const transport: Transport = {
  pull: async () => structuredClone(remote),
  push: async (revision, snapshot) => {
    if (revision !== remote.revision) throw new Error('Revision conflict');
    await beforePush?.();
    remote = { revision: revision + 1, snapshot: structuredClone(snapshot) };
    return remote.revision;
  },
};
const engine = () => new SyncEngine(transport, 'owner');
it('keeps canonical acknowledgement bytes identical without mutating nested source records', async () => {
  await db.words.bulkPut(starterWords().slice(0, 3).reverse());
  const snapshot = await createBackup();
  snapshot.settings[0].automaticBackups = { enabled: true, frequencyHours: 1, retain: 14 };
  const original = JSON.stringify(snapshot);
  const { folders: _emptyFolders, studyTime: _emptyStudyTime, ...legacy } = portable(snapshot);
  expect(content(snapshot)).toBe(canonical({ ...legacy, version: 5 }));
  expect(content(snapshot)).toBe(content({ ...snapshot, version: 5 }));
  expect(JSON.stringify(snapshot)).toBe(original);
});
it('accepts a metadata-only unchanged revision without replacing or uploading local evidence', async () => {
  await db.words.put(starterWords()[0]);
  await engine().connect(true);
  const before = await createBackup();
  let known: number | undefined;
  const metadataOnly: Transport = {
    pull: async (_fresh, revision) => {
      known = revision;
      return { revision: 1, snapshot: null };
    },
    push: async () => {
      throw new Error('Unexpected upload');
    },
  };
  await new SyncEngine(metadataOnly, 'owner').sync();
  expect(known).toBe(1);
  expect(content(await createBackup())).toBe(content(before));
});
beforeEach(async () => {
  await db.delete();
  await db.open();
  await initialize();
  await db.packs.bulkPut(
    [...new Set(starterWords().flatMap((w) => w.packIds))].map((id) => ({
      id,
      name: id,
      description: 'Synthetic fixture',
      starter: true,
    })),
  );
  remote = { revision: 0, snapshot: null };
  beforePush = undefined;
});
it('requires explicit initial upload, retains migration backup and verifies remote storage', async () => {
  await db.words.put(starterWords()[0]);
  await expect(engine().connect()).rejects.toThrow('Confirm initial upload');
  expect(remote.revision).toBe(0);
  expect(
    await db.deviceState.filter((r) => r.key.startsWith('sync-recovery-migration')).count(),
  ).toBe(1);
  await engine().connect(true);
  expect(remote.snapshot?.words).toHaveLength(1);
  expect((await readSyncState())?.revision).toBe(1);
});
it('a fresh phone downloads rather than overwriting an existing library and resumes a question', async () => {
  await db.words.bulkPut(starterWords());
  const session = await startSession({ ...defaultConfig, exercises: ['ja-en-type'], count: 2 });
  await submitAnswer(session.id, session.questions[0].targets[0].id, 'wrong', {
    hint: false,
    durationMs: 1,
  });
  await engine().connect(true);
  await db.delete();
  await db.open();
  await initialize();
  await engine().connect();
  expect(await db.sessions.get(session.id)).toEqual(remote.snapshot?.sessions[0]);
  expect(await db.attempts.count()).toBe(1);
  expect(remote.revision).toBe(1);
});
it('retains recent pack ordering on a second device through the existing snapshot protocol', async () => {
  await db.packs.bulkPut([
    {
      id: 'a',
      name: 'A',
      description: '',
      starter: false,
      lastLearningAt: '2026-01-01T00:00:00.000Z',
    },
    {
      id: 'b',
      name: 'B',
      description: '',
      starter: false,
      lastLearningAt: '2026-02-01T00:00:00.000Z',
    },
  ]);
  await engine().connect(true);
  await db.delete();
  await db.open();
  await initialize();
  await engine().connect();
  expect(
    recentPacks(await db.packs.toArray(), [], [])
      .slice(0, 2)
      .map((p) => p.id),
  ).toEqual(['b', 'a']);
});
it('keeps edits made while an upload is in flight pending across reload-equivalent engine recreation', async () => {
  const word = starterWords()[0];
  await db.words.put(word);
  await engine().connect(true);
  await db.words.update(word.id, { notes: 'first' });
  beforePush = async () => {
    await db.words.update(word.id, { notes: 'second' });
  };
  await engine().sync();
  expect(remote.snapshot?.words[0].notes).toBe('first');
  beforePush = undefined;
  await engine().sync();
  expect(remote.snapshot?.words[0].notes).toBe('second');
});
it('preserves independent offline changes and requires explicit conflict recovery', async () => {
  const word = starterWords()[0];
  await db.words.put(word);
  await engine().connect(true);
  await db.words.update(word.id, { notes: 'local' });
  remote.snapshot!.words[0].notes = 'phone';
  remote.revision++;
  await expect(engine().sync()).rejects.toThrow('Conflicting offline');
  expect((await readSyncState())?.conflict?.snapshot?.words[0].notes).toBe('phone');
  expect((await db.words.get(word.id))?.notes).toBe('local');
  await engine().resolve('remote');
  expect((await db.words.get(word.id))?.notes).toBe('phone');
  expect(
    await db.deviceState.filter((r) => r.key.startsWith('sync-recovery-local-conflict')).count(),
  ).toBeGreaterThan(0);
});
it('rejects an initial upload once a remote library or a binding exists', async () => {
  const word = starterWords()[0];
  await db.words.put(word);
  const snapshot = await createBackup();
  const local = content(snapshot, false);
  await db.words.update(word.id, { notes: 'Changed before upload' });
  await expect(engine().connect(true, local)).rejects.toThrow('The local library changed');
  expect(remote.revision).toBe(0);

  await engine().connect(true);
  await expect(engine().connect(true, local)).rejects.toThrow('already connected');
  await db.deviceState.delete('sync-state');
  await expect(engine().connect(true, local)).rejects.toThrow('A remote library already exists');
  expect(await readSyncState()).toBeUndefined();
  expect(remote.revision).toBe(1);
  expect((await db.words.get(word.id))?.notes).toBe('Changed before upload');
});
it('requires a new conflict decision when the local library or preserved conflict changes', async () => {
  const word = starterWords()[0];
  await db.words.put(word);
  await engine().connect(true);
  await db.words.update(word.id, { notes: 'Local edit' });
  remote.snapshot!.words[0].notes = 'Remote edit';
  remote.revision++;
  await expect(engine().sync()).rejects.toThrow('Conflicting offline');
  const approved = content(await createBackup(), false);
  await db.words.update(word.id, { notes: 'Later local edit' });
  await expect(engine().resolve('remote', remote.revision, approved)).rejects.toThrow(
    'The local library changed',
  );
  expect((await db.words.get(word.id))?.notes).toBe('Later local edit');
  await engine().resolve('remote');
  await expect(engine().resolve('local', remote.revision, approved)).rejects.toThrow(
    'The synchronization conflict changed',
  );
  expect((await db.words.get(word.id))?.notes).toBe('Remote edit');
  expect(remote.revision).toBe(2);
});
it('rejects another account and malformed downloads without mutating local data', async () => {
  await db.words.put(starterWords()[0]);
  await engine().connect(true);
  await expect(new SyncEngine(transport, 'another').sync()).rejects.toThrow('another account');
  remote.revision++;
  remote.snapshot!.words.push(remote.snapshot!.words[0]);
  await expect(engine().sync()).rejects.toThrow('Duplicate');
  expect(await db.words.count()).toBe(1);
});
it('syncs deletions, keeps binding through backup restore, and excludes device preferences', async () => {
  const word = starterWords()[0];
  await db.words.put(word);
  await engine().connect(true);
  const backup = await createBackup();
  await deleteWord(word.id);
  await engine().sync();
  expect(remote.snapshot?.words).toHaveLength(0);
  await restoreBackup(backup);
  expect((await readSyncState())?.owner).toBe('owner');
  await engine().sync();
  expect(remote.snapshot?.words).toHaveLength(1);
  const local = await createBackup();
  local.settings[0].automaticBackups = { enabled: true, frequencyHours: 1, retain: 14 };
  expect(portable(local).settings[0].automaticBackups).toBeUndefined();
  expect(snapshotDelta(remote.snapshot!, portable(local)).tables).toEqual({});
  expect(content(local)).toBe(content(remote.snapshot!));
});
it.skipIf(!process.env.KOTOBA_BENCHMARK)(
  'measures a labeled synthetic 5,000-word / 50,000-attempt payload and delta size',
  async () => {
    const base = await createBackup(),
      word = starterWords()[0];
    base.words = Array.from({ length: 5000 }, (_, i) => ({ ...word, id: `synthetic-${i}` }));
    await db.words.put(word);
    const template = await startSession({ ...defaultConfig, exercises: ['ja-en-type'], count: 1 });
    base.sessions = Array.from({ length: 500 }, (_, i) => ({
      ...template,
      id: `synthetic-session-${i}`,
      status: 'completed' as const,
      index: 99,
      planned: 100,
      questions: Array.from({ length: 100 }, (_, j) => {
        const word = base.words[(i * 100 + j) % 5000];
        return {
          ...template.questions[0],
          id: `synthetic-question-${i * 100 + j}`,
          targets: [structuredClone(word)],
          prompt: word.japanese,
          expected: [...word.meanings],
        };
      }),
    }));
    base.attempts = base.sessions.flatMap((s) =>
      s.questions.map((q, i) =>
        attempt(Number(s.id.split('-').at(-1)) * 100 + i, {
          sessionId: s.id,
          questionId: q.id,
          vocabularyId: q.targets[0].id,
          prompt: q.prompt,
          expected: q.expected,
          answer: q.expected[0],
        }),
      ),
    );
    const bytes = new TextEncoder().encode(JSON.stringify(base)).length;
    mkdirSync('artifacts', { recursive: true });
    writeFileSync(
      'artifacts/sync-payload-size.json',
      JSON.stringify({
        fixture:
          'Synthetic, memory only; 5,000 words / 50,000 attempts / 500 completed 100-question sessions',
        bytes,
        cap: MAX_SYNC_BYTES,
      }),
    );
    expect(bytes).toBeLessThan(MAX_SYNC_BYTES);
    const after = structuredClone(base);
    after.words[0].notes = 'changed';
    expect(JSON.stringify(snapshotDelta(base, after)).length).toBeLessThan(5000);
  },
);
it('synchronizes undo as removed active evidence plus a retained correction audit', async () => {
  await db.words.put(starterWords()[0]);
  const session = await startSession({ ...defaultConfig, exercises: ['ja-en-type'], count: 1 });
  await engine().connect(true);
  await submitAnswer(session.id, session.questions[0].targets[0].id, 'wrong', {
    hint: false,
    durationMs: 1,
  });
  await engine().sync();
  expect(remote.snapshot?.attempts).toHaveLength(1);
  await undoAnswer('practice');
  await engine().sync();
  expect(remote.snapshot?.attempts).toHaveLength(0);
  expect(remote.snapshot?.corrections).toHaveLength(1);
  expect(remote.snapshot?.sessions[0].index).toBe(0);
});

it('unions foreground checkpoints by identity on competing devices and after an older restore', async () => {
  const localWord = starterWords()[0];
  await db.words.put(localWord);
  const shared = {
    id: crypto.randomUUID(),
    exercise: 'matching',
    day: '2026-12-03',
    durationMs: 4000,
  } as const;
  await db.studyTime.put(shared);
  await engine().connect(true);
  const earlier = await createBackup();
  const phone = {
    ...shared,
    id: crypto.randomUUID(),
    exercise: 'introduction' as const,
    packId: localWord.packIds[0],
    durationMs: 8000,
  };
  remote.snapshot!.studyTime.push(phone);
  remote.snapshot!.words[0].notes = 'Phone edit';
  remote.revision++;
  const updated = { ...shared, durationMs: 7000 };
  await db.studyTime.put(updated);
  await engine().sync();
  expect((await db.words.get(localWord.id))?.notes).toBe('Phone edit');
  await engine().sync();
  expect(remote.snapshot?.studyTime).toHaveLength(2);
  expect(remote.snapshot?.studyTime).toEqual(expect.arrayContaining([updated, phone]));
  const revision = remote.revision;
  await engine().sync();
  expect(remote.revision).toBe(revision);

  // The earlier snapshot contains the same ID with a smaller checkpoint.
  remote.revision++;
  await restoreBackup(earlier);
  await engine().sync();
  expect(await db.studyTime.toArray()).toEqual(expect.arrayContaining([updated, phone]));
});

it('preserves both devices’ time when the learner resolves a real library conflict', async () => {
  const word = starterWords()[0];
  await db.words.put(word);
  await engine().connect(true);
  const row = {
    id: crypto.randomUUID(),
    exercise: 'reading',
    durationMs: 1000,
    day: '2026-12-03',
  } as const;
  const phone = { ...row, id: crypto.randomUUID(), durationMs: 3000 };
  await db.studyTime.put(row);
  await db.words.update(word.id, { notes: 'Desktop edit' });
  remote.snapshot!.studyTime = [phone];
  remote.snapshot!.words[0].notes = 'Phone edit';
  remote.revision++;
  await expect(engine().sync()).rejects.toThrow('Conflicting offline changes');
  await engine().resolve('local');
  expect(remote.snapshot!.words[0].notes).toBe('Desktop edit');
  expect(remote.snapshot!.studyTime).toEqual(expect.arrayContaining([row, phone]));
});
