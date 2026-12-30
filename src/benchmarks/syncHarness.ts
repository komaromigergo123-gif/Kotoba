/**
 * Chromium synchronization benchmark (A15), driven by `scripts/measure-sync.mjs`. It runs the
 * real engine against real IndexedDB with an in-memory server that mirrors the transport's
 * revision-only reads, pull cache and delta uploads. Synthetic data only; never bundled into
 * the application.
 */
import { db, initialize } from '../db/database';
import { defaultConfig } from '../domain/models';
import { starterWords } from '../domain/starter';
import { startSession } from '../practice/engine';
import { createBackup, type Backup } from '../backup/snapshot';
import { restoreBackup } from '../backup/restore';
import { SyncEngine, hasPendingChanges, readSyncState, type Transport } from '../sync/engine';
import { checkedSnapshot, snapshotDelta } from '../sync/snapshot';
import { generationOf } from '../study/generation';
import { attempt } from '../test-fixtures';

const server: { revision: number; snapshot: Backup | null } = { revision: 0, snapshot: null };
const counters = { fullReads: 0, uploadedBytes: 0 };
function transport(): Transport {
  let pulled: { revision: number; snapshot: Backup } | undefined;
  return {
    async pull(fresh = false, knownRevision?: number) {
      if (!fresh && pulled?.revision === server.revision) return pulled;
      if (!fresh && knownRevision === server.revision)
        return { revision: knownRevision, snapshot: null };
      if (!server.snapshot) return { revision: 0, snapshot: null };
      counters.fullReads++;
      pulled = {
        revision: server.revision,
        snapshot: checkedSnapshot(structuredClone(server.snapshot)),
      };
      return pulled;
    },
    async push(revision, snapshot, generation) {
      if (revision !== server.revision) throw new Error('Revision conflict');
      const replace = generationOf(snapshot) !== generation;
      const payload =
        !replace && pulled?.revision === revision
          ? snapshotDelta(pulled.snapshot, snapshot)
          : snapshot;
      counters.uploadedBytes += JSON.stringify(payload).length;
      server.revision++;
      server.snapshot = snapshot;
      pulled = { revision: server.revision, snapshot };
      return server.revision;
    },
  };
}

async function populate(words: number, sessionsCount: number) {
  await db.delete();
  await db.open();
  await initialize();
  const word = { ...starterWords()[0], packIds: [] };
  await db.words.put(word);
  const template = await startSession({
    ...defaultConfig,
    adaptive: false,
    exercises: ['ja-en-type'],
    count: 1,
  });
  const base = await createBackup();
  const synthetic = Array.from({ length: words }, (_, i) => ({
    ...word,
    id: `synthetic-${i}`,
    notes: `合成 ${i}`,
  }));
  base.words.push(...synthetic);
  const sessions = Array.from({ length: sessionsCount }, (_, i) => ({
    ...template,
    id: `synthetic-session-${i}`,
    status: 'completed' as const,
    index: 99,
    planned: 100,
    questions: Array.from({ length: 100 }, (_, j) => {
      const target = synthetic[(i * 100 + j) % words];
      return {
        ...template.questions[0],
        id: `synthetic-question-${i * 100 + j}`,
        targets: [structuredClone(target)],
        prompt: target.japanese,
        expected: [...target.meanings],
      };
    }),
  }));
  base.sessions.push(...sessions);
  base.attempts.push(
    ...sessions.flatMap((s, i) =>
      s.questions.map((q, j) =>
        attempt(1_000_000 + i * 100 + j, {
          id: `synthetic-attempt-${i * 100 + j}`,
          sessionId: s.id,
          questionId: q.id,
          vocabularyId: q.targets[0].id,
          prompt: q.prompt,
          expected: q.expected,
          answer: q.expected[0],
        }),
      ),
    ),
  );
  const start = performance.now();
  await restoreBackup(base);
  return Math.round(performance.now() - start);
}

/** One background cycle as the service runs it: reconcile, then report pending changes. */
async function cycle(engine: SyncEngine) {
  const start = performance.now();
  let error = '';
  try {
    await engine.sync();
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  const state = await readSyncState();
  const pending = state ? await hasPendingChanges(state) : false;
  return { ms: Math.round(performance.now() - start), pending, error };
}
const editWord = (id: string, notes: string) => db.words.update(id, { notes });
const memory = () =>
  Math.round(
    ((performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ??
      0) /
      2 ** 20,
  );

export async function runSyncBenchmark(words = 5000, sessions = 500, repeats = 3) {
  const restoreMs = await populate(words, sessions);
  server.revision = 0;
  server.snapshot = null;
  let engine = new SyncEngine(transport(), 'owner');
  let start = performance.now();
  await engine.connect(true);
  const results: Record<string, unknown> = {
    restoreMs,
    connectMs: Math.round(performance.now() - start),
  };
  const series = async (name: string, prepare: (i: number) => Promise<void>, fresh = false) => {
    const runs = [];
    for (let i = 0; i < repeats; i++) {
      if (fresh) engine = new SyncEngine(transport(), 'owner');
      await prepare(i);
      const before = { ...counters };
      runs.push({
        ...(await cycle(engine)),
        fullReads: counters.fullReads - before.fullReads,
        uploadedBytes: counters.uploadedBytes - before.uploadedBytes,
        heapMiB: memory(),
      });
    }
    results[name] = runs;
  };
  await series('idle', async () => {});
  await series('timeOnly', async (i) => {
    await db.studyTime.put({
      id: crypto.randomUUID(),
      day: '2026-12-08',
      exercise: 'ja-en-type',
      durationMs: 1000 + i,
    });
  });
  await series('warmDirty', (i) => editWord('synthetic-1', `warm ${i}`).then(() => {}));
  await series('coldIdle', async () => {}, true);
  await series('coldDirty', (i) => editWord('synthetic-2', `cold ${i}`).then(() => {}), true);
  await series('apply', async (i) => {
    const next = structuredClone(server.snapshot!);
    next.words.find((w) => w.id === 'synthetic-3')!.notes = `remote ${i}`;
    server.snapshot = next;
    server.revision++;
  });
  // Conflict: independent edits on both sides; then the learner keeps the remote version.
  await editWord('synthetic-4', 'local conflict');
  const next = structuredClone(server.snapshot!);
  next.words.find((w) => w.id === 'synthetic-5')!.notes = 'remote conflict';
  server.snapshot = next;
  server.revision++;
  results.conflict = await cycle(engine);
  start = performance.now();
  await engine.resolve('remote').catch((e) => (results.resolveError = String(e)));
  results.resolveMs = Math.round(performance.now() - start);
  results.recoveryCopies = await db.deviceState
    .filter((r) => r.key.startsWith('sync-recovery-'))
    .count();
  results.words = await db.words.count();
  results.attempts = await db.attempts.count();
  return results;
}
(window as unknown as { runSyncBenchmark: typeof runSyncBenchmark }).runSyncBenchmark =
  runSyncBenchmark;
