import { packJson, unpackJson, type Packed } from '../backup/packed';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { freshGeneration, generationOf, GENERATION_KEY } from '../study/generation';
import { localDay, sumStudyTime, type StudyTime } from '../study/ledger';
import { db, initialize, deleteWord, KotobaDB } from '../db/database';
import { localChangeMarker } from '../db/changes';
import { starterWords } from '../domain/starter';
import { createBackup, type Backup } from '../backup/snapshot';
import { restoreBackup } from '../backup/restore';
import {
  useLocalReader,
  SyncEngine,
  hasPendingChanges,
  readSyncState,
  type AcknowledgedBase,
  type Transport,
} from './engine';
import { wholeRead } from './localReader';
import { RetryableSyncError } from './errors';
import {
  conflictSnapshot,
  MAX_RECOVERY_BYTES,
  MAX_RECOVERY_COPIES,
  pinnedRecovery,
  RECOVERY_PREFIX,
  RecoveryCapacityError,
  recoveryCopies as storedCopies,
  recoverySnapshot,
  removableRecovery,
  removeRecovery,
  saveRecovery,
} from './recovery';
import {
  assertSnapshot,
  contentOfTables,
  canonical,
  checkedSnapshot,
  content,
  snapshotDelta,
  portable,
  rowId,
  MAX_SYNC_BYTES,
} from './snapshot';
import { startSession, submitAnswer } from '../practice/engine';
import { defaultConfig } from '../domain/models';
import { attempt } from '../test-fixtures';
import { undoAnswer } from '../practice/undo';
import { recentPacks } from '../guided/activity';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const recoveryCopies = async (owner: string) =>
  Promise.all(
    (await storedCopies(owner)).map(async (copy) => ({
      ...copy,
      snapshot: (await recoverySnapshot(copy.key))!,
    })),
  );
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
    // Mirrors the server: the receipt is bound to the hash of the exact payload received (A39).
    const hash = createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
    await operation?.record(hash);
    const receipt = operation && receipts.get(operation.id);
    if (receipt) {
      if (receipt.hash !== hash) throw new Error('Operation ID reused');
      return receipt.revision;
    }
    if (revision !== remote.revision) throw new Error('Revision conflict');
    // Mirrors the format-13 server rule: the engine names the generation it replaces (A37).
    if (remote.snapshot && generation !== generationOf(remote.snapshot))
      throw new Error('Unexpected study-time generation');
    await beforePush?.();
    remote = { revision: revision + 1, snapshot: structuredClone(snapshot) };
    if (operation) receipts.set(operation.id, { revision: remote.revision, hash });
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
it('preserves canonical field order, escaping, optional tables and acknowledgements across yields', async () => {
  expect(canonical({ 2: 'two', 10: 'ten', 'a"b': [null, { ignored: undefined }] })).toBe(
    '{"10":"ten","2":"two","a\\"b":[null,{}]}',
  );
  const snapshot = await createBackup();
  snapshot.words = starterWords();
  snapshot.attempts = Array.from({ length: 200 }, (_, i) => attempt(i));
  snapshot.studyTime = [{ id: 'day', day: '2026-12-01', exercise: 'ja-en-type', durationMs: 3456 }];
  const expected = content(snapshot);
  // The background reader joins rows it serialized earlier (v0.17.6): the same bytes.
  const joined = (rows: unknown[]) => rows.map(canonical).join(',');
  expect(
    contentOfTables(snapshot, {
      words: joined([...snapshot.words].sort((a, b) => (a.id < b.id ? -1 : 1))),
      attempts: joined([...snapshot.attempts].sort((a, b) => (a.id < b.id ? -1 : 1))),
      studyTime: joined(snapshot.studyTime),
      folders: joined(snapshot.folders),
      packs: joined(snapshot.packs),
    }),
  ).toBe(expected);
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
  const migrationCopies = () =>
    db.deviceState.filter((r) => r.key.startsWith('sync-recovery-migration')).count();
  await expect(engine().connect()).rejects.toThrow('Confirm the initial upload');
  // Unconfirmed attempts change nothing and add no recovery copy (v0.16.5).
  await expect(engine().connect()).rejects.toThrow('Confirm the initial upload');
  expect(remote.revision).toBe(0);
  expect(await migrationCopies()).toBe(0);
  await engine().connect(true);
  expect(await migrationCopies()).toBe(1);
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
    recentPacks(await db.packs.toArray(), [], new Map())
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
  const conflict = (await readSyncState())!.conflict!;
  // The conflict references its stored recovery copy instead of holding a second one (A16).
  expect(conflict.snapshot).toBeNull();
  expect((await conflictSnapshot(conflict))?.words[0].notes).toBe('phone');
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
  { timeout: 30000 },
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
    expect(b.version).toBe(16);
    expect(generationOf(b)).toBeNull();
    expect(content(b)).toBe(content({ ...b, version: 12 }));
    // Adopting format 14 (D11) or 15 (D15) alone never invents pending edits or an offline conflict.
    expect(content(b)).toBe(content({ ...b, version: 13 }));
    expect(content(b)).toBe(content({ ...b, version: 14 }));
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
    const copies = await recoveryCopies('owner');
    expect(copies.map((copy) => copy.snapshot.studyTime)).toEqual(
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
  await db.words.update(word.id, { notes: 'before the read' });
  // Since v0.17.6 the account is asked first, so only an edit after the local read can collide.
  useLocalReader({
    read: async (base) => {
      const read = await wholeRead(base);
      useLocalReader({ read: wholeRead });
      await db.words.update(word.id, { notes: 'after the read' });
      return read;
    },
  });
  const error = await engine()
    .sync()
    .catch((e: unknown) => e);
  expect(error).toBeInstanceOf(RetryableSyncError);
  expect(error).toMatchObject({ kind: 'local-edit' });
  expect(await db.studyTime.count()).toBe(0);
  await engine().sync();
  await engine().sync();
  expect(remote.snapshot!.words[0].notes).toBe('after the read');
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
    expect((await conflictSnapshot(state!.conflict!))?.words[0].notes).toBe('phone');
    expect((await db.words.toArray())[0].notes).toBe('sent');
  });

  it('never acknowledges from a receipt bound to another payload or revision', async () => {
    for (const tamper of [
      (r: { revision: number; hash: string }) => ({ ...r, hash: '0'.repeat(64) }),
      (r: { revision: number; hash: string }) => ({ ...r, revision: r.revision + 1 }),
    ]) {
      await db.deviceState.clear();
      remote = { revision: 0, snapshot: null };
      receipts.clear();
      await connected();
      await editNotes('sent');
      loseAcknowledgement = true;
      await expect(engine().sync()).rejects.toThrow();
      for (const [id, receipt] of receipts) receipts.set(id, tamper(receipt));
      remote.snapshot!.words[0].notes = 'phone';
      remote.revision++;
      // Without a matching receipt the upload is ambiguous, so both versions are preserved.
      await expect(engine().sync()).rejects.toThrow('Conflicting offline changes');
      expect((await db.words.toArray())[0].notes).toBe('sent');
    }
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

describe('idle synchronization (A15)', () => {
  const createBackupWord = async () => (await createBackup()).words[0];
  const connected = async () => {
    await db.words.put(starterWords()[0]);
    await engine().connect(true);
    await engine().sync();
  };
  it('an idle cycle reads and serializes no local data, and detects every later edit', async () => {
    await connected();
    const reads = vi.spyOn(db.attempts, 'toArray');
    await engine().sync();
    expect(await hasPendingChanges((await readSyncState())!)).toBe(false);
    expect(reads).not.toHaveBeenCalled();
    await db.words.update(starterWords()[0].id, { notes: 'edited' });
    expect(await hasPendingChanges((await readSyncState())!)).toBe(true);
    await engine().sync();
    expect(remote.snapshot!.words[0].notes).toBe('edited');
    reads.mockRestore();
  });
  it('detects a change committed through another connection (another tab) and a reopened database', async () => {
    await connected();
    const other = new KotobaDB();
    await other.words.update(starterWords()[0].id, { notes: 'other tab' });
    other.close();
    await engine().sync();
    expect(remote.snapshot!.words[0].notes).toBe('other tab');
    const word = await createBackupWord();
    db.close();
    // Written without Dexie while this connection was closed, so no notification reached it.
    const raw = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('kotoba');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const tx = raw.transaction('words', 'readwrite');
    tx.objectStore('words').put({ ...word, notes: 'while closed' });
    await new Promise((resolve) => (tx.oncomplete = resolve));
    raw.close();
    await db.open();
    await engine().sync();
    expect(remote.snapshot!.words[0].notes).toBe('while closed');
  });
  it('an explicit Sync now, and any cycle after five minutes, reads the complete library', async () => {
    await connected();
    const word = await createBackupWord();
    // A write no notification reports (only possible outside the application).
    const unreported = async (notes: string) => {
      const raw = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('kotoba');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const tx = raw.transaction('words', 'readwrite');
      tx.objectStore('words').put({ ...word, notes });
      await new Promise((resolve) => (tx.oncomplete = resolve));
      raw.close();
    };
    await unreported('explicit');
    await engine().sync();
    expect(remote.snapshot!.words[0].notes).not.toBe('explicit');
    await engine().sync(true);
    expect(remote.snapshot!.words[0].notes).toBe('explicit');
    await unreported('later');
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 5 * 60_000 + 1);
    await engine().sync();
    clock.mockRestore();
    expect(remote.snapshot!.words[0].notes).toBe('later');
  });
  it('advances the marker when a write is requested, before it commits', async () => {
    const before = localChangeMarker();
    await db.transaction('rw', db.words, async () => {
      await db.words.put(starterWords()[0]);
      expect(localChangeMarker()).toBeGreaterThan(before);
    });
  });
  it('still applies a remote change when the local library is idle', async () => {
    await connected();
    remote.snapshot!.words[0].notes = 'phone';
    remote.revision++;
    await engine().sync();
    expect((await db.words.toArray())[0].notes).toBe('phone');
  });
  it('validates an unchecked snapshot every time and copies checked ones independently', async () => {
    const checked = checkedSnapshot(await createBackup());
    const copy = checkedSnapshot(checked);
    copy.words.push(starterWords()[0]);
    expect(checked.words).toHaveLength(0);
    expect(() => assertSnapshot(checked)).not.toThrow();
    const tampered = structuredClone(checked) as unknown as { words: unknown };
    tampered.words = 'invalid';
    expect(() => assertSnapshot(tampered as unknown as Backup)).toThrow();
  });
});

describe('recovery retention (A16)', () => {
  const copies = () => db.deviceState.filter((r) => r.key.startsWith(RECOVERY_PREFIX)).toArray();
  const conflictOnce = async (local: string, phone: string) => {
    await db.words.update(starterWords()[0].id, { notes: local });
    remote.snapshot!.words[0].notes = phone;
    remote.revision++;
    await expect(engine().sync()).rejects.toThrow('Conflicting offline changes');
  };
  const library = (notes: string) => {
    const b = structuredClone(remote.snapshot!);
    b.words[0].notes = notes;
    return b;
  };
  beforeEach(async () => {
    await db.words.put(starterWords()[0]);
    await engine().connect(true);
  });

  it('stores each distinct library once; a conflict references its stored copy', async () => {
    await conflictOnce('desk', 'phone');
    expect(await copies()).toHaveLength(3); // migration, desk, phone
    const state = (await readSyncState())!;
    expect(state.conflict!.snapshot).toBeNull();
    expect((await conflictSnapshot(state.conflict!))!.words[0].notes).toBe('phone');
    // Resolving re-saves the same pair: equivalent snapshots are not stored again.
    await engine().resolve('remote');
    expect(await copies()).toHaveLength(3);
    await conflictOnce('desk', 'phone 2');
    expect(await copies()).toHaveLength(4);
  });

  it('describes and deduplicates copies saved by older builds; keeps a legacy inline conflict readable', async () => {
    const legacy = library('legacy');
    for (const id of [
      '00000000-0000-4000-8000-000000000001',
      '00000000-0000-4000-8000-000000000002',
    ])
      await db.deviceState.put({
        key: `${RECOVERY_PREFIX}local-conflict-${id}`,
        value: { owner: 'owner', snapshot: { ...legacy, exportedAt: id } },
      });
    await db.deviceState.put({
      key: `${RECOVERY_PREFIX}local-conflict-foreign`,
      value: { owner: 'other', snapshot: legacy },
    });
    const described = await recoveryCopies('owner');
    expect(described.filter((c) => c.label === 'local-conflict')).toHaveLength(2);
    expect(described.every((c) => c.hash.length === 64 && c.bytes > 0)).toBe(true);
    await conflictOnce('desk', 'phone');
    const own = (await recoveryCopies('owner')).filter(
      (c) => c.snapshot.words[0].notes === 'legacy',
    );
    expect(own).toHaveLength(1); // exact duplicate removed automatically
    expect(await db.deviceState.get(`${RECOVERY_PREFIX}local-conflict-foreign`)).toBeDefined();
    expect(await conflictSnapshot({ snapshot: legacy })).toBe(legacy);
  });

  it('pins the latest pair and the open conflict copy; removes only reviewed, unpinned copies', async () => {
    await conflictOnce('desk 1', 'phone 1');
    await engine().resolve('remote');
    await conflictOnce('desk 2', 'phone 2');
    const removed = new Set((await removableRecovery('owner')).map((copy) => copy.key));
    const removable = (await recoveryCopies('owner')).filter((copy) => removed.has(copy.key));
    // migration plus the first pair; the open conflict pair stays pinned.
    expect(removable.map((c) => c.snapshot.words[0].notes ?? '').sort()).toEqual([
      '',
      'desk 1',
      'phone 1',
    ]);
    const pinned = await pinnedRecovery('owner');
    expect(pinned.size).toBe(2);
    await removeRecovery('owner', [...removable.map((c) => c.key), ...pinned]);
    const left = await recoveryCopies('owner');
    expect(left.map((c) => c.snapshot.words[0].notes).sort()).toEqual(['desk 2', 'phone 2']);
    await engine().resolve('local');
    expect(remote.snapshot!.words[0].notes).toBe('desk 2');
  });

  it('pauses before a conflict or a destructive resolution when copies are full', async () => {
    await db.deviceState.put({
      key: `${RECOVERY_PREFIX}migration-large`,
      value: {
        owner: 'owner',
        snapshot: library('large'),
        hash: 'f'.repeat(64),
        bytes: MAX_RECOVERY_BYTES - 1000,
        savedAt: '2026-01-01T00:00:00.000Z',
      },
    });
    // A copy measured before v0.16.5 gains its content hash once; its recorded size stays.
    await recoveryCopies('owner');
    const before = await copies();
    const state = await readSyncState();
    await db.words.update(starterWords()[0].id, { notes: 'desk' });
    remote.snapshot!.words[0].notes = 'phone';
    remote.revision++;
    await expect(engine().sync()).rejects.toThrow(RecoveryCapacityError);
    expect(await copies()).toEqual(before);
    expect(await readSyncState()).toEqual(state);
    expect((await db.words.toArray())[0].notes).toBe('desk');
    // After the learner removes the old copy, the conflict is preserved as usual.
    await removeRecovery('owner', [`${RECOVERY_PREFIX}migration-large`]);
    await expect(engine().sync()).rejects.toThrow('Conflicting offline changes');
  });

  it('limits distinct copies to eight and keeps everything when storage fails', async () => {
    for (let i = 0; i < MAX_RECOVERY_COPIES - 1; i++)
      await saveRecovery('owner', [{ label: 'migration', snapshot: library(`old ${i}`) }]);
    expect(await copies()).toHaveLength(MAX_RECOVERY_COPIES);
    await expect(
      saveRecovery('owner', [{ label: 'migration', snapshot: library('ninth') }]),
    ).rejects.toThrow(RecoveryCapacityError);
    // Saving an already stored library needs no space.
    await saveRecovery('owner', [{ label: 'migration', snapshot: library('old 0') }]);
    await removeRecovery('owner', [(await removableRecovery('owner'))[0].key]);
    const before = await copies();
    const pins = await db.deviceState.get('sync-pinned-recovery');
    const original = db.deviceState.put.bind(db.deviceState);
    const put = vi
      .spyOn(db.deviceState, 'put')
      .mockImplementation((row) =>
        row.key.startsWith(RECOVERY_PREFIX)
          ? (Promise.reject(new DOMException('Quota exceeded', 'QuotaExceededError')) as never)
          : original(row),
      );
    await db.words.update(starterWords()[0].id, { notes: 'desk' });
    remote.snapshot!.words[0].notes = 'phone';
    remote.revision++;
    await expect(engine().sync()).rejects.toThrow('Quota exceeded');
    put.mockRestore();
    expect(await copies()).toEqual(before);
    expect(await db.deviceState.get('sync-pinned-recovery')).toEqual(pins);
    expect((await readSyncState())?.conflict).toBeUndefined();
  });
});

describe('the acknowledged base survives a reload (AUD-02)', () => {
  /** Applies a delta the way the server does: rows replaced or removed by identity. */
  function applyDelta(stored: Backup, delta: ReturnType<typeof snapshotDelta>) {
    const result = structuredClone(stored) as unknown as Record<string, unknown[]>;
    for (const [name, { upsert, remove }] of Object.entries(delta.tables)) {
      const ids = new Set([...remove, ...upsert.map(rowId)]);
      result[name] = [...(result[name] ?? []).filter((row) => !ids.has(rowId(row))), ...upsert];
    }
    return result as unknown as Backup;
  }
  let acknowledged: AcknowledgedBase | undefined;
  const recording: Transport = {
    ...transport,
    push: (revision, snapshot, generation, operation, base) => {
      acknowledged = base;
      return transport.push(revision, snapshot, generation, operation);
    },
  };

  it('a new engine passes the persisted base, which yields the exact server content', async () => {
    await db.words.bulkPut(starterWords().slice(0, 5));
    await engine().connect(true);
    const state = (await readSyncState())!;
    expect(state.baseVersion).toBe((await createBackup()).version);
    const before = structuredClone(remote.snapshot!);
    await db.words.update(starterWords()[0].id, { notes: 'after reload' });
    await new SyncEngine(recording, 'owner').sync();
    expect(acknowledged).toEqual({
      revision: state.revision,
      content: state.base,
      version: state.baseVersion,
    });
    const delta = snapshotDelta(JSON.parse(acknowledged!.content) as Backup, remote.snapshot!);
    expect(delta.tables.words.upsert).toHaveLength(1);
    expect(content(applyDelta(before, delta))).toBe(content(remote.snapshot!));
    expect((await readSyncState())!.baseVersion).toBe(remote.snapshot!.version);
  });

  it('a state saved before v0.14.5 sends one full upload and then records the version', async () => {
    await db.words.put(starterWords()[0]);
    await engine().connect(true);
    const { baseVersion: _version, ...legacy } = (await readSyncState())!;
    await db.deviceState.put({ key: 'sync-state', value: legacy });
    await db.words.update(starterWords()[0].id, { notes: 'edited' });
    await new SyncEngine(recording, 'owner').sync();
    expect(acknowledged?.version).toBeUndefined();
    expect((await readSyncState())!.baseVersion).toBe(remote.snapshot!.version);
  });

  it('a downloaded remote revision records its format version', async () => {
    await db.words.put(starterWords()[0]);
    await engine().connect(true);
    const changed = structuredClone(remote.snapshot!);
    changed.words[0].notes = 'remote';
    remote = { revision: remote.revision + 1, snapshot: changed };
    await engine().sync();
    const state = (await readSyncState())!;
    expect(state.revision).toBe(remote.revision);
    expect(state.baseVersion).toBe(changed.version);
  });
});

describe('daily study goal (v0.14.6)', () => {
  const today = () => localDay(Date.now());
  const todayTotal = async () =>
    sumStudyTime(await db.studyTime.where('day').equals(today()).toArray());

  it('a library without the preference keeps its acknowledged bytes and needs no upload', async () => {
    await db.words.put(starterWords()[0]);
    await engine().connect(true);
    expect(remote.snapshot?.settings[0].dailyGoal).toBeUndefined();
    const revision = remote.revision;
    await engine().sync();
    expect(remote.revision).toBe(revision);
    expect(await hasPendingChanges((await readSyncState())!)).toBe(false);
  });

  it('synchronizes the goal as an ordinary settings change in both directions', async () => {
    await db.words.put(starterWords()[0]);
    await engine().connect(true);
    await db.settings.update('user', { dailyGoal: { enabled: true, minutes: 35 } });
    await engine().sync();
    expect(remote.snapshot?.settings[0].dailyGoal).toEqual({ enabled: true, minutes: 35 });
    // Another device turns the goal off.
    remote.snapshot!.settings[0].dailyGoal = { enabled: false, minutes: 35 };
    remote.revision++;
    await engine().sync();
    expect((await db.settings.get('user'))?.dailyGoal).toEqual({ enabled: false, minutes: 35 });
  });

  it("merges another device's study time into today's total exactly once", async () => {
    await db.words.put(starterWords()[0]);
    const mine = {
      id: crypto.randomUUID(),
      exercise: 'matching',
      day: today(),
      durationMs: 6 * 60_000,
    } as const;
    await db.studyTime.put(mine);
    await engine().connect(true);
    const phone = {
      ...mine,
      id: crypto.randomUUID(),
      exercise: 'reading' as const,
      durationMs: 9 * 60_000,
    };
    remote.snapshot!.studyTime.push(phone);
    remote.revision++;
    await engine().sync();
    expect(await todayTotal()).toBe(15 * 60_000);
    // Repeated cycles and a later checkpoint of the same row never add it twice.
    await engine().sync();
    await engine().sync();
    expect(await todayTotal()).toBe(15 * 60_000);
    remote.snapshot!.studyTime = remote.snapshot!.studyTime.map((row) =>
      row.id === phone.id ? { ...row, durationMs: 10 * 60_000 } : row,
    );
    remote.revision++;
    await engine().sync();
    expect(await todayTotal()).toBe(16 * 60_000);
    expect(await db.studyTime.count()).toBe(2);
  });
});

describe('pack questions per session (D34, v0.16.4)', () => {
  const learning = (questionCount?: number) => ({
    version: 1 as const,
    packId: starterWords()[0].packIds[0],
    preferences: {
      groupSize: 10 as const,
      objective: 'balanced' as const,
      retrieval: 'mixed' as const,
      includePrevious: true,
      ...(questionCount === undefined ? {} : { questionCount }),
    },
    completedCollection: false,
    packDeleted: false,
    deletedVocabularyIds: [],
    groups: [],
  });

  it('a pack without the preference keeps its acknowledged bytes and needs no upload', async () => {
    await db.words.put(starterWords()[0]);
    await db.packLearning.put(learning());
    await engine().connect(true);
    expect('questionCount' in remote.snapshot!.packLearning[0].preferences).toBe(false);
    const revision = remote.revision;
    await engine().sync();
    expect(remote.revision).toBe(revision);
    expect(await hasPendingChanges((await readSyncState())!)).toBe(false);
  });

  it('synchronizes the count between devices with the other preferences intact', async () => {
    await db.words.put(starterWords()[0]);
    await db.packLearning.put(learning());
    await engine().connect(true);
    await db.packLearning.put(learning(25));
    await engine().sync();
    expect(remote.snapshot!.packLearning[0].preferences.questionCount).toBe(25);
    // The other device changes it.
    remote.snapshot!.packLearning[0].preferences.questionCount = 40;
    remote.revision++;
    await engine().sync();
    expect((await db.packLearning.get(starterWords()[0].packIds[0]))?.preferences).toEqual(
      learning(40).preferences,
    );
    // An older client that strips the field uploads the pack without it: this device reads 10.
    delete remote.snapshot!.packLearning[0].preferences.questionCount;
    remote.revision++;
    await engine().sync();
    expect((await db.packLearning.get(starterWords()[0].packIds[0]))?.preferences).toEqual(
      learning().preferences,
    );
    const revision = remote.revision;
    await engine().sync();
    expect(remote.revision).toBe(revision);
  });
});

describe('recovery copy growth (v0.16.5)', () => {
  const owner = 'owner';
  it('stores one copy for the same library in another order, format or export time', async () => {
    await db.words.bulkPut(starterWords().slice(0, 3));
    const library = await createBackup();
    const reordered = { ...structuredClone(library), words: [...library.words].reverse() };
    const later = { ...structuredClone(library), exportedAt: '2030-01-01T00:00:00.000Z' };
    const older = { ...structuredClone(library), version: 15 as const };
    for (const snapshot of [library, reordered, later, older])
      await saveRecovery(owner, [{ label: 'local-conflict', snapshot }]);
    expect(await recoveryCopies(owner)).toHaveLength(1);
  });

  it('measures older copies again without ever removing a pinned copy', async () => {
    await db.words.bulkPut(starterWords().slice(0, 2));
    const library = await createBackup();
    // Two copies of one library saved by an earlier version under raw-byte hashes.
    for (const [key, snapshot] of [
      [`${RECOVERY_PREFIX}local-conflict-a`, library],
      [`${RECOVERY_PREFIX}remote-conflict-b`, { ...library, exportedAt: 'x' }],
    ] as const)
      await db.deviceState.put({
        key,
        value: { owner, snapshot, hash: key, bytes: 100, savedAt: '2026-01-01T00:00:00.000Z' },
      });
    await db.deviceState.put({
      key: 'sync-pinned-recovery',
      value: { owner, remote: `${RECOVERY_PREFIX}remote-conflict-b` },
    });
    await db.words.put({ ...starterWords()[2] });
    await saveRecovery(owner, [{ label: 'local-conflict', snapshot: await createBackup() }]);
    const keys = (await recoveryCopies(owner)).map((copy) => copy.key);
    expect(keys).toContain(`${RECOVERY_PREFIX}remote-conflict-b`);
    expect(keys).not.toContain(`${RECOVERY_PREFIX}local-conflict-a`);
    expect(keys).toHaveLength(2);
  });

  it('connecting a device that already holds the account library records no conflict', async () => {
    await db.words.bulkPut(starterWords().slice(0, 3));
    await engine().connect(true);
    // The same library on a device whose connection was lost (for example a reinstall).
    await db.deviceState.clear();
    await engine().connect();
    const state = await readSyncState();
    expect(state?.conflict).toBeUndefined();
    expect(state?.revision).toBe(remote.revision);
    expect(await recoveryCopies(owner)).toHaveLength(1);
  });

  it('marks a copy synchronized only when it equals this device and the acknowledged library', async () => {
    const { recoveryReview } = await import('./recovery');
    await db.words.bulkPut(starterWords().slice(0, 2));
    await engine().connect(true);
    const synced = await createBackup();
    await saveRecovery(owner, [{ label: 'local-conflict', snapshot: synced }]);
    await db.words.put({ ...starterWords()[0], notes: 'only on this device' });
    await saveRecovery(owner, [{ label: 'local-conflict', snapshot: await createBackup() }]);
    const base = (await readSyncState())!.base;
    const localNow = content(await createBackup());
    // With a pending local change nothing is provably on both sides.
    expect((await recoveryReview(owner, localNow, base)).some((c) => c.synchronized)).toBe(false);
    await engine().sync();
    const review = await recoveryReview(
      owner,
      content(await createBackup()),
      (await readSyncState())!.base,
    );
    expect(review.filter((copy) => copy.synchronized)).toHaveLength(1);
    expect(review.find((copy) => copy.synchronized)!.kept).toBe(true);
    expect(review.filter((copy) => !copy.kept)).toHaveLength(review.length - 1);
  });
});

describe('rotation of settled recovery copies (v0.17.0, decision 42)', () => {
  const word = { ...starterWords()[0], packIds: [] };
  /** One conflict resolved with this device's version, then synchronized. */
  async function conflict(i: number) {
    await db.words.update(word.id, { notes: `local ${i}` });
    remote.snapshot!.words[0].notes = `phone ${i}`;
    remote.revision++;
    await expect(engine().sync()).rejects.toThrow('Conflicting offline');
  }
  async function settle(i: number) {
    await conflict(i);
    await engine().resolve('local');
  }
  const labels = async () => (await recoveryCopies('owner')).map((copy) => copy.label);
  beforeEach(async () => {
    await db.words.put(word);
    await engine().connect(true);
  });

  it('ten resolved conflicts never fill the storage; the newest pair and the first copy stay', async () => {
    for (let i = 0; i < 10; i++) await settle(i);
    const copies = await recoveryCopies('owner');
    expect(copies.length).toBeLessThanOrEqual(MAX_RECOVERY_COPIES);
    expect(copies[0].label).toBe('migration');
    const notes = copies.map((copy) => copy.snapshot.words[0].notes);
    expect(notes).toEqual(expect.arrayContaining(['local 9', 'phone 9']));
    expect(notes).not.toContain('phone 0');
  });

  it('keeps every copy of an open conflict and of unsynced work, however full', async () => {
    for (let i = 0; i < 3; i++) await settle(i);
    await conflict(3);
    // A second change of the account replaces the open conflict's remote copy, not its history.
    const open = await pinnedRecovery('owner');
    for (const key of open) expect(await db.deviceState.get(key)).toBeDefined();
    const outstanding = (await recoveryCopies('owner')).filter((copy) => !copy.resolvedAt);
    expect(outstanding.map((copy) => copy.snapshot.words[0].notes)).toEqual(
      expect.arrayContaining(['local 3', 'phone 3']),
    );
    expect(outstanding.length).toBeGreaterThanOrEqual(2);
  });

  it('removes nothing when a protected copy fails verification, and pauses instead', async () => {
    for (let i = 0; i < 3; i++) await settle(i);
    await engine().sync(true);
    const [key] = await pinnedRecovery('owner');
    const row = (await db.deviceState.get(key))!;
    const value = row.value as { packed: Packed };
    value.packed = await packJson({ ...(await unpackJson<Backup>(value.packed)), words: [] });
    await db.deviceState.put(row);
    const before = await labels();
    await db.words.update(word.id, { notes: 'more' });
    const entries = Array.from({ length: 4 }, (_, i) => {
      const snapshot = structuredClone(remote.snapshot!);
      snapshot.words[0].notes = `new ${i}`;
      return { label: 'local-conflict' as const, snapshot };
    });
    await expect(saveRecovery('owner', entries)).rejects.toThrow(RecoveryCapacityError);
    expect(await labels()).toEqual(before);
  });

  it('never rotates copies the learner made room for by hand or a migration copy', async () => {
    const full = Array.from({ length: MAX_RECOVERY_COPIES - 1 }, (_, i) => {
      const snapshot = structuredClone(remote.snapshot!);
      snapshot.words[0].notes = `migration ${i}`;
      return { label: 'migration' as const, snapshot };
    });
    await saveRecovery('owner', full);
    await engine().sync(true);
    await db.words.update(word.id, { notes: 'local' });
    remote.snapshot!.words[0].notes = 'phone';
    remote.revision++;
    await expect(engine().sync()).rejects.toThrow(RecoveryCapacityError);
    expect((await labels()).every((label) => label === 'migration')).toBe(true);
    expect((await db.words.get(word.id))!.notes).toBe('local');
  });
});
