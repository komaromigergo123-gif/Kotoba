/**
 * Opt-in hosted verification of the format-16 protocol (Phase 5C, D11, D15). Runs the real transport and
 * engine against a NON-PRODUCTION Supabase project that has every migration applied, with
 * separate synthetic test accounts. Never point it at the production project or a real account.
 *
 *   KOTOBA_HOSTED_SYNC=1 NODE_USE_ENV_PROXY=1 \
 *   VITE_SUPABASE_URL=https://<test-ref>.supabase.co VITE_SUPABASE_PUBLISHABLE_KEY=<public key> \
 *   KOTOBA_HOSTED_ACCOUNTS=<file with {"a":{email,password},"b":{…},"c":{…}}> \
 *   npx vitest run src/sync/hosted.test.ts
 *
 * Account a and b must be empty. Account c must hold a format-13, format-14 or format-15 library written by v0.14.0–v0.14.6
 * (TESTING.md). KOTOBA_HOSTED_LARGE=<words> (1 = 5,000) adds a full-upload request-limit run on b with
 * ten attempts per word. On the Free compute size with the default 8 s statement timeout the
 * upload fails above roughly 1,000–2,000 words (A45); a 5,000-word upload can restart the database.
 */
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { db, initialize } from '../db/database';
import { starterWords } from '../domain/starter';
import { defaultConfig, ISOLATED_SESSION_PREFIX, type Session } from '../domain/models';
import { registry, seeded } from '../practice/exercises';
import { expiredExamAcrossDevices, sectionedExamAcrossDevices } from './examSyncScenario';
import { startSession } from '../practice/engine';
import { createBackup, type Backup } from '../backup/snapshot';
import { freshGeneration, generationOf, GENERATION_KEY } from '../study/generation';
import { attempt } from '../test-fixtures';
import { cloud, cloudConfig } from './client';
import { createTransport } from './transport';
import { SyncEngine, readSyncState, type Transport } from './engine';
import { recoveryCopies } from './recovery';
import { content, snapshotDelta } from './snapshot';

const enabled = !!process.env.KOTOBA_HOSTED_SYNC;
type Account = { email: string; password: string };
const accounts: Record<'a' | 'b' | 'c', Account> = enabled
  ? JSON.parse(readFileSync(process.env.KOTOBA_HOSTED_ACCOUNTS!, 'utf8'))
  : ({} as never);
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
const words = () => starterWords().map((w) => ({ ...w, packIds: [] }));

let owner = '';
let token = '';
async function signIn(name: keyof typeof accounts) {
  const { data, error } = await cloud!.auth.signInWithPassword(accounts[name]);
  if (error) throw error;
  owner = data.user.id;
  token = data.session.access_token;
}
async function freshDevice() {
  db.close();
  await db.delete();
  await db.open();
  await initialize();
}
/** Raw REST call as the anonymous client, or as the signed-in account with `auth`. */
async function rest(path: string, init: RequestInit = {}, auth = true) {
  const response = await fetch(`${cloudConfig.url}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: cloudConfig.key!,
      'Content-Type': 'application/json',
      ...(auth ? { Authorization: `Bearer ${token}` } : {}),
      ...init.headers,
    },
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}
/** A direct write in format 16 (or 13/14/15 with `version`), as another device or client would send it. */
const save = (
  expected_revision: number,
  payload_text: string,
  options: {
    generation?: string | null;
    replace?: boolean;
    id?: string | null;
    hash?: string | null;
    version?: 13 | 14 | 15 | 16;
  } = {},
) =>
  rest(`rpc/save_learning_snapshot_v${options.version ?? 16}`, {
    method: 'POST',
    body: JSON.stringify({
      expected_revision,
      payload_text,
      expected_generation: options.generation ?? null,
      replace_generation: options.replace ?? false,
      operation_id: options.id ?? null,
      content_hash: options.hash === undefined ? sha256(payload_text) : options.hash,
    }),
  });
async function stored() {
  const { body } = await rest('learning_snapshots?select=revision,snapshot');
  return body[0] as { revision: number; snapshot: Backup } | undefined;
}
/** Records every hash the transport binds to a dispatched payload. */
function observed(transport: Transport, hashes: string[]): Transport {
  return {
    ...transport,
    push: (revision, snapshot, generation, operation, acknowledged) =>
      transport.push(
        revision,
        snapshot,
        generation,
        operation && {
          id: operation.id,
          record: async (hash) => {
            hashes.push(hash);
            await operation.record(hash);
          },
        },
        acknowledged,
      ),
  };
}

describe.skipIf(!enabled).sequential('hosted format-16 synchronization (non-production)', () => {
  beforeAll(async () => {
    // Hosted round trips take seconds through a proxy; the 5 s default is too short (V76).
    vi.setConfig({ testTimeout: 30_000 });
    expect(cloudConfig.url).not.toMatch(/ddfgdgldzannrpppetly/); // never the production project
    await freshDevice();
    await signIn('a');
  });

  it('denies anonymous access, direct table writes and other owners’ rows', async () => {
    expect(await stored()).toBeUndefined();
    const anonRead = await rest('learning_snapshots?select=revision', {}, false);
    expect(anonRead.status === 401 || (anonRead.status === 200 && anonRead.body.length === 0)).toBe(
      true,
    );
    const anonWrite = await rest(
      'rpc/save_learning_snapshot_v16',
      { method: 'POST', body: JSON.stringify({ expected_revision: 0, payload_text: '{}' }) },
      false,
    );
    expect([401, 403, 404]).toContain(anonWrite.status);
    const row = { user_id: owner, revision: 1, snapshot: {} };
    for (const [table, body] of [
      ['learning_snapshots', row],
      ['learning_snapshot_receipts', { user_id: owner, operation_id: crypto.randomUUID() }],
    ] as const) {
      const insert = await rest(table, { method: 'POST', body: JSON.stringify(body) });
      expect([401, 403]).toContain(insert.status);
      expect(insert.body.code).toBe('42501');
    }
    const patch = await rest(`learning_snapshots?user_id=eq.${owner}`, {
      method: 'PATCH',
      body: JSON.stringify({ revision: 99 }),
    });
    expect([401, 403]).toContain(patch.status);
  });

  const hashes: string[] = [];
  let engine: SyncEngine;
  it('connects with a format-16 full upload confirmed by readback', async () => {
    await db.words.bulkPut(words().slice(0, 6));
    engine = new SyncEngine(observed(createTransport(owner), hashes), owner);
    await engine.connect(true);
    const remote = (await stored())!;
    expect(remote.revision).toBe(1);
    expect(remote.snapshot.version).toBe(16);
    // The confirmed initial upload is verified by readback, not by an operation receipt.
    expect(hashes).toEqual([]);
    expect((await rest('learning_snapshot_receipts?select=revision')).body).toEqual([]);
    expect((await readSyncState())!.revision).toBe(1);
    expect(await db.deviceState.get('sync-pending-write')).toBeUndefined();
  });

  it('binds a delta receipt to the sent bytes, acknowledges duplicates and refuses altered payloads', async () => {
    const word = (await db.words.toCollection().first())!;
    await db.words.put({ ...word, notes: 'Hosted delta' });
    await engine.sync();
    let remote = (await stored())!;
    expect(remote.revision).toBe(2);
    expect(remote.snapshot.words.find((w) => w.id === word.id)?.notes).toBe('Hosted delta');
    expect(hashes).toHaveLength(1);
    const receipts = await rest('learning_snapshot_receipts?select=revision,content_hash');
    expect(receipts.body).toEqual([{ revision: 2, content_hash: hashes[0] }]);

    const changed = structuredClone(remote.snapshot);
    changed.words[1].notes = 'Other device';
    const text = JSON.stringify(snapshotDelta(remote.snapshot, changed));
    const id = crypto.randomUUID();
    expect((await save(2, text, { id })).body).toBe(3);
    // A repeated dispatch with identical bytes returns the committed revision and writes nothing.
    expect((await save(2, text, { id })).body).toBe(3);
    const altered = text.replace('Other device', 'Altered device');
    const refusals = [
      [altered, { id }, 'Operation ID reused'],
      [text.replace('{', '{ '), { id }, 'Operation ID reused'],
      [altered, { id: crypto.randomUUID(), hash: sha256(text) }, 'Content hash does not match'],
      [altered, { id: crypto.randomUUID(), hash: 'not-a-hash' }, 'Invalid operation receipt'],
      [altered, { id: crypto.randomUUID(), hash: null }, 'Invalid operation receipt'],
    ] as const;
    for (const [payload, options, message] of refusals) {
      const result = await save(3, payload, options);
      expect(result.status).toBeGreaterThanOrEqual(400);
      expect(result.body.message).toContain(message);
    }
    remote = (await stored())!;
    expect(remote.revision).toBe(3);
    expect(remote.snapshot.words[1].notes).toBe('Other device');
    await engine.sync();
    expect((await db.words.get(changed.words[1].id))?.notes).toBe('Other device');
    expect((await readSyncState())!.revision).toBe(3);
  });

  it('recovers a lost acknowledgement from the server receipt', async () => {
    const real = createTransport(owner);
    const losing: Transport = {
      ...real,
      push: async (...args) => {
        await real.push(...args);
        throw new Error('Network lost after commit');
      },
    };
    const word = (await db.words.toCollection().first())!;
    await db.words.put({ ...word, notes: 'Acknowledgement lost' });
    await expect(new SyncEngine(losing, owner).sync()).rejects.toThrow('Network lost');
    expect((await stored())!.revision).toBe(4);
    expect((await readSyncState())!.revision).toBe(3);
    await engine.sync();
    const state = (await readSyncState())!;
    expect(state.revision).toBe(4);
    expect(state.conflict).toBeUndefined();
    expect(await db.deviceState.get('sync-pending-write')).toBeUndefined();
  });

  it('sends a delta for the first upload after a reload (AUD-02)', async () => {
    const a = owner;
    // A reload empties the transport's download cache; an account change empties it the same way.
    await signIn('b');
    await createTransport(owner).verify!();
    await signIn('a');
    expect(owner).toBe(a);
    const sent: string[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes('save_learning_snapshot_v16')) sent.push(String(init?.body ?? ''));
      return realFetch(input, init);
    };
    const word = (await db.words.toCollection().first())!;
    try {
      await db.words.put({ ...word, notes: 'After reload' });
      await new SyncEngine(createTransport(owner), owner).sync();
    } finally {
      globalThis.fetch = realFetch;
    }
    expect(sent).toHaveLength(1);
    const payload = JSON.parse(JSON.parse(sent[0]).payload_text) as { format: string };
    expect(payload.format).toBe('kotoba-delta');
    const remote = (await stored())!;
    expect(remote.snapshot.words.find((w) => w.id === word.id)?.notes).toBe('After reload');
    expect(content(remote.snapshot)).toBe(content(await createBackup()));
    const state = (await readSyncState())!;
    expect(state.revision).toBe(remote.revision);
    expect(state.baseVersion).toBe(16);
    const full = JSON.stringify(await createBackup()).length;
    console.log(`AUD-02 hosted: first upload after reload ${sent[0].length} B; library ${full} B`);
    expect(sent[0].length).toBeLessThan(full);
  });

  it('preserves a genuine conflict and keeps the chosen library', async () => {
    const remote = (await stored())!;
    const other = structuredClone(remote.snapshot);
    other.words[2].notes = 'Remote edit';
    expect((await save(remote.revision, JSON.stringify(other))).body).toBe(remote.revision + 1);
    await db.words.update(other.words[2].id, { notes: 'Local edit' });
    await expect(engine.sync()).rejects.toThrow('Conflicting offline changes');
    expect((await recoveryCopies(owner)).length).toBeGreaterThan(0);
    await engine.resolve('local');
    const after = (await stored())!;
    expect(after.revision).toBe(remote.revision + 2);
    expect(after.snapshot.words[2].notes).toBe('Local edit');
  });

  it('replaces the study-time ledger only through an explicit full snapshot', async () => {
    const row = {
      id: crypto.randomUUID(),
      exercise: 'reading',
      day: '2026-12-08',
      durationMs: 4000,
    };
    await db.studyTime.put(row as never);
    await engine.sync();
    const before = (await stored())!;
    expect(before.snapshot.studyTime).toEqual([row]);
    const generation = generationOf(before.snapshot);
    const replaced = {
      ...before.snapshot,
      metadata: [
        ...before.snapshot.metadata.filter((r) => r.key !== GENERATION_KEY),
        freshGeneration(),
      ],
      studyTime: [],
    };
    const delta = JSON.stringify(snapshotDelta(before.snapshot, replaced));
    expect((await save(before.revision, delta)).body.message).toContain(
      'study-time generation change requires a full snapshot',
    );
    expect((await save(before.revision, JSON.stringify(replaced))).body.message).toContain(
      'without an explicit replacement',
    );
    // This device resets its ledger (Settings uses the same transaction).
    await db.transaction('rw', db.studyTime, db.metadata, async () => {
      await db.studyTime.clear();
      await db.metadata.put(freshGeneration());
    });
    await engine.sync();
    const after = (await stored())!;
    expect(after.revision).toBe(before.revision + 1);
    expect(after.snapshot.studyTime).toEqual([]);
    expect(generationOf(after.snapshot)).not.toBe(generation);
    // A stale device cannot write the old ledger back over the replacement.
    const stale = JSON.stringify({ ...before.snapshot, exportedAt: new Date().toISOString() });
    expect((await save(after.revision, stale, { generation })).body.message).toContain(
      'without an explicit replacement',
    );
    expect((await stored())!.revision).toBe(after.revision);
  });

  it('synchronizes changing and disabling the daily goal without touching other settings or study time (v0.14.6)', async () => {
    const day = new Date().toISOString().slice(0, 10);
    const rows = [
      { id: crypto.randomUUID(), exercise: 'matching', day, durationMs: 9 * 60_000 },
      { id: crypto.randomUUID(), exercise: 'reading', day: '2026-12-01', durationMs: 120_000 },
    ];
    await db.studyTime.bulkPut(rows as never);
    await db.settings.update('user', { theme: 'light', animations: false });
    await engine.sync();
    const start = (await stored())!;
    expect(start.snapshot.settings[0].dailyGoal).toBeUndefined();
    const ledger = start.snapshot.studyTime;
    const { dailyGoal: _none, ...otherSettings } = start.snapshot.settings[0];

    // This device changes the goal: an ordinary settings delta.
    await db.settings.update('user', { dailyGoal: { enabled: true, minutes: 35 } });
    await engine.sync();
    let remote = (await stored())!;
    expect(remote.revision).toBe(start.revision + 1);
    expect(remote.snapshot.settings[0]).toEqual({
      ...otherSettings,
      dailyGoal: { enabled: true, minutes: 35 },
    });
    expect(remote.snapshot.studyTime).toEqual(ledger);

    // Another device disables it.
    const other = structuredClone(remote.snapshot);
    other.settings[0].dailyGoal = { enabled: false, minutes: 35 };
    const delta = JSON.stringify(snapshotDelta(remote.snapshot, other));
    expect((await save(remote.revision, delta)).body).toBe(remote.revision + 1);
    await engine.sync();
    const local = (await db.settings.get('user'))!;
    expect(local.dailyGoal).toEqual({ enabled: false, minutes: 35 });
    expect(local.theme).toBe('light');
    expect(local.animations).toBe(false);
    expect(await db.studyTime.toArray()).toEqual(expect.arrayContaining(ledger));
    expect(await db.studyTime.count()).toBe(ledger.length);

    // A new device downloads the same goal, settings and study history.
    remote = (await stored())!;
    await freshDevice();
    engine = new SyncEngine(createTransport(owner), owner);
    await engine.connect();
    const downloaded = (await db.settings.get('user'))!;
    expect(downloaded.dailyGoal).toEqual({ enabled: false, minutes: 35 });
    expect(downloaded.theme).toBe('light');
    expect(await db.studyTime.count()).toBe(ledger.length);
    expect((await stored())!.revision).toBe(remote.revision);
    expect(content(await createBackup())).toBe(content(remote.snapshot));
  });

  it('refuses every older writer once the account uses format 16', async () => {
    const before = (await stored())!;
    const legacy = { ...before.snapshot, version: 12 };
    // v0.14.0–v0.14.6 devices: their format-13 through format-15 RPCs name the update for a full
    // snapshot and a delta (D11, D15).
    for (const version of [13, 14, 15] as const)
      for (const payload of [
        { ...before.snapshot, version },
        { format: 'kotoba-delta', tables: {} },
      ]) {
        const result = await save(before.revision, JSON.stringify(payload), { version });
        expect(result.status).toBeGreaterThanOrEqual(400);
        expect(result.body).toMatchObject({
          code: '0A000',
          message: 'Update Kotoba to v0.14.7 before synchronizing',
        });
      }
    for (const rpc of [
      'save_learning_snapshot',
      'save_learning_snapshot_v6',
      'save_learning_snapshot_v7',
      'save_learning_snapshot_v8',
      'save_learning_snapshot_v9',
      'save_learning_snapshot_v10',
      'save_learning_snapshot_v11',
      'save_learning_snapshot_v12',
    ]) {
      const result = await rest(`rpc/${rpc}`, {
        method: 'POST',
        body: JSON.stringify({ expected_revision: before.revision, payload: legacy }),
      });
      expect(result.status, rpc).toBeGreaterThanOrEqual(400);
      // v0.6.0 and later writers name the update; the original v0.5 RPC refuses by its version check.
      expect(result.body.message, rpc).toMatch(
        /Update Kotoba|Version \d+ snapshot required|Invalid or oversized snapshot/,
      );
    }
    expect((await stored())!.revision).toBe(before.revision);
  });

  it('isolates accounts: another owner sees no snapshot or receipt', async () => {
    const id = (await rest('learning_snapshot_receipts?select=operation_id')).body[0].operation_id;
    await signIn('b');
    expect(await stored()).toBeUndefined();
    expect((await rest(`learning_snapshot_receipts?operation_id=eq.${id}`)).body).toEqual([]);
  });

  it(
    'carries an interrupted sectioned exam between devices and submits it once',
    { timeout: 120_000 },
    async () => {
      await signIn('b');
      await sectionedExamAcrossDevices({
        transport: () => createTransport(owner),
        owner,
        fresh: freshDevice,
        stored,
      });
    },
  );

  it(
    'expires a timed exam on another device, submits it once and refuses a late edit (D20)',
    { timeout: 120_000 },
    async () => {
      await signIn('b');
      await expiredExamAcrossDevices({
        transport: () => createTransport(owner),
        owner,
        fresh: freshDevice,
        stored,
      });
    },
  );

  it(
    'adopts format 16 on an older account written by v0.14.0–v0.14.6, keeping isolated practice',
    { timeout: 120_000 },
    async () => {
      await freshDevice();
      await signIn('c');
      const original = (await stored())!;
      expect([13, 14, 15]).toContain(original.snapshot.version);
      // Before adoption an older client keeps writing in its own format: here it adds an earlier
      // official exam and an isolated practice session, as v0.14.2/v0.14.3 would.
      const version = original.snapshot.version as 13 | 14 | 15;
      const target = original.snapshot.words[0];
      const question = (id: string) => ({
        ...registry['ja-en-type'].generate(
          target,
          original.snapshot.words,
          seeded(1),
          defaultConfig,
          1,
        ),
        id,
      });
      const completed = (id: string, extra: Partial<Session>): Session => ({
        id,
        seed: 1,
        status: 'completed',
        index: 0,
        resolved: [],
        config: defaultConfig,
        startedAt: '2026-11-01T00:00:00.000Z',
        endedAt: '2026-11-01T00:05:00.000Z',
        hintedQuestionIds: [],
        questions: [question(`${id}-q`)],
        planned: 1,
        ...extra,
      });
      const pack = original.snapshot.packs[0] ?? {
        id: 'hosted-pack',
        name: 'Hosted pack',
        description: '',
        starter: false,
      };
      const exam = completed('hosted-earlier-exam', {
        officialExam: { packId: pack.id, contents: 'earlier contents' },
      });
      const isolatedSession = completed(`${ISOLATED_SESSION_PREFIX}hosted`, {});
      const scored = (s: Session, i: number) =>
        attempt(i, {
          id: `${s.id}-attempt`,
          sessionId: s.id,
          questionId: s.questions[0].id,
          vocabularyId: target.id,
          prompt: s.questions[0].prompt,
          expected: s.questions[0].expected,
          answer: s.questions[0].expected[0],
        });
      const older = {
        ...original.snapshot,
        version,
        exportedAt: new Date().toISOString(),
        packs: original.snapshot.packs.length ? original.snapshot.packs : [pack],
        sessions: [...original.snapshot.sessions, exam, isolatedSession],
        attempts: [...original.snapshot.attempts, scored(exam, 1), scored(isolatedSession, 2)],
      };
      const written = await save(original.revision, JSON.stringify(older), { version });
      expect(written.status, JSON.stringify(written.body)).toBeLessThan(300);
      const before = (await stored())!;
      expect(before.revision).toBe(original.revision + 1);
      expect(before.snapshot.version).toBe(version);
      const adopter = new SyncEngine(createTransport(owner), owner);
      await adopter.connect();
      expect(await db.words.count()).toBe(before.snapshot.words.length);
      const learning = await db.packLearning.toArray();
      const word = (await db.words.toCollection().first())!;
      await db.words.put({ ...word, notes: 'v0.14.7 adoption', manuallyDifficult: true });
      const isolated = await startSession({
        ...defaultConfig,
        selection: 'weak',
        isolated: true,
        // The selection is authoritative (AUD-01): a choice needs distractors, which a weak
        // selection of one difficult word cannot provide; Meaning recall needs none.
        exercises: ['ja-en-type'],
        count: 1,
      });
      await adopter.sync();
      const after = (await stored())!;
      expect(after.revision).toBe(before.revision + 1);
      expect(after.snapshot.version).toBe(16);
      expect(after.snapshot.sessions.map((s) => s.id)).toContain(isolated.id);
      expect(after.snapshot.packLearning).toEqual(learning);
      // The older client's earlier exam and isolated practice are kept exactly, never rescored.
      for (const kept of [exam, isolatedSession]) {
        expect(after.snapshot.sessions.find((s) => s.id === kept.id)).toEqual(kept);
        expect(after.snapshot.attempts.filter((a) => a.sessionId === kept.id)).toHaveLength(1);
      }
      const refused = await save(after.revision, JSON.stringify(before.snapshot), {
        version: before.snapshot.version as 13 | 14 | 15,
      });
      expect(refused.body.message).toBe('Update Kotoba to v0.14.7 before synchronizing');
      expect((await stored())!.revision).toBe(after.revision);
    },
  );

  it.skipIf(!process.env.KOTOBA_HOSTED_LARGE)(
    'measures the actual full-upload request limit (default 5,000 words / 50,000 attempts)',
    { timeout: 600_000 },
    async () => {
      await freshDevice();
      await signIn('b');
      const count =
        Number(process.env.KOTOBA_HOSTED_LARGE) > 1
          ? Number(process.env.KOTOBA_HOSTED_LARGE)
          : 5000;
      const base = await createBackup();
      const word = words()[0];
      base.words = Array.from({ length: count }, (_, i) => ({ ...word, id: `synthetic-${i}` }));
      await db.words.put(word);
      const template = await startSession({
        ...defaultConfig,
        exercises: ['ja-en-type'],
        count: 1,
      });
      await db.sessions.clear();
      base.sessions = Array.from({ length: count / 10 }, (_, i) => ({
        ...template,
        id: `synthetic-session-${i}`,
        status: 'completed' as const,
        index: 99,
        planned: 100,
        questions: Array.from({ length: 100 }, (_, j) => {
          const target = base.words[(i * 100 + j) % count];
          return {
            ...template.questions[0],
            id: `synthetic-question-${i * 100 + j}`,
            targets: [structuredClone(target)],
            prompt: target.japanese,
            expected: [...target.meanings],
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
      const text = JSON.stringify(base);
      const report: Record<string, unknown> = {
        words: count,
        payloadBytes: Buffer.byteLength(text),
      };
      let started = performance.now();
      const upload = await save(0, text, { id: crypto.randomUUID() });
      report.upload = { status: upload.status, ms: Math.round(performance.now() - started) };
      report.uploadError = upload.status >= 400 ? upload.body : undefined;
      if (upload.status < 400) {
        started = performance.now();
        const pulled = await createTransport(owner).pull(true);
        report.download = {
          revision: pulled.revision,
          ms: Math.round(performance.now() - started),
        };
        const changed = structuredClone(base);
        changed.words[0].notes = 'large delta';
        const delta = JSON.stringify(snapshotDelta(base, changed));
        started = performance.now();
        const small = await save(1, delta, { id: crypto.randomUUID() });
        report.delta = {
          bytes: delta.length,
          status: small.status,
          ms: Math.round(performance.now() - started),
          error: small.status >= 400 ? small.body : undefined,
        };
      }
      console.log('HOSTED-LARGE', JSON.stringify(report));
      expect(upload.status).toBeLessThan(400);
    },
  );
});
