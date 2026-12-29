// @vitest-environment node
import 'fake-indexeddb/auto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBackup } from '../backup/snapshot';
import { db, initialize } from '../db/database';
import { defaultConfig, now, type Session, type Word } from '../domain/models';
import { starterWords } from '../domain/starter';
import { startSession } from '../practice/engine';
import { attempt } from '../test-fixtures';
import { cloud, cloudConfig } from './client';
import {
  hasPendingChanges,
  libraryIdentity,
  readSyncState,
  reviewConflict,
  SyncEngine,
} from './engine';
import type { SyncAction, SyncConfirmation } from './job';
import { EMPTY_DIGEST, rowHash, toggle } from './rowHash';
import { createRowRemote, forgetMissing, type OutgoingRow, type RowRemote } from './rowRemote';
import { runSync } from './router';
import { canonical, content, MAX_SYNC_BYTES, setSyncLimit } from './snapshot';
import { createTransport } from './transport';

/**
 * Opt-in rehearsal of row-level synchronization (v0.17.7, D53) on a hosted NON-PRODUCTION project
 * that has the row migration. Real sign-in, gateway, role limits and network; one fresh synthetic
 * account per test (a–h), so the accounts are emptied before a repeat. Never use a real account.
 *
 *   KOTOBA_HOSTED_ROWS=1 KOTOBA_HOSTED_ACCOUNTS=<file> NODE_USE_ENV_PROXY=1 \
 *   VITE_SUPABASE_URL=https://<test-ref>.supabase.co VITE_SUPABASE_PUBLISHABLE_KEY=<public key> \
 *   npx vitest run src/sync/rowHosted.test.ts
 *
 * The file holds { "a": { "email", "password" }, … }. KOTOBA_HOSTED_LARGE=<words> adds a library with
 * ten answers per word. KOTOBA_HOSTED_ROLLBACK=<directory> adds the rollback rehearsal on account g,
 * and reads a, c, e and h: when `ready` appears there run the recovery SQL and create `reverted`;
 * when `snapshots` appears apply the row migration again and create `restored`.
 */
const enabled = !!process.env.KOTOBA_HOSTED_ROWS;
type Account = { email: string; password: string };
const accounts: Record<string, Account> = enabled
  ? JSON.parse(readFileSync(process.env.KOTOBA_HOSTED_ACCOUNTS!, 'utf8'))
  : {};
const words = starterWords()
  .slice(0, 20)
  .map((word) => ({ ...word, packIds: [] }));
const small = { pageRows: 5, partBytes: 2000, inlineBytes: 0 };
const quiet = { stage: () => {}, current: () => {} };
let owner = '';
let token = '';
async function signIn(name: string) {
  const { data, error } = await cloud!.auth.signInWithPassword(accounts[name]);
  if (error) throw error;
  owner = data.user.id;
  token = data.session.access_token;
}
async function fresh() {
  await db.delete();
  await db.open();
  await initialize();
}
async function start(name: string) {
  setSyncLimit(MAX_SYNC_BYTES);
  forgetMissing();
  await signIn(name);
  await fresh();
  await db.words.bulkPut(words);
}
const run = (
  action: SyncAction = 'sync',
  confirmation?: Partial<SyncConfirmation>,
  remote: RowRemote = createRowRemote(owner, small),
) => runSync(owner, action, confirmation && { owner, ...confirmation }, quiet, remote);
const library = async () => content(await createBackup());
const revision = async () => (await readSyncState())!.revision;
const edit = (index: number, change: object) =>
  db.words.update(words[index].id, { ...change, updatedAt: now() });
/** A completed practice with one answer per question, as the engine would have stored it. */
function practiced(template: Session, id: string, targets: Word[]) {
  const session = {
    ...template,
    id,
    status: 'completed' as const,
    index: targets.length - 1,
    planned: targets.length,
    questions: targets.map((word, i) => ({
      ...template.questions[0],
      id: `${id}-${i}`,
      targets: [word],
      prompt: word.japanese,
      expected: word.meanings,
    })),
  };
  return {
    session,
    attempts: targets.map((word, i) =>
      attempt(i, {
        id: `${id}-answer-${i}`,
        sessionId: id,
        vocabularyId: word.id,
        questionId: `${id}-${i}`,
        prompt: word.japanese,
        expected: word.meanings,
        answer: word.meanings[0],
      }),
    ),
  };
}
async function template() {
  const session = await startSession({ ...defaultConfig, exercises: ['ja-en-type'], count: 1 });
  await db.sessions.clear();
  return session;
}
async function practice(id: string, targets: Word[]) {
  const { session, attempts } = practiced(await template(), id, targets);
  await db.sessions.put(session);
  await db.attempts.bulkPut(attempts);
}
/** The library a new device receives, with the current device kept. */
async function accountLibrary() {
  const { head, changes } = (await createRowRemote(owner).pull(0))!;
  await createRowRemote(owner).settled();
  const tables: Record<string, unknown[]> = {};
  for (const table of db.portable) tables[table.name] = [];
  let digest = EMPTY_DIGEST;
  for (const { t, id, d } of changes) {
    tables[t].push(d);
    digest = toggle(digest, rowHash(`${t}/${id}`, canonical(d)));
  }
  expect([changes.length, digest]).toEqual([head.rows, head.digest]);
  return content({ ...tables, format: 'kotoba', version: 16, exportedAt: '' } as never);
}
type Device = Map<string, unknown[]>;
async function dump() {
  const device: Device = new Map();
  for (const table of db.tables) device.set(table.name, await table.toArray());
  return device;
}
async function load(device: Device) {
  await db.delete();
  await db.open();
  await db.transaction('rw', db.tables, async () => {
    for (const table of db.tables)
      if (table.name !== 'changeLog') await table.bulkPut(device.get(table.name)!);
  });
  await db.changeLog.clear();
  await db.changeLog.bulkPut(device.get('changeLog') as never);
}
/** The connection drops before the nth call of a function. */
function dropBefore(name: string, nth: number) {
  const real = globalThis.fetch;
  let seen = 0;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    if (String(input instanceof Request ? input.url : input).includes(name) && ++seen === nth)
      throw new TypeError('fetch failed');
    return real(input, init);
  });
}
async function rest(path: string, body: object | undefined, auth: boolean) {
  const response = await fetch(`${cloudConfig.url}/rest/v1/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      apikey: cloudConfig.key!,
      'Content-Type': 'application/json',
      ...(auth ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body && JSON.stringify(body),
  });
  return { status: response.status, body: await response.json().catch(() => null) };
}
afterEach(() => vi.restoreAllMocks());

describe.skipIf(!enabled)('row-level synchronization on a hosted project', () => {
  it('uploads in parts, gives a second device the same library and exchanges only changes', async () => {
    await start('a');
    await run('upload');
    const first = await library();
    expect(await accountLibrary()).toBe(first);
    const device = await dump();
    await fresh();
    await run('connect');
    expect(await library()).toBe(first);
    await edit(0, { notes: 'From the second device' });
    await db.words.delete(words[1].id);
    await practice('second-device', words.slice(2, 4));
    await run();
    const changed = await library();
    await load(device);
    await run();
    expect(await library()).toBe(changed);
    expect(await accountLibrary()).toBe(changed);
    expect(await hasPendingChanges((await readSyncState())!)).toBe(false);
  });

  it('continues interrupted uploads and downloads, and recovers a lost acknowledgement', async () => {
    await start('b');
    dropBefore('put_learning_part_v177', 3);
    await expect(run('upload')).rejects.toThrow('could not reach the server');
    vi.restoreAllMocks();
    await run('upload');
    expect(await revision()).toBe(1);
    const remote = createRowRemote(owner, small);
    await edit(2, { notes: 'Once' });
    await expect(
      run('sync', undefined, {
        ...remote,
        commit: async (...args) => {
          await remote.commit(...args);
          throw new Error('Network lost after commit');
        },
      }),
    ).rejects.toThrow('Network lost');
    await edit(3, { notes: 'Later' });
    await run();
    expect(await revision()).toBe(3);
    const expected = await library();
    expect(await accountLibrary()).toBe(expected);
    await fresh();
    dropBefore('pull_learning_rows_v177', 3);
    await expect(run('connect')).rejects.toThrow('could not reach the server');
    expect(await db.words.count()).toBe(0);
    vi.restoreAllMocks();
    await run('connect');
    expect(await library()).toBe(expected);
  });

  it('merges offline edits of two devices and keeps both sides of a conflict', async () => {
    await start('c');
    await run('upload');
    const other = await dump();
    await edit(0, { notes: 'One' });
    await edit(1, { meanings: ['first'] });
    await run();
    await load(other);
    await edit(0, { source: 'Two' });
    await run();
    expect(await db.words.get(words[0].id)).toMatchObject({ notes: 'One', source: 'Two' });
    await load(other);
    await edit(1, { meanings: ['second'] });
    await practice('offline', words.slice(2, 3));
    await expect(run()).rejects.toThrow('Conflicting offline changes');
    const review = (await reviewConflict(owner))!;
    await run('combine', {
      library: await libraryIdentity((await readSyncState())!),
      conflictRevision: review.revision,
      choices: Object.fromEntries(review.conflicts!.map(({ id }) => [id, 'local' as const])),
    });
    expect((await db.words.get(words[1].id))!.meanings).toEqual(['second']);
    expect(await db.attempts.count()).toBe(1);
    expect(await accountLibrary()).toBe(await library());
  });

  it('refuses the slower of two simultaneous writers, which then merges', async () => {
    await start('d');
    await run('upload');
    const row = (note: string) => {
      const value = { ...words[0], notes: note };
      const text = canonical(value);
      return { table: 'words', id: words[0].id, text, hash: rowHash(`words/${words[0].id}`, text) };
    };
    const { head, changes } = (await createRowRemote(owner).pull(0))!;
    const old = changes.find((change) => change.id === words[0].id)!;
    const without = toggle(head.digest, rowHash(`words/${old.id}`, canonical(old.d)));
    const write = async (note: string) => {
      const remote = createRowRemote(owner);
      const outgoing = row(note);
      return remote.commit(crypto.randomUUID(), await remote.prepare([outgoing]), {
        revision: head.revision,
        rows: [outgoing],
        live: head.rows!,
        digest: toggle(without, outgoing.hash),
      });
    };
    const results = await Promise.allSettled([write('Left'), write('Right'), write('Third')]);
    expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
    await edit(4, { notes: 'Mine' });
    await run();
    expect((await db.words.get(words[4].id))!.notes).toBe('Mine');
    expect((await db.words.get(words[0].id))!.notes).toMatch(/Left|Right|Third/);
    expect(await accountLibrary()).toBe(await library());
  });

  it('adopts a snapshot account; an earlier writer is refused and joins after its update', async () => {
    await start('e');
    const legacy = () => new SyncEngine(createTransport(owner), owner);
    await legacy().connect(true);
    const old = await dump();
    await run();
    expect((await readSyncState())!.rows).toBeDefined();
    await edit(0, { notes: 'New client' });
    await run();
    await load(old);
    setSyncLimit(MAX_SYNC_BYTES);
    await edit(1, { notes: 'Old client' });
    await expect(legacy().sync()).rejects.toThrow('Update Kotoba before synchronizing');
    await run();
    expect((await db.words.get(words[0].id))!.notes).toBe('New client');
    expect((await db.words.get(words[1].id))!.notes).toBe('Old client');
    expect(await accountLibrary()).toBe(await library());
  });

  it('keeps accounts apart and refuses visitors and direct table access', async () => {
    await start('f');
    await run('upload');
    const pull = { since: 0 };
    expect((await rest('rpc/pull_learning_rows_v177', pull, true)).body.rows).toBeGreaterThan(0);
    expect([401, 403, 404]).toContain(
      (await rest('rpc/pull_learning_rows_v177', pull, false)).status,
    );
    for (const table of ['learning_rows', 'learning_row_heads', 'learning_upload_parts'])
      for (const auth of [true, false]) {
        expect([401, 403, 404]).toContain(
          (await rest(`${table}?select=*`, undefined, auth)).status,
        );
        expect([401, 403, 404]).toContain((await rest(table, { user_id: owner }, auth)).status);
      }
    await signIn('g');
    expect((await rest('rpc/pull_learning_rows_v177', pull, true)).body).toEqual({
      revision: 0,
      rows: null,
    });
  });

  const steps = process.env.KOTOBA_HOSTED_ROLLBACK;
  it.skipIf(!steps)(
    'returns every account to its snapshot and back without losing an unsent edit',
    async () => {
      const signal = (name: string) => writeFileSync(`${steps}/${name}`, '');
      const waitFor = async (name: string) => {
        while (!existsSync(`${steps}/${name}`)) await new Promise((r) => setTimeout(r, 1000));
        // PostgREST reloads its functions shortly after the transaction.
        await new Promise((r) => setTimeout(r, 5000));
        forgetMissing();
      };
      const others = ['a', 'c', 'e', 'h'];
      const expected = new Map<string, string>();
      for (const name of others) {
        await signIn(name);
        await fresh();
        expected.set(name, await accountLibrary());
      }
      await start('g');
      await run('upload');
      await edit(0, { notes: 'Before' });
      await run();
      await edit(1, { notes: 'Unsent' });
      signal('ready');
      await waitFor('reverted');
      await run();
      await run();
      expect((await readSyncState())!.rows).toBeUndefined();
      const own = await library();
      expect(content((await createTransport(owner).pull(true)).snapshot!)).toBe(own);
      expect((await db.words.get(words[1].id))!.notes).toBe('Unsent');
      const device = await dump();
      for (const name of others) {
        await signIn(name);
        const { snapshot } = await createTransport(owner).pull(true);
        expect(content(snapshot!) === expected.get(name), name).toBe(true);
      }
      signal('snapshots');
      await waitFor('restored');
      await signIn('g');
      await load(device);
      await edit(2, { notes: 'Again' });
      await run();
      await run();
      expect((await readSyncState())!.rows).toBeDefined();
      expect(await accountLibrary()).toBe(await library());
      expect((await db.words.get(words[1].id))!.notes).toBe('Unsent');
    },
    1_200_000,
  );

  it.skipIf(!process.env.KOTOBA_HOSTED_LARGE)(
    'carries a large library within the gateway and statement limits',
    async () => {
      await start('h');
      const size = Number(process.env.KOTOBA_HOSTED_LARGE);
      const rows: OutgoingRow[] = [];
      let digest = EMPTY_DIGEST;
      let bytes = 0;
      const add = (table: string, id: string, value: object) => {
        const text = canonical(value);
        const hash = rowHash(`${table}/${id}`, text);
        digest = toggle(digest, hash);
        bytes += text.length;
        rows.push({ table, id, text, hash });
      };
      const settings = (await db.settings.get('user'))!;
      add('settings', settings.id, settings);
      const first = await template();
      const library: Word[] = Array.from({ length: size }, (_, i) => ({
        ...words[i % 20],
        id: `word-${i}`,
        notes: crypto.randomUUID(),
      }));
      for (const word of library) add('words', word.id, word);
      // Sessions of twenty questions, ten answers per word.
      for (let n = 0; n < size / 2; n++) {
        const { session, attempts } = practiced(
          first,
          crypto.randomUUID(),
          Array.from({ length: 20 }, (_, i) => library[(n * 20 + i) % size]),
        );
        add('sessions', session.id, session);
        for (const answer of attempts) add('attempts', answer.id, answer);
      }
      const report: Record<string, number> = { words: size, rows: rows.length, bytes };
      const timed = async <T>(name: string, work: () => Promise<T>) => {
        const from = performance.now();
        const result = await work();
        report[name] = Math.round(performance.now() - from);
        return result;
      };
      const base = createRowRemote(owner);
      let commitMs = 0;
      const real = globalThis.fetch;
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        const from = performance.now();
        const response = await real(input, init);
        const url = String(input instanceof Request ? input.url : input);
        if (url.includes('commit_learning')) commitMs = Math.round(performance.now() - from);
        return response;
      });
      const prepared = await base.prepare(rows);
      report.parts = prepared.parts.length;
      await timed('uploadMs', () =>
        base.commit(crypto.randomUUID(), prepared, {
          revision: 0,
          rows,
          live: rows.length,
          digest,
          complete: true,
        }),
      );
      report.firstCommitMs = commitMs;
      const { head, changes } = (await timed('downloadMs', () => base.pull(0)))!;
      expect([changes.length, head.digest]).toEqual([rows.length, digest]);
      const { id } = library[0];
      const text = canonical({ ...library[0], notes: 'One change' });
      const outgoing = {
        table: 'words',
        id,
        text,
        hash: rowHash(`words/${id}`, text),
      };
      await timed('oneUploadMs', async () =>
        base.commit(crypto.randomUUID(), await base.prepare([outgoing]), {
          revision: 1,
          rows: [outgoing],
          live: rows.length,
          digest: toggle(toggle(digest, rows.find((row) => row.id === id)!.hash), outgoing.hash),
        }),
      );
      expect((await timed('idleMs', () => base.pull(2)))!.changes).toHaveLength(0);
      expect((await timed('oneChangeMs', () => base.pull(1)))!.changes).toHaveLength(1);
      process.stdout.write(`${JSON.stringify(report)}\n`);
    },
    600_000,
  );
});
