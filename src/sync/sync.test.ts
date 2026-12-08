import { beforeEach, describe, expect, it } from 'vitest';
import { freshGeneration, generationOf, GENERATION_KEY } from '../study/generation';
import type { StudyTime } from '../study/ledger';
import { db, initialize, deleteWord } from '../db/database';
import { starterWords } from '../domain/starter';
import { createBackup, restoreBackup, type Backup } from '../transfer/files';
import { SyncEngine, readSyncState, type Transport } from './engine';
import { RetryableSyncError } from './errors';
import { canonical, content, snapshotDelta, portable, MAX_SYNC_BYTES } from './snapshot';
import { startSession, submitAnswer } from '../practice/engine';
import { defaultConfig } from '../domain/models';
import { attempt } from '../test-fixtures';
import { undoAnswer } from '../practice/undo';
import { recentPacks } from '../guided/activity';
import { mkdirSync, writeFileSync } from 'node:fs';

let remote: { revision: number; snapshot: Backup | null };
let beforePush: (() => Promise<void>) | undefined;
let afterPull: (() => Promise<void>) | undefined;
/** Server receipts by operation ID, and a switch that drops the next acknowledgement (A39). */
let receipts: Map<string, { revision: number; hash: string }>;
let loseAcknowledgement = false;
const transport: Transport = {
  receipt: async (id) => receipts.get(id) ?? null,
  pull: async () => {
    const result = structuredClone(remote);
    await afterPull?.();
    return result;
  },
  push: async (revision, snapshot, generation, operation) => {
    const receipt = operation && receipts.get(operation.id);
    if (receipt) {
      if (receipt.hash !== operation.hash) throw new Error('Operation ID reused');
      return receipt.revision;
    }
    if (revision !== remote.revision) throw new Error('Revision conflict');
    // Mirrors the format-13 server rule: the engine names the generation it replaces (A37).
    if (remote.snapshot && generation !== generationOf(remote.snapshot))
      throw new Error('Unexpected study-time generation');
    await beforePush?.();
    remote = { revision: revision + 1, snapshot: structuredClone(snapshot) };
    if (operation) receipts.set(operation.id, { revision: remote.revision, hash: operation.hash });
    if (loseAcknowledgement) {
      loseAcknowledgement = false;
      throw new Error('Network lost after commit');
    }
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
  afterPull = undefined;
  receipts = new Map();
  loseAcknowledgement = false;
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

it('unions foreground checkpoints by identity on competing devices; an older restore replaces the ledger (A37)', async () => {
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

  // The earlier snapshot contains the same ID with a smaller checkpoint. Restoring it is an
  // explicit replacement: the file's ledger is kept, including its older checkpoint, and the
  // newer rows of the replaced generation are not merged back from the server.
  remote.revision++;
  await restoreBackup(earlier);
  await engine().sync();
  expect(await db.studyTime.toArray()).toEqual([shared]);
  await engine().sync();
  expect(remote.snapshot?.studyTime).toEqual([shared]);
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

describe('study-time generations (A37)', () => {
  const row = (durationMs: number, id = crypto.randomUUID()) =>
    ({ id, exercise: 'reading', day: '2026-12-03', durationMs }) as const;
  /** Another device's reset or restore: the ledger is replaced behind a fresh generation. */
  function remoteReplacement(rows: StudyTime[]) {
    const snapshot = remote.snapshot!;
    snapshot.metadata = [
      ...snapshot.metadata.filter((r) => r.key !== GENERATION_KEY),
      freshGeneration(),
    ];
    snapshot.studyTime = rows;
    remote.revision++;
  }
  /** This device's reset: same transaction as Settings, ledger cleared and replaced. */
  const localReset = () =>
    db.transaction('rw', db.studyTime, db.metadata, async () => {
      await db.studyTime.clear();
      await db.metadata.put(freshGeneration());
    });

  it('keeps legacy acknowledgement bytes for an unmarked ledger', async () => {
    await db.words.put(starterWords()[0]);
    await db.studyTime.put(row(1000));
    const b = await createBackup();
    expect(b.version).toBe(13);
    expect(generationOf(b)).toBeNull();
    expect(content(b)).toBe(content({ ...b, version: 12 }));
    expect(content(b)).not.toContain(GENERATION_KEY);
  });

  it('a returning device with only old-generation time adopts the replaced ledger', async () => {
    await db.words.put(starterWords()[0]);
    const shared = row(4000);
    await db.studyTime.put(shared);
    await engine().connect(true);
    // Offline: this device keeps studying under the old generation…
    await db.studyTime.put({ ...shared, durationMs: 9000 });
    await db.studyTime.put(row(2000));
    // …while another device resets study time.
    const fresh = row(500);
    remoteReplacement([fresh]);
    await engine().sync();
    expect(await db.studyTime.toArray()).toEqual([fresh]);
    expect(generationOf(await createBackup())).toBe(generationOf(remote.snapshot!));
    const revision = remote.revision;
    await engine().sync();
    expect(remote.revision).toBe(revision);
    expect(remote.snapshot!.studyTime).toEqual([fresh]);
  });

  it('a local reset is published without merging the server’s older ledger back', async () => {
    await db.words.put(starterWords()[0]);
    await db.studyTime.put(row(4000));
    await engine().connect(true);
    // Another device keeps adding old-generation time (time is not library content).
    remote.snapshot!.studyTime.push(row(3000));
    remote.revision++;
    await localReset();
    const after = row(1000);
    await db.studyTime.put(after);
    await engine().sync();
    expect(await db.studyTime.toArray()).toEqual([after]);
    await engine().sync();
    expect(remote.snapshot!.studyTime).toEqual([after]);
    expect(generationOf(remote.snapshot!)).toBe(generationOf(await createBackup()));
  });

  it('repeated restores each replace the ledger; interrupted sync retries safely', async () => {
    await db.words.put(starterWords()[0]);
    const shared = row(4000);
    await db.studyTime.put(shared);
    await engine().connect(true);
    const file = await createBackup();
    await db.studyTime.put({ ...shared, durationMs: 8000 });
    await engine().sync();
    await restoreBackup(file);
    const first = generationOf(await createBackup());
    await restoreBackup(file);
    const second = generationOf(await createBackup());
    expect(first).not.toBeNull();
    expect(second).not.toBe(first);
    // The upload is interrupted before the server commits (lost acknowledgements are 4B.4).
    beforePush = async () => {
      beforePush = undefined;
      throw new Error('Network lost');
    };
    await expect(engine().sync()).rejects.toThrow('Network lost');
    await engine().sync();
    expect(remote.snapshot!.studyTime).toEqual([shared]);
    expect(generationOf(remote.snapshot!)).toBe(second);
    expect(await db.studyTime.toArray()).toEqual([shared]);
  });

  it('concurrent resets conflict; each choice keeps one whole ledger and both stay recoverable', async () => {
    await db.words.put(starterWords()[0]);
    await db.studyTime.put(row(4000));
    await engine().connect(true);
    const phone = row(3000);
    remoteReplacement([phone]);
    await localReset();
    const desk = row(1000);
    await db.studyTime.put(desk);
    await expect(engine().sync()).rejects.toThrow('Conflicting offline changes');
    const copies = await db.deviceState.filter((r) => r.key.startsWith('sync-recovery-')).toArray();
    expect(copies.map((r) => (r.value as { snapshot: Backup }).snapshot.studyTime)).toEqual(
      expect.arrayContaining([[desk], [phone]]),
    );
    const phoneGeneration = generationOf(remote.snapshot!);
    const deskGeneration = generationOf(await createBackup());
    await engine().resolve('local');
    const published = generationOf(remote.snapshot!);
    expect(published).not.toBe(phoneGeneration);
    expect(published).not.toBe(deskGeneration);
    expect(remote.snapshot!.studyTime).toEqual([desk]);
    expect(await db.studyTime.toArray()).toEqual([desk]);
  });

  it('keeping the server’s replaced ledger drops this device’s ledger whole', async () => {
    await db.words.put(starterWords()[0]);
    await db.studyTime.put(row(4000));
    await engine().connect(true);
    const phone = row(3000);
    remoteReplacement([phone]);
    await db.words.update(starterWords()[0].id, { notes: 'Desktop edit' });
    await db.studyTime.put(row(1000));
    // An independent library edit plus a remote replacement is a genuine conflict.
    await expect(engine().sync()).rejects.toThrow('Conflicting offline changes');
    await engine().resolve('remote');
    expect(await db.studyTime.toArray()).toEqual([phone]);
    expect(generationOf(await createBackup())).toBe(generationOf(remote.snapshot!));
  });
});

it('reports a local edit during reconciliation as retryable and converges on the retry (A38)', async () => {
  const word = starterWords()[0];
  await db.words.put(word);
  await engine().connect(true);
  remote.snapshot!.studyTime.push({
    id: crypto.randomUUID(),
    exercise: 'reading',
    day: '2026-12-08',
    durationMs: 1000,
  });
  remote.revision++;
  await db.words.update(word.id, { notes: 'before pull' });
  afterPull = async () => {
    afterPull = undefined;
    await db.words.update(word.id, { notes: 'during pull' });
  };
  const error = await engine()
    .sync()
    .catch((e: unknown) => e);
  expect(error).toBeInstanceOf(RetryableSyncError);
  expect(error).toMatchObject({ kind: 'local-edit' });
  expect(await db.studyTime.count()).toBe(0);
  await engine().sync();
  await engine().sync();
  expect(remote.snapshot!.words[0].notes).toBe('during pull');
  expect(remote.snapshot!.studyTime).toHaveLength(1);
});

it('rechecks the account after a remote read and before any local write (A39)', async () => {
  await db.words.put(starterWords()[0]);
  await engine().connect(true);
  const before = await readSyncState();
  remote.snapshot!.words[0].notes = 'remote';
  remote.revision++;
  const switched = new SyncEngine(
    {
      ...transport,
      verify: async () => {
        throw new Error('Account changed during synchronization.');
      },
    },
    'owner',
  );
  await expect(switched.sync()).rejects.toThrow('Account changed');
  expect(await readSyncState()).toEqual(before);
  expect((await db.words.toArray())[0].notes).not.toBe('remote');
});

describe('lost acknowledgements (A39)', () => {
  const editNotes = (notes: string) => db.words.update(starterWords()[0].id, { notes });
  const connected = async () => {
    await db.words.put(starterWords()[0]);
    await engine().connect(true);
  };
  const recoveryCount = () =>
    db.deviceState.filter((r) => r.key.startsWith('sync-recovery-')).count();

  it('acknowledges exactly the sent content from the receipt, then uploads later edits', async () => {
    await connected();
    await editNotes('sent');
    loseAcknowledgement = true;
    await expect(engine().sync()).rejects.toThrow('Network lost after commit');
    expect(remote.snapshot!.words[0].notes).toBe('sent');
    // A later local edit before the retry (as after a reload) must not be acknowledged.
    await editNotes('later');
    await engine().sync();
    expect(remote.snapshot!.words[0].notes).toBe('later');
    expect(remote.revision).toBe(3);
    const state = await readSyncState();
    expect(state?.conflict).toBeUndefined();
    expect(state?.base).toBe(content(await createBackup()));
  });

  it('uses the receipt even after another device changed the server', async () => {
    await connected();
    await editNotes('sent');
    loseAcknowledgement = true;
    await expect(engine().sync()).rejects.toThrow();
    remote.snapshot!.words[0].notes = 'phone';
    remote.revision++;
    const copies = await recoveryCount();
    await engine().sync();
    // Without the receipt this was a false offline conflict; now the phone edit simply applies.
    expect((await readSyncState())?.conflict).toBeUndefined();
    expect((await db.words.toArray())[0].notes).toBe('phone');
    expect(await recoveryCount()).toBe(copies);
  });

  it('falls back to exact readback equality when the receipt expired', async () => {
    await connected();
    await editNotes('sent');
    loseAcknowledgement = true;
    await expect(engine().sync()).rejects.toThrow();
    receipts.clear();
    await editNotes('later');
    await engine().sync();
    expect((await readSyncState())?.conflict).toBeUndefined();
    expect(remote.snapshot!.words[0].notes).toBe('later');
    expect(remote.revision).toBe(3);
  });

  it('preserves an ambiguous expired upload as a conflict with both copies', async () => {
    await connected();
    await editNotes('sent');
    loseAcknowledgement = true;
    await expect(engine().sync()).rejects.toThrow();
    receipts.clear();
    remote.snapshot!.words[0].notes = 'phone';
    remote.revision++;
    await expect(engine().sync()).rejects.toThrow('Conflicting offline changes');
    const state = await readSyncState();
    expect(state?.conflict?.snapshot?.words[0].notes).toBe('phone');
    expect((await db.words.toArray())[0].notes).toBe('sent');
  });

  it('re-sends an upload that never committed under a new operation', async () => {
    await connected();
    await editNotes('sent');
    beforePush = async () => {
      beforePush = undefined;
      throw new Error('Network lost before commit');
    };
    await expect(engine().sync()).rejects.toThrow('before commit');
    expect(remote.revision).toBe(1);
    await engine().sync();
    expect(remote.snapshot!.words[0].notes).toBe('sent');
    expect(receipts.size).toBe(1);
    expect(await db.deviceState.get('sync-pending-write')).toBeUndefined();
  });

  it('keeps a committed upload pending across an account switch and recovers it later', async () => {
    await connected();
    await editNotes('sent');
    let switched = false;
    const guarded = new SyncEngine(
      {
        ...transport,
        push: async (...args) => {
          const revision = await transport.push(...args);
          switched = true; // Another account signs in while the response is in flight.
          return revision;
        },
        verify: async () => {
          if (switched) throw new Error('Account changed during synchronization.');
        },
      },
      'owner',
    );
    await expect(guarded.sync()).rejects.toThrow('Account changed');
    expect((await readSyncState())?.revision).toBe(1);
    expect(await db.deviceState.get('sync-pending-write')).toBeDefined();
    await engine().sync();
    expect((await readSyncState())?.revision).toBe(2);
    expect(await db.deviceState.get('sync-pending-write')).toBeUndefined();
    expect(remote.revision).toBe(2);
  });

  it('never applies another account’s pending write', async () => {
    await connected();
    await editNotes('mine');
    await db.deviceState.put({
      key: 'sync-pending-write',
      value: { owner: 'someone-else', id: 'x', hash: 'y', revision: 1, content: 'forged' },
    });
    await engine().sync();
    expect(remote.snapshot!.words[0].notes).toBe('mine');
    expect((await readSyncState())?.base).toBe(content(await createBackup()));
  });
});
