import { PGlite } from '@electric-sql/pglite';
import { readdirSync, readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { copyLabel, recoveryFile } from './savedCopies';
import { MAX_ACCOUNT_BYTES } from './rowEngine';
import { syncLimit } from './snapshot';
import { createBackup, validateBackup } from '../backup/snapshot';
import { db, initialize } from '../db/database';
import { now, type Settings } from '../domain/models';
import { starterWords } from '../domain/starter';
import { attempt } from '../test-fixtures';
import { freshGeneration } from '../study/generation';

/**
 * The real migration on PostgreSQL WASM behind the parts of the Supabase client the transport
 * uses. Isolated: no hosted project is contacted.
 */
const state = vi.hoisted(() => ({
  pg: undefined as unknown,
  user: '',
  /** Runs before each call; throwing simulates a lost connection or another device. */
  before: undefined as ((name: string, args: Record<string, unknown>) => unknown) | undefined,
  calls: [] as string[],
}));
const pgOf = () => state.pg as PGlite;
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
async function asUser(id: string) {
  await pgOf().exec(
    `reset role; set request.jwt.claim.sub = '${id}'; set request.jwt.claim.anonymous = 'false'; set role authenticated;`,
  );
}
vi.mock('./client', () => {
  const failure = (error: unknown) => {
    const { code, message } = error as { code?: string; message: string };
    if (message === 'offline') return { data: null, error: { message }, status: 0 };
    return { data: null, error: { code, message }, status: 400 };
  };
  const cast: Record<string, string> = {
    operation_id: 'uuid',
    part: 'int',
    part_count: 'int',
    page_rows: 'int',
    page_bytes: 'int',
    after_table: 'text',
    expected_digest: 'text',
    complete: 'boolean',
    after_id: 'text',
    payload_text: 'text',
    content_hash: 'text',
    expected_generation: 'text',
    replace_generation: 'boolean',
  };
  return {
    takeRetryAfter: () => undefined,
    cloud: {
      auth: {
        getSession: async () => ({
          data: { session: { user: { id: state.user }, access_token: 'synthetic' } },
          error: null,
        }),
      },
      from: (table: string) => ({
        select: (columns: string) => {
          let where = '';
          const query = {
            eq: (column: string, value: string) => {
              where = ` where ${column} = '${value}'`;
              return query;
            },
            setHeader: () => query,
            maybeSingle: async () => {
              try {
                await state.before?.(table, {});
                await asUser(state.user);
                const { rows } = await pgOf().query(
                  `select ${columns} from public.${table}${where}`,
                );
                return { data: rows[0] ?? null, error: null, status: 200 };
              } catch (error) {
                return failure(error);
              }
            },
          };
          return query;
        },
      }),
      rpc: (name: string, args: Record<string, unknown>) => ({
        setHeader: async () => {
          try {
            state.calls.push(name);
            await state.before?.(name, args);
            await asUser(state.user);
            const names = Object.keys(args);
            const { rows } = await pgOf().query<{ value: unknown }>(
              `select public.${name}(${names.map((n, i) => `${n} => $${i + 1}::${cast[n] ?? 'bigint'}`).join(', ')}) as value`,
              Object.values(args),
            );
            return { data: rows[0].value, error: null, status: 200 };
          } catch (error) {
            return failure(error);
          }
        },
      }),
    },
  };
});
import { hasPendingChanges, readSyncState, reviewConflict, SyncEngine } from './engine';
import type { SyncAction, SyncConfirmation } from './job';
import { forgetMissing, createRowRemote, rowParts, type RowRemote } from './rowRemote';
import { rowHash } from './rowHash';
import { runSync } from './router';
import { recoveryCopies, recoverySnapshot } from './recovery';
import { unpackJson } from '../backup/packed';
import { readBackup } from '../backup/archive';
import { canonical, content, MAX_SYNC_BYTES, setSyncLimit } from './snapshot';
import { createTransport } from './transport';
import { libraryIdentity } from './engine';

const revert = 'supabase/recovery/revert_incremental_history_v0177.sql';
const rowMigration = 'supabase/migrations/20261229120000_incremental_history_v0177.sql';
beforeAll(async () => {
  const pg = new PGlite();
  state.pg = pg;
  await pg.exec(`create role anon; create role authenticated; create schema auth;
    create table auth.users(id uuid primary key);
    insert into auth.users values('${A}'), ('${B}');
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create function auth.jwt() returns jsonb language sql stable as $$ select jsonb_build_object('is_anonymous',current_setting('request.jwt.claim.anonymous',true)::boolean) $$;
    grant usage on schema auth, public to authenticated, anon;
    grant execute on function auth.uid(), auth.jwt() to authenticated, anon;`);
  for (const name of readdirSync('supabase/migrations').sort())
    await pg.exec(readFileSync(`supabase/migrations/${name}`, 'utf8'));
}, 60000);
afterAll(async () => {
  await pgOf().close();
});
beforeEach(async () => {
  state.user = A;
  state.before = undefined;
  state.calls = [];
  setSyncLimit(MAX_SYNC_BYTES);
  forgetMissing();
  await admin(
    'delete from public.learning_row_heads; delete from public.learning_rows; delete from public.learning_upload_parts; delete from public.learning_snapshot_receipts; delete from public.learning_snapshots;',
  );
  await fresh();
  await db.words.bulkPut(words);
});
const admin = async (sql: string) => {
  await pgOf().exec(`reset role; ${sql}`);
};
const rows = async <T>(sql: string) => {
  await pgOf().exec('reset role');
  return (await pgOf().query<T>(sql)).rows;
};
/** An empty device: the next `connect` downloads. */
async function fresh() {
  await db.delete();
  await db.open();
  await initialize();
}
const words = starterWords()
  .slice(0, 20)
  .map((word) => ({ ...word, packIds: [] }));
const small = { pageRows: 5, partBytes: 2000, inlineBytes: 0 };
const run = (
  action: SyncAction = 'sync',
  options: object = small,
  confirmation?: Partial<SyncConfirmation>,
) =>
  runSync(
    state.user,
    action,
    confirmation && { owner: state.user, ...confirmation },
    { stage: () => {}, current: () => {} },
    createRowRemote(state.user, options),
  );
const legacy = () => new SyncEngine(createTransport(state.user), state.user);
const library = async () => content(await createBackup());
/** The account's rows as the library another device would download. */
async function serverLibrary() {
  const stored = await rows<{ table_name: string; data: { id: string } }>(
    'select table_name, data from public.learning_rows where data is not null',
  );
  const tables: Record<string, unknown[]> = {};
  for (const name of db.portable.map((table) => table.name)) tables[name] = [];
  for (const { table_name, data } of stored) tables[table_name].push(data);
  return content({ ...tables, format: 'kotoba', version: 16, exportedAt: '' } as never);
}
/** The account's own totals and the ones its rows really have. */
async function expectSound() {
  const [head] = await rows<{ live_rows: number; digest: string; r: number; d: string }>(
    `select h.live_rows, h.digest::text, count(r.*)::int as r, bit_xor(r.hash)::text as d
     from public.learning_row_heads h join public.learning_rows r using (user_id)
     where r.data is not null group by 1, 2`,
  );
  expect([Number(head.live_rows), head.digest]).toEqual([head.r, head.d]);
  const binding = (await readSyncState())!;
  expect(binding.rows!.live).toBe(head.r);
  expect(await db.syncRows.count()).toBe(head.r);
}
const failOnce = (name: string, nth: number) => {
  let seen = 0;
  state.before = (called) => {
    if (called === name && ++seen === nth) throw new Error('offline');
  };
};
const edit = (index: number, change: object) =>
  db.words.update(words[index].id, { ...change, updatedAt: now() });
const revision = async () => (await readSyncState())!.revision;
const count = (name: string) => state.calls.filter((called) => called === name).length;

describe('uploads and downloads', () => {
  it('uploads a first library in parts and gives another device the same one', async () => {
    await run('upload');
    expect(count('put_learning_part_v177')).toBeGreaterThan(3);
    expect(syncLimit()).toBe(MAX_ACCOUNT_BYTES);
    expect(await serverLibrary()).toBe(await library());
    await expectSound();
    const before = await library();
    await fresh();
    await run('connect');
    expect(await library()).toBe(before);
    expect(await hasPendingChanges((await readSyncState())!)).toBe(false);
    expect(await rows('select * from public.learning_upload_parts')).toHaveLength(0);
    await run();
    expect(await revision()).toBe(1);
  });

  it('exchanges only the changed rows, deletions included, and one request when idle', async () => {
    await run('upload');
    await run();
    const other = await dumpDevice();
    await edit(0, { notes: 'Edited' });
    await db.words.delete(words[1].id);
    state.calls = [];
    await run('sync', {});
    expect(state.calls).toEqual(['pull_learning_rows_v177', 'commit_learning_rows_v177']);
    expect(
      await rows(
        'select row_id, data is null as gone from public.learning_rows where revision = 2 order by gone',
      ),
    ).toEqual([
      { row_id: words[0].id, gone: false },
      { row_id: words[1].id, gone: true },
    ]);
    const after = await library();
    await loadDevice(other);
    state.calls = [];
    await run('sync', {});
    expect(state.calls).toEqual(['pull_learning_rows_v177']);
    expect(await library()).toBe(after);
    await expectSound();
    state.calls = [];
    await run('sync', {});
    await run('retry', {});
    expect(state.calls).toEqual(['pull_learning_rows_v177', 'pull_learning_rows_v177']);
  });

  it('an answer reads and writes a handful of rows, not the library', async () => {
    await run('upload');
    await run();
    const read = vi.spyOn(db.words, 'toArray');
    await db.attempts.bulkPut([attempt(1), attempt(2)]);
    await run();
    expect(read).not.toHaveBeenCalled();
    read.mockRestore();
    expect(await serverLibrary()).toBe(await library());
  });

  it('finds a change the log does not name, at the latest with Sync now', async () => {
    await run('upload');
    await run();
    await db.words.clear();
    await db.words.bulkPut(words.slice(0, 5));
    await run();
    expect(await serverLibrary()).toBe(await library());
    await expectSound();
    // Another release may have written without the log.
    const binding = (await readSyncState())!;
    await edit(0, { notes: 'Unlogged' });
    await db.changeLog.clear();
    await db.deviceState.put({
      key: 'sync-state',
      value: { ...binding, rows: { ...binding.rows, seq: 0, release: 'other' } },
    });
    await run();
    expect(await serverLibrary()).toBe(await library());
  });

  it('keeps theme, shortcuts, voice and backup folder on the device', async () => {
    await run('upload');
    const other = await dumpDevice();
    await db.settings.update('user', {
      dailyGoal: { enabled: true, minutes: 45 },
    } as Partial<Settings>);
    await run();
    await loadDevice(other);
    await db.settings.update('user', {
      theme: 'dark',
      automaticBackups: { enabled: true, frequencyHours: 1, retain: 3 },
    } as Partial<Settings>);
    expect(await hasPendingChanges((await readSyncState())!)).toBe(false);
    await run();
    const settings = (await db.settings.get('user'))!;
    expect(settings).toMatchObject({
      theme: 'dark',
      dailyGoal: { minutes: 45 },
      automaticBackups: { retain: 3 },
    });
    expect(await revision()).toBe(2);
    expect(await hasPendingChanges((await readSyncState())!)).toBe(false);
  });

  it('merges study time by its greatest checkpoint and adopts a new ledger whole', async () => {
    const time = (id: string, durationMs: number) => ({
      id: `00000000-0000-4000-8000-00000000000${id}`,
      day: '2026-01-02',
      exercise: 'ja-en-type',
      durationMs,
    });
    await db.studyTime.bulkPut([time('1', 1000), time('2', 1000)] as never);
    await run('upload');
    const other = await dumpDevice();
    await db.studyTime.bulkPut([time('1', 5000), time('3', 700)] as never);
    await run();
    await loadDevice(other);
    await db.studyTime.bulkPut([time('1', 3000), time('2', 9000)] as never);
    await run();
    const totals = async () =>
      Object.fromEntries((await db.studyTime.toArray()).map((r) => [r.id.at(-1), r.durationMs]));
    expect(await totals()).toEqual({ 1: 5000, 2: 9000, 3: 700 });
    expect(await serverLibrary()).toBe(await library());
    const before = await dumpDevice();
    await db.transaction('rw', [db.studyTime, db.metadata], async () => {
      await db.studyTime.clear();
      await db.studyTime.put(time('4', 10) as never);
      await db.metadata.put(freshGeneration());
    });
    await run();
    await loadDevice(before);
    await db.studyTime.put(time('1', 99_000) as never);
    await run();
    expect(await totals()).toEqual({ 4: 10 });
    await run();
    expect(await serverLibrary()).toBe(await library());
  });
});

describe('two devices', () => {
  it('combine edits of the same word', async () => {
    await run('upload');
    const other = await dumpDevice();
    await edit(0, { notes: 'One' });
    await run();
    await loadDevice(other);
    await edit(0, { source: 'Two' });
    await run();
    expect(await db.words.get(words[0].id)).toMatchObject({ notes: 'One', source: 'Two' });
    expect(await serverLibrary()).toBe(await library());
    expect(await hasPendingChanges((await readSyncState())!)).toBe(false);
    expect((await recoveryCopies(A)).map((copy) => copy.label).sort()).toEqual([
      'local-merge',
      'migration',
      'remote-merge',
    ]);
    await expectSound();
  });

  /** Both devices renamed one word; the first one's name is in the account. */
  async function conflicting(large = false) {
    await run('upload');
    const other = await dumpDevice();
    await edit(0, { meanings: ['first'] });
    await edit(1, { notes: 'Only here' });
    await run();
    await loadDevice(other);
    if (large) await admin('update public.learning_row_heads set bytes=60000000');
    await edit(0, { meanings: ['second'] });
    await edit(2, { notes: 'Only there' });
    await db.attempts.put(attempt(3));
    await expect(run()).rejects.toThrow('Conflicting offline changes');
    const binding = (await readSyncState())!;
    const review = (await reviewConflict(A))!;
    expect(review.conflicts?.length).toBeGreaterThan(0);
    return { library: await libraryIdentity(binding), conflictRevision: review.revision, review };
  }
  it('never presents a projected conflict as a restorable library', async () => {
    await conflicting(true);
    const copies = await recoveryCopies(A);
    const extracts = copies.filter((c) => c.partial);
    expect(extracts).toHaveLength(2);
    for (const copy of extracts) {
      expect(copyLabel(copy)).toContain('Partial history');
      const file = await recoveryFile(copy);
      const data = await unpackJson<{ format: string; records: unknown }>({
        gzip: true,
        data: new Uint8Array(await file.file.arrayBuffer()),
      });
      expect(file.name).toMatch(/^kotoba-changes-/);
      expect(data.format).toBe('kotoba-sync-extract');
      expect(() => validateBackup(data)).toThrow();
    }
    const original = copies.find((c) => c.label === 'migration')!;
    const whole = await readBackup((await recoveryFile(original)).file);
    expect(whole.counts.words).toBe((await recoverySnapshot(original.key))!.words.length);
  });
  it('a conflict keeps both versions and combines by choice', async () => {
    const { review, ...confirmation } = await conflicting();
    await expect(run()).rejects.toThrow('Resolve them in Settings');
    const choices = Object.fromEntries(review.conflicts!.map((c) => [c.id, 'local' as const]));
    await run('combine', small, { ...confirmation, choices });
    expect((await readSyncState())!.conflict).toBeUndefined();
    expect((await db.words.get(words[0].id))!.meanings).toEqual(['second']);
    expect((await db.words.get(words[1].id))!.notes).toBe('Only here');
    expect((await db.words.get(words[2].id))!.notes).toBe('Only there');
    expect(await serverLibrary()).toBe(await library());
    await expectSound();
  });
  it('a conflict can keep this device’s version', async () => {
    const { review: _review, ...confirmation } = await conflicting();
    const before = await library();
    await run('local', small, confirmation);
    expect(await library()).toBe(before);
    expect(await serverLibrary()).toBe(before);
    await expectSound();
  });
  it('a conflict can use the account version', async () => {
    const { review: _review, ...confirmation } = await conflicting();
    const account = await serverLibrary();
    await run('remote', small, confirmation);
    expect(await library()).toBe(account);
    expect(await serverLibrary()).toBe(account);
    expect(await hasPendingChanges((await readSyncState())!)).toBe(false);
  });
  it('a decision about a library that changed meanwhile is refused', async () => {
    const { review: _review, ...confirmation } = await conflicting();
    await edit(5, { notes: 'Later' });
    await expect(run('remote', small, confirmation)).rejects.toThrow('changed');
    expect((await db.words.get(words[5].id))!.notes).toBe('Later');
  });

  it('a device with another library connects only by decision', async () => {
    await run('upload');
    const account = await serverLibrary();
    await fresh();
    await db.words.put({ ...words[0], id: 'own-word', japanese: '別' });
    await run('connect');
    const binding = (await readSyncState())!;
    const review = (await reviewConflict(A))!;
    expect(review.whole).toBeTruthy();
    expect(await db.words.count()).toBe(1);
    await run('remote', small, {
      library: await libraryIdentity(binding),
      conflictRevision: review.revision,
    });
    expect(await library()).toBe(account);
  });
  it('a device holding the same library connects without a decision', async () => {
    await run('upload');
    const own = await db.settings.get('user');
    await db.syncRows.clear();
    await db.deviceState.clear();
    await db.settings.put({ ...own!, theme: 'dark' });
    await run('connect');
    expect((await readSyncState())!.conflict).toBeUndefined();
    expect((await db.settings.get('user'))!.theme).toBe('dark');
    expect(await hasPendingChanges((await readSyncState())!)).toBe(false);
  });

  it('converge after any order of edits, answers, deletions and exchanges', async () => {
    let seed = 7;
    const random = (n: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % n;
    };
    await run('upload', {});
    await run('sync', {});
    const devices = [await dumpDevice(), await dumpDevice()];
    let serial = 0;
    for (let step = 0; step < 24; step++) {
      const device = random(2);
      await loadDevice(devices[device]);
      for (let i = random(3); i >= 0; i--) {
        const kind = random(4);
        serial++;
        // Each device edits fields of its own, so nothing needs a decision.
        if (kind === 0)
          await edit(random(10), device ? { source: `s${serial}` } : { notes: `n${serial}` });
        else if (kind === 1)
          await db.attempts.put({
            ...attempt(serial),
            id: `answer-${serial}`,
            sessionId: `s-${device}-${serial}`,
          });
        else if (kind === 2)
          await db.words.put({ ...words[0], id: `new-${serial}`, japanese: `語${serial}` });
        else await db.words.delete(`new-${1 + random(serial)}`);
      }
      await run('sync', {});
      expect(await serverLibrary()).toBe(await library());
      await expectSound();
      devices[device] = await dumpDevice();
    }
    const results = [];
    for (const device of devices) {
      await loadDevice(device);
      await run('retry', {});
      results.push(await library());
    }
    await loadDevice(devices[0]);
    await run('sync', {});
    expect(await library()).toBe(results[1]);
  }, 60_000);
});

describe('interruptions', () => {
  it('an interrupted first upload continues with the missing parts', async () => {
    failOnce('put_learning_part_v177', 4);
    await expect(run('upload')).rejects.toThrow('could not reach the server');
    expect(await rows('select * from public.learning_rows')).toHaveLength(0);
    expect(await rows('select part from public.learning_upload_parts')).toHaveLength(3);
    expect(await readSyncState()).toBeUndefined();
    state.before = undefined;
    state.calls = [];
    await run('upload');
    const { parts } = await createRowRemote(A, small).prepare(
      (await db.syncRows.toArray()).map(({ key, text }) => ({
        table: key.split('/')[0],
        id: '',
        text,
        hash: '',
      })),
    );
    expect(count('put_learning_part_v177')).toBeLessThan(parts.length);
    expect(await serverLibrary()).toBe(await library());
    expect(await revision()).toBe(1);
  });

  it('an interrupted later upload resumes under the same operation', async () => {
    await run('upload');
    await db.words.toCollection().modify((word) => {
      word.notes = 'A longer note that needs several parts to be sent to the account. '.repeat(4);
    });
    failOnce('put_learning_part_v177', 3);
    await expect(run()).rejects.toThrow('could not reach the server');
    const [operation] = await rows<{ operation_id: string }>(
      'select distinct operation_id from public.learning_upload_parts',
    );
    state.before = undefined;
    await run();
    expect(
      await rows(
        `select * from public.learning_snapshot_receipts where operation_id = '${operation.operation_id}'`,
      ),
    ).toHaveLength(1);
    expect(await serverLibrary()).toBe(await library());
  });

  /** The commit succeeds, its answer never arrives. */
  const losing = (): RowRemote => {
    const remote = createRowRemote(A, small);
    return {
      ...remote,
      commit: async (...args) => {
        await remote.commit(...args);
        throw new Error('Network lost after commit');
      },
    };
  };
  const quiet = { stage: () => {}, current: () => {} };
  it('a lost acknowledgement is recovered from the receipt, later edits stay pending', async () => {
    await run('upload');
    await edit(2, { notes: 'Once' });
    await expect(runSync(A, 'sync', undefined, quiet, losing())).rejects.toThrow('Network lost');
    await edit(3, { notes: 'Later' });
    await run();
    expect(await revision()).toBe(3);
    expect(await serverLibrary()).toBe(await library());
    await expectSound();
  });
  it('a lost acknowledgement whose receipt expired makes no conflict', async () => {
    await run('upload');
    await edit(2, { meanings: ['sent'] });
    await expect(runSync(A, 'sync', undefined, quiet, losing())).rejects.toThrow('Network lost');
    await admin('delete from public.learning_snapshot_receipts');
    await edit(2, { meanings: ['sent'], notes: 'Later' });
    await run().catch(() => {});
    await run().catch(() => {});
    expect((await db.words.get(words[2].id))!.notes).toBe('Later');
    expect((await readSyncState())!.conflict).toBeUndefined();
    expect(await serverLibrary()).toBe(await library());
  });
  it('a repeated operation answers its revision; another content under its ID is refused', async () => {
    await run('upload');
    const [receipt] = await rows<{ operation_id: string; content_hash: string }>(
      'select operation_id, content_hash from public.learning_snapshot_receipts',
    );
    await asUser(A);
    const again = (hash: string) =>
      pgOf().query<{ r: number }>(
        `select public.commit_learning_rows_v177(0, '${receipt.operation_id}', '${hash}', 1, '') as r`,
      );
    expect((await again(receipt.content_hash)).rows[0].r).toBe(1);
    await expect(again('0'.repeat(64))).rejects.toThrow('reused with different content');
  });

  it('an interrupted full download continues after the pages already read', async () => {
    await run('upload');
    const expected = await library();
    await fresh();
    failOnce('pull_learning_rows_v177', 3);
    await expect(run('connect')).rejects.toThrow('could not reach the server');
    expect(await db.words.count()).toBe(0);
    state.before = undefined;
    state.calls = [];
    await run('connect');
    expect(count('pull_learning_rows_v177')).toBeLessThan(Math.ceil((words.length + 2) / 5));
    expect(await library()).toBe(expected);
    expect(await db.deviceState.where('key').startsWith('sync-download').count()).toBe(0);
  });

  it('changes and deletions made while pages are read are all included', async () => {
    await run('upload');
    const ids = words.map((w) => w.id).sort();
    let changed = false;
    state.before = async (name, args) => {
      if (changed || name !== 'pull_learning_rows_v177' || !args.after_id) return;
      changed = true;
      await commitDirectly(1, {
        upsert: [{ ...words.find((w) => w.id === ids.at(-1))!, notes: 'Meanwhile' }],
        remove: [ids[0], ids.at(-2)!],
      });
    };
    await fresh();
    await run('connect');
    expect(changed).toBe(true);
    expect(await db.words.count()).toBe(words.length - 2);
    expect((await db.words.get(ids.at(-1)!))!.notes).toBe('Meanwhile');
    expect(await revision()).toBe(2);
    await expectSound();
  });

  it('an edit made while an exchange is applied is never overwritten', async () => {
    await run('upload');
    const other = await dumpDevice();
    await edit(0, { notes: 'Remote' });
    await run();
    await loadDevice(other);
    const remote = createRowRemote(A, small);
    let once = true;
    const racing: RowRemote = {
      ...remote,
      verify: async () => {
        await remote.verify();
      },
    };
    const transaction = db.transaction.bind(db) as (...args: unknown[]) => unknown;
    const spy = vi.spyOn(db, 'transaction').mockImplementation(((...args: unknown[]) => {
      const write =
        args[0] === 'rw' && Array.isArray(args[1]) && args[1].length === db.tables.length;
      if (!write || !once) return transaction(...args);
      once = false;
      return edit(4, { notes: 'Meanwhile' }).then(() => transaction(...args));
    }) as never);
    await expect(runSync(A, 'sync', undefined, quiet, racing)).rejects.toThrow(
      'Local data changed',
    );
    spy.mockRestore();
    await run();
    expect((await db.words.get(words[0].id))!.notes).toBe('Remote');
    expect((await db.words.get(words[4].id))!.notes).toBe('Meanwhile');
    expect(await serverLibrary()).toBe(await library());
  });

  it('damaged acknowledged rows are read again; the library is not touched', async () => {
    await run('upload');
    await run();
    const before = await library();
    await db.syncRows.update(`words/${words[0].id}`, {
      text: canonical({ ...words[0], notes: '?' }),
    });
    await db.syncRows.delete(`words/${words[1].id}`);
    const binding = (await readSyncState())!;
    await db.deviceState.put({
      key: 'sync-state',
      value: { ...binding, rows: { ...binding.rows, digest: 'f'.repeat(16) } },
    });
    await run();
    expect(await library()).toBe(before);
    expect(await revision()).toBe(1);
    await expectSound();
    // Also when another device changed the account meanwhile.
    await db.syncRows.delete(`words/${words[3].id}`);
    await commitDirectly(1, { upsert: [{ ...words[5], notes: 'Remote' }], remove: [] });
    await run();
    expect((await db.words.get(words[5].id))!.notes).toBe('Remote');
    await run('retry');
    expect(await db.words.count()).toBe(words.length);
    await expectSound();
  });
});

describe('adoption, earlier versions and rollback', () => {
  it('moves an account over after a clean synchronization; earlier writers are refused', async () => {
    await legacy().connect(true);
    const old = await dumpDevice();
    await run();
    expect(await revision()).toBe(2);
    expect((await readSyncState())!.base).toBe('');
    expect(await serverLibrary()).toBe(await library());
    await expectSound();
    await edit(0, { notes: 'New client' });
    await run();
    // A device still on whole snapshots keeps its edit and is told to update.
    await loadDevice(old);
    setSyncLimit(MAX_SYNC_BYTES);
    await edit(1, { notes: 'Old client' });
    await expect(legacy().sync()).rejects.toThrow('Update Kotoba before synchronizing');
    expect((await db.words.get(words[1].id))!.notes).toBe('Old client');
    // After its update it combines both changes.
    await run();
    expect((await db.words.get(words[0].id))!.notes).toBe('New client');
    expect((await db.words.get(words[1].id))!.notes).toBe('Old client');
    expect(await serverLibrary()).toBe(await library());
    await expectSound();
  });
  it('an interrupted or unacknowledged adoption finishes later, and synchronization works meanwhile', async () => {
    await legacy().connect(true);
    failOnce('put_learning_part_v177', 3);
    await run();
    expect((await readSyncState())!.rows).toBeUndefined();
    expect(await rows('select * from public.learning_row_heads')).toHaveLength(0);
    state.before = undefined;
    const remote = createRowRemote(A, small);
    await runSync(A, 'sync', undefined, quiet(), {
      ...remote,
      commit: async (...args) => {
        await remote.commit(...args);
        throw new TypeError('lost');
      },
    });
    expect((await readSyncState())!.rows).toBeUndefined();
    await edit(0, { notes: 'After' });
    await run();
    expect(await revision()).toBe(3);
    expect(await serverLibrary()).toBe(await library());
    await expectSound();
  });
  it('without the functions everything stays as it was, and the question is not repeated', async () => {
    await legacy().connect(true);
    try {
      await admin(readFileSync(revert, 'utf8'));
      state.calls = [];
      await edit(0, { notes: 'Snapshot' });
      await run();
      await run();
      expect(count('pull_learning_rows_v177')).toBe(1);
      expect(await revision()).toBe(2);
      expect((await readSyncState())!.rows).toBeUndefined();
    } finally {
      await admin(readFileSync(rowMigration, 'utf8'));
    }
  });
  it('rollback returns the current library to a snapshot, with changes made meanwhile', async () => {
    await legacy().connect(true);
    await run();
    await edit(0, { notes: 'Before rollback' });
    await run();
    const expected = await library();
    try {
      await admin(readFileSync(revert, 'utf8'));
      await edit(1, { notes: 'Unsent' });
      await run();
      await run();
      forgetMissing();
      const { snapshot } = await createTransport(A).pull(true);
      expect(content(snapshot!)).toBe(await library());
      expect(await library()).not.toBe(expected);
      expect((await readSyncState())!.rows).toBeUndefined();
      expect(await db.syncRows.count()).toBe(0);
    } finally {
      await admin(readFileSync(rowMigration, 'utf8'));
    }
    // Rolled out again, the account moves over again.
    forgetMissing();
    await run();
    expect((await readSyncState())!.rows).toBeDefined();
    await expectSound();
  });
  it('a service that lost its functions for a moment sends no device back', async () => {
    await run('upload');
    try {
      await admin('alter function public.pull_learning_rows_v177 rename to hidden');
      await expect(run()).rejects.toThrow('not available');
      expect((await readSyncState())!.rows).toBeDefined();
    } finally {
      await admin('alter function public.hidden rename to pull_learning_rows_v177');
    }
  });
});
const quiet = () => ({ stage: () => {}, current: () => {} });

describe('boundaries', () => {
  it('refuses an incompatible account even when the revision has not changed', async () => {
    await run('upload');
    const before = await library();
    await admin('update public.learning_row_heads set format = 17');
    await expect(run()).rejects.toThrow('Update Kotoba');
    expect(await library()).toEqual(before);
  });
  it('one account can neither read, extend nor commit another account’s upload', async () => {
    await run('upload');
    const operation = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const text = '{"format":"kotoba-rows","tables":{}}';
    await asUser(A);
    await pgOf().exec(
      `select public.put_learning_part_v177('${operation}', 0, '${text}', encode(sha256(convert_to('${text}','UTF8')),'hex'))`,
    );
    await asUser(B);
    const ask = async (sql: string) => (await pgOf().query<{ v: unknown }>(sql)).rows[0].v;
    expect(await ask(`select public.learning_parts_v177('${operation}') as v`)).toEqual({});
    expect(await ask('select public.pull_learning_rows_v177(0) as v')).toEqual({
      revision: 0,
      rows: null,
    });
    await expect(
      pgOf().query(
        `select public.commit_learning_rows_v177(0, '${operation}', 'x', 0, '${'0'.repeat(16)}', part_count => 1, complete => true)`,
      ),
    ).rejects.toThrow('incomplete');
    for (const table of ['learning_rows', 'learning_row_heads', 'learning_upload_parts'])
      await expect(pgOf().query(`select * from public.${table}`)).rejects.toThrow(
        'permission denied',
      );
    await pgOf().exec('reset role; set role anon');
    await expect(pgOf().query('select public.pull_learning_rows_v177(0)')).rejects.toThrow(
      'permission denied',
    );
    await pgOf().exec(
      `reset role; set request.jwt.claim.sub = '${A}'; set request.jwt.claim.anonymous = 'true'; set role authenticated`,
    );
    await expect(pgOf().query('select public.pull_learning_rows_v177(0)')).rejects.toThrow(
      'Account required',
    );
  });

  it('rolls back changes beyond the live account limit and keeps unsent work', async () => {
    await run('upload');
    // Simulate the head at the byte ceiling without allocating a full-size library.
    await admin('update public.learning_row_heads set bytes=201326592');
    const before = await serverLibrary();
    await edit(0, { notes: 'A new local note over the byte limit' });
    await expect(run()).rejects.toThrow('192 MiB account limit');
    expect(await serverLibrary()).toEqual(before);
    expect((await db.words.get(words[0].id))?.notes).toContain('new local note');
    expect(await rows('select revision::int from public.learning_row_heads')).toEqual([
      { revision: 1 },
    ]);
  });
  it('bounds pending uploads across operations, allows replacement and reclaims stale parts', async () => {
    const id = crypto.randomUUID();
    // Repeated text compresses in TOAST. The limit covers logical UTF-8 bytes.
    await admin(`insert into public.learning_upload_parts(user_id,operation_id,part,payload_text,content_hash)
      select '${A}','${id}', n, repeat('x',8388608), 'old' from generate_series(0,31) n`);
    await asUser(A);
    const put = (op: string, part: number) =>
      pgOf().query(
        "select public.put_learning_part_v177($1,$2,'x',encode(sha256(convert_to('x','UTF8')),'hex'))",
        [op, part],
      );
    await expect(put(crypto.randomUUID(), 0)).rejects.toThrow('staging limit');
    await put(id, 0);
    await put(crypto.randomUUID(), 0);
    await admin("update public.learning_upload_parts set created_at=now()-interval '2 days'");
    await asUser(A);
    await put(crypto.randomUUID(), 0);
    expect(await rows('select part from public.learning_upload_parts')).toEqual([{ part: 0 }]);
  });
  it('refuses a wrong revision, wrong totals and malformed changes without a partial write', async () => {
    await run('upload');
    await asUser(A);
    await expect(
      pgOf().query(
        "select public.commit_learning_rows_v177(1, gen_random_uuid(), 'x', null, '0000000000000000')",
      ),
    ).rejects.toThrow('Missing commit fields');
    const stored = 'select * from public.learning_rows order by table_name, row_id';
    const before = await rows(stored);
    const row = { ...words[0], notes: 'x' };
    await expect(commitDirectly(7, { upsert: [row], remove: [] })).rejects.toThrow(
      'Revision conflict',
    );
    await expect(commitDirectly(1, { upsert: [row], remove: [] }, { live: 1 })).rejects.toThrow(
      'not the one expected',
    );
    for (const tables of [
      { unknown: { upsert: [row], hashes: ['0'.repeat(16)], remove: [] } },
      { words: { upsert: [row], hashes: [], remove: [] } },
      { words: { upsert: [row], hashes: ['zz'], remove: [] } },
      { words: { upsert: [row, row], hashes: ['0'.repeat(16), '0'.repeat(16)], remove: [] } },
      { settings: { upsert: [], hashes: [], remove: ['user'] } },
      {
        metadata: {
          upsert: [{ key: 'study-time-generation', value: 'g' }],
          hashes: ['0'.repeat(16)],
          remove: [],
        },
      },
    ])
      await expect(commitDirectly(1, tables, { raw: true })).rejects.toThrow();
    expect(await rows(stored)).toEqual(before);
  });

  it('an unreadable row from the account changes nothing here', async () => {
    await run('upload');
    const before = await library();
    await commitDirectly(1, { upsert: [{ id: 'broken' } as never], remove: [] });
    await expect(run()).rejects.toMatchObject({ name: 'ZodError' });
    expect(await library()).toBe(before);
    expect(await revision()).toBe(1);
  });

  it('splits rows without dividing or losing one', () => {
    const parts = rowParts(
      [
        ...words.map((w) => ({ table: 'words', id: w.id, text: canonical(w), hash: 'h' })),
        { table: 'packs', id: 'gone', text: null, hash: '' },
      ],
      1500,
    ).map(
      (text) =>
        JSON.parse(text) as {
          tables: Record<string, { upsert: { id: string }[]; remove: string[] }>;
        },
    );
    expect(parts.length).toBeGreaterThan(4);
    expect(parts[0].tables.packs.remove).toEqual(['gone']);
    expect(parts.flatMap((p) => p.tables.words?.upsert ?? []).map((w) => w.id)).toEqual(
      words.map((w) => w.id),
    );
  });
  it('hashes differ for one changed character and for the same text under another key', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 20_000; i++) seen.add(rowHash(`attempts/${i}`, 'same'));
    for (let i = 0; i < 20_000; i++) seen.add(rowHash('attempts/x', `answer ${i}`));
    expect(seen.size).toBe(40_000);
  });
});

/** Commits rows as another device of account A would. */
async function commitDirectly(
  at: number,
  change: { upsert: { id: string }[]; remove: string[] } | object,
  options: { live?: number; raw?: boolean } = {},
) {
  const words = change as { upsert: { id: string }[]; remove: string[] };
  const hashes = options.raw
    ? []
    : words.upsert.map((row) => rowHash(`words/${row.id}`, canonical(row)));
  const tables = options.raw ? change : { words: { ...words, hashes } };
  // The totals the account will have, worked out in the database itself.
  const touched = options.raw ? [] : [...words.remove, ...words.upsert.map((row) => row.id)];
  const [total] = await rows<{ n: number; d: string }>(
    `select count(*)::int as n, lpad(to_hex(coalesce(bit_xor(x.hash), 0)), 16, '0') as d from (
       select hash from public.learning_rows where data is not null and not (table_name = 'words' and row_id = any(array[${touched.map((id) => `'${id}'`).join(',')}]::text[]))
       union all select ('x' || h)::bit(64)::bigint from unnest(array[${hashes.map((h) => `'${h}'`).join(',')}]::text[]) h) x`,
  );
  const text = JSON.stringify({ format: 'kotoba-rows', tables });
  await asUser(A);
  await pgOf().query(
    `select public.commit_learning_rows_v177($1, $2, encode(sha256(convert_to(encode(sha256(convert_to($3,'UTF8')),'hex'),'UTF8')),'hex'), $4, $5, $3)`,
    [at, crypto.randomUUID(), text, options.live ?? total.n, total.d],
  );
}
type Device = Map<string, unknown[]>;
async function dumpDevice(): Promise<Device> {
  const device: Device = new Map();
  for (const table of db.tables) device.set(table.name, await table.toArray());
  return device;
}
async function loadDevice(device: Device) {
  // The change log is numbered by the database, so a device is restored into a new one.
  await db.delete();
  await db.open();
  await db.transaction('rw', db.tables, async () => {
    for (const table of db.tables)
      if (table.name !== 'changeLog') await table.bulkPut(device.get(table.name)!);
  });
  await db.changeLog.clear();
  await db.changeLog.bulkPut(device.get('changeLog') as never);
}
