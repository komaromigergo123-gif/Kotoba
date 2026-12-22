import { PGlite } from '@electric-sql/pglite';
import { readdirSync, readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Backup } from '../backup/snapshot';
import { createBackup } from '../backup/snapshot';
import { db, initialize } from '../db/database';
import { defaultSettings, now } from '../domain/models';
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
import { hasPendingChanges, readSyncState, SyncEngine } from './engine';
import { createRowTransport, deltaParts, forgetRows, selectTransport } from './rowTransport';
import { content, MAX_SYNC_BYTES, nearSyncLimit, setSyncLimit, snapshotDelta } from './snapshot';
import { createTransport } from './transport';

const pending = 'supabase/pending/20261222120000_incremental_history_v0170.sql';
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
  await pg.exec(readFileSync(pending, 'utf8'));
}, 60000);
afterAll(async () => {
  await pgOf().close();
});
beforeEach(async () => {
  state.user = A;
  state.before = undefined;
  state.calls = [];
  setSyncLimit(MAX_SYNC_BYTES);
  forgetRows();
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
  forgetRows();
}
const words = starterWords()
  .slice(0, 20)
  .map((word) => ({ ...word, packIds: [] }));
const small = { pageRows: 5, partBytes: 2000 };
const engine = (options = small) =>
  new SyncEngine(createRowTransport(state.user, options), state.user);
const legacyEngine = () => new SyncEngine(createTransport(state.user), state.user);
const library = async () => content(await createBackup());
/** The library another device would download completely. */
async function serverLibrary() {
  forgetRows();
  return content((await createRowTransport(state.user, small).pull(true)).snapshot!);
}

describe('uploads and downloads', () => {
  it('uploads in parts, commits atomically and gives another device the same library', async () => {
    await engine().connect(true);
    expect(state.calls.filter((name) => name === 'put_learning_part_v17').length).toBeGreaterThan(
      3,
    );
    expect(await serverLibrary()).toBe(await library());
    const before = await library();
    await fresh();
    await engine().connect();
    expect(await library()).toBe(before);
    expect(await rows('select * from public.learning_upload_parts')).toHaveLength(0);
  });

  it('later changes transfer only the changed rows, deletions included', async () => {
    await engine().connect(true);
    const snapshot = await dumpDevice();
    await db.words.update(words[0].id, { notes: 'Edited', updatedAt: now() });
    await db.words.delete(words[1].id);
    await engine().sync();
    expect(
      await rows(
        'select row_id, data is null as gone from public.learning_rows where revision = 2 order by gone',
      ),
    ).toEqual([
      { row_id: words[0].id, gone: false },
      { row_id: words[1].id, gone: true },
    ]);
    const after = await library();
    // The other device still holds revision 1 and reads just those two rows.
    await loadDevice(snapshot);
    state.calls = [];
    await engine({ ...small, pageRows: 100 }).sync();
    expect(state.calls.filter((name) => name === 'pull_learning_rows_v17')).toHaveLength(1);
    expect(await library()).toBe(after);
    state.calls = [];
    await engine().sync(true);
    expect(state.calls).toEqual(['learning_head_v17']);
  });

  it('two devices combine their changes over rows as over snapshots', async () => {
    await engine().connect(true);
    const other = await dumpDevice();
    await db.words.update(words[0].id, { notes: 'One', updatedAt: now() });
    await engine().sync();
    await loadDevice(other);
    await db.words.update(words[0].id, { source: 'Two', updatedAt: now() });
    await engine().sync();
    expect(await db.words.get(words[0].id)).toMatchObject({ notes: 'One', source: 'Two' });
    expect(await serverLibrary()).toBe(await library());
    expect(await hasPendingChanges((await readSyncState())!)).toBe(false);
  });

  it('a study-time replacement must be explicit', async () => {
    await engine().connect(true);
    await db.metadata.put(freshGeneration());
    await engine().sync();
    expect(await serverLibrary()).toBe(await library());
  });
});

describe('interruptions', () => {
  const failOnce = (name: string, nth: number) => {
    let seen = 0;
    state.before = (called) => {
      if (called === name && ++seen === nth) throw new Error('offline');
    };
  };
  it('an interrupted first upload continues with the missing parts', async () => {
    failOnce('put_learning_part_v17', 4);
    await expect(engine().connect(true)).rejects.toThrow('could not reach the server');
    // Nothing of an uncommitted upload is visible.
    expect(await rows('select * from public.learning_rows')).toHaveLength(0);
    const held = (await rows('select part from public.learning_upload_parts')).length;
    expect(held).toBe(3);
    state.before = undefined;
    state.calls = [];
    await engine().connect(true);
    const total = state.calls.filter((name) => name === 'put_learning_part_v17').length;
    expect(total).toBeGreaterThan(0);
    expect(state.calls.filter((name) => name === 'learning_parts_v17')).toHaveLength(1);
    expect(await serverLibrary()).toBe(await library());
    expect(
      (await rows<{ revision: number }>('select revision from public.learning_row_heads'))[0]
        .revision,
    ).toBe(1);
  });

  it('an interrupted later upload resumes under the same operation', async () => {
    await engine().connect(true);
    await db.words.toCollection().modify((word) => {
      word.notes = 'A longer note that needs several parts to be sent to the account. '.repeat(4);
    });
    failOnce('put_learning_part_v17', 3);
    await expect(engine().sync()).rejects.toThrow('could not reach the server');
    const [operation] = await rows<{ operation_id: string }>(
      'select distinct operation_id from public.learning_upload_parts',
    );
    state.before = undefined;
    await engine().sync();
    expect(
      await rows(
        `select * from public.learning_snapshot_receipts where operation_id = '${operation.operation_id}'`,
      ),
    ).toHaveLength(1);
    expect(await serverLibrary()).toBe(await library());
  });

  it('a lost acknowledgement is recovered from the receipt and never applied twice', async () => {
    await engine().connect(true);
    await db.attempts.clear();
    await db.words.update(words[2].id, { notes: 'Once', updatedAt: now() });
    const transport = createRowTransport(A, small);
    const push = transport.push.bind(transport);
    transport.push = async (...args) => {
      await push(...args);
      throw new Error('Network lost after commit');
    };
    await expect(new SyncEngine(transport, A).sync()).rejects.toThrow('Network lost');
    await engine().sync();
    expect((await readSyncState())!.revision).toBe(2);
    // The server answers a repeated commit with the revision it already made.
    const [receipt] = await rows<{ operation_id: string; content_hash: string }>(
      'select operation_id, content_hash from public.learning_snapshot_receipts order by revision desc limit 1',
    );
    await asUser(A);
    const again = (hash: string) =>
      pgOf().query<{ r: number }>(
        `select public.commit_learning_changes_v17(1, '${receipt.operation_id}', 1, '${hash}') as r`,
      );
    expect((await again(receipt.content_hash)).rows[0].r).toBe(2);
    await expect(again('0'.repeat(64))).rejects.toThrow('reused with different content');
  });

  it('an interrupted full download continues after the pages already read', async () => {
    await engine().connect(true);
    const expected = await library();
    await fresh();
    failOnce('pull_learning_rows_v17', 3);
    await expect(engine().connect()).rejects.toThrow('could not reach the server');
    expect(await db.words.count()).toBe(0);
    state.before = undefined;
    state.calls = [];
    forgetRows();
    await engine().connect();
    const total = Math.ceil((words.length + 2) / small.pageRows);
    expect(state.calls.filter((n) => n === 'pull_learning_rows_v17').length).toBeLessThan(total);
    expect(await library()).toBe(expected);
    expect(await db.deviceState.where('key').startsWith('sync-download').count()).toBe(0);
  });

  it('changes and deletions made while pages are read are all included', async () => {
    await engine().connect(true);
    const target = words.map((w) => w.id).sort();
    let changed = false;
    state.before = async (name, args) => {
      if (changed || name !== 'pull_learning_rows_v17' || !args.after_id) return;
      changed = true;
      const delta = {
        format: 'kotoba-delta',
        tables: {
          words: {
            upsert: [{ ...words.find((w) => w.id === target.at(-1))!, notes: 'Meanwhile' }],
            remove: [target[0], target.at(-2)],
          },
        },
      };
      await commitDirectly(1, delta);
    };
    await fresh();
    await engine().connect();
    expect(changed).toBe(true);
    expect(await db.words.count()).toBe(words.length - 2);
    expect((await db.words.get(target.at(-1)!))!.notes).toBe('Meanwhile');
    expect((await readSyncState())!.revision).toBe(2);
  });

  it('a gap is detected and repaired by one complete download; a persistent gap changes nothing', async () => {
    await engine().connect(true);
    const old = await dumpDevice();
    await db.words.update(words[0].id, { notes: 'New', updatedAt: now() });
    await engine().sync();
    const expected = await library();
    await loadDevice(old);
    // This device's record of revision 1 lost a row, so applying the changes leaves a gap.
    const stored = (await readSyncState())!;
    const base = JSON.parse(stored.base) as Backup;
    base.words = base.words.slice(1);
    await db.deviceState.put({ key: 'sync-state', value: { ...stored, base: content(base) } });
    const remote = await createRowTransport(A, small).pull(false, 1, {
      revision: 1,
      content: content(base),
      version: 16,
    });
    expect(content(remote.snapshot!)).toBe(expected);
    await admin('update public.learning_row_heads set live_rows = live_rows + 1');
    forgetRows();
    const before = await library();
    await expect(createRowTransport(A, small).pull(true)).rejects.toThrow('incomplete');
    expect(await library()).toBe(before);
  });
});

describe('adoption, earlier versions and rollback', () => {
  it('an existing snapshot account continues at its revision, and earlier writers are refused', async () => {
    await legacyEngine().connect(true);
    const old = await dumpDevice();
    // Reading with the new client adopts nothing.
    await engine().sync();
    expect(await rows('select * from public.learning_row_heads')).toHaveLength(0);
    await db.words.update(words[0].id, { notes: 'New client', updatedAt: now() });
    await engine().sync();
    expect((await readSyncState())!.revision).toBe(2);
    expect(await serverLibrary()).toBe(await library());
    // A device still on whole snapshots keeps its edit and is told to update.
    await loadDevice(old);
    setSyncLimit(MAX_SYNC_BYTES);
    await db.words.update(words[1].id, { notes: 'Old client', updatedAt: now() });
    await expect(legacyEngine().sync()).rejects.toThrow('Update Kotoba before synchronizing');
    expect((await db.words.get(words[1].id))!.notes).toBe('Old client');
    // After its update it combines both changes.
    await engine().sync();
    expect((await db.words.get(words[0].id))!.notes).toBe('New client');
    expect((await db.words.get(words[1].id))!.notes).toBe('Old client');
  });

  it('rollback returns the current library to a snapshot that both versions synchronize', async () => {
    await legacyEngine().connect(true);
    await db.words.update(words[0].id, { notes: 'Before rollback', updatedAt: now() });
    await engine().sync();
    const expected = await library();
    try {
      await admin(readFileSync('supabase/recovery/revert_incremental_history_v0170.sql', 'utf8'));
      setSyncLimit(MAX_SYNC_BYTES);
      const transport = await selectTransport(A, true);
      expect(transport.resumesUploads).toBeUndefined();
      expect(content((await transport.pull(true)).snapshot!)).toBe(expected);
      await db.words.update(words[0].id, { notes: 'After rollback', updatedAt: now() });
      await new SyncEngine(transport, A).sync();
      expect((await readSyncState())!.revision).toBe(3);
    } finally {
      await admin(readFileSync(pending, 'utf8'));
    }
  });

  it('the released build never asks for the incremental functions', async () => {
    const transport = await selectTransport(A);
    expect(transport.resumesUploads).toBeUndefined();
    expect(state.calls).toEqual([]);
    expect((await selectTransport(A, true)).resumesUploads).toBe(true);
  });
});

describe('the whole-snapshot limit', () => {
  it('refuses an oversized snapshot without losing anything, while rows keep synchronizing', async () => {
    await legacyEngine().connect(true);
    const size = (await readSyncState())!.bytes!;
    expect(size).toBeGreaterThan(1000);
    setSyncLimit(size + 200);
    expect(nearSyncLimit(size)).toBe(true);
    await db.words.update(words[0].id, { notes: 'x'.repeat(400), updatedAt: now() });
    await expect(legacyEngine().sync()).rejects.toThrow('exceeds');
    expect((await db.words.get(words[0].id))!.notes).toHaveLength(400);
    expect((await readSyncState())!.revision).toBe(1);
    await engine().sync();
    expect((await readSyncState())!.revision).toBe(2);
    expect(await serverLibrary()).toBe(await library());
  });
});

describe('boundaries', () => {
  it('one account can neither read, extend nor commit another account’s upload', async () => {
    await engine().connect(true);
    const operation = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    await asUser(A);
    const text = '{"format":"kotoba-delta","tables":{}}';
    const hash = "encode(sha256(convert_to('" + text + "','UTF8')),'hex')";
    await pgOf().exec(`select public.put_learning_part_v17('${operation}', 0, '${text}', ${hash})`);
    await asUser(B);
    const ask = async (sql: string) => (await pgOf().query<{ v: unknown }>(sql)).rows[0].v;
    expect(await ask('select public.learning_head_v17() as v')).toBeNull();
    expect(await ask(`select public.learning_parts_v17('${operation}') as v`)).toEqual({});
    expect(await ask('select public.pull_learning_rows_v17(0, 100) as v')).toEqual({
      rows: [],
      more: false,
    });
    await expect(
      pgOf().query(`select public.commit_learning_changes_v17(0, '${operation}', 1, 'x')`),
    ).rejects.toThrow('incomplete');
    for (const table of ['learning_rows', 'learning_row_heads', 'learning_upload_parts'])
      await expect(pgOf().query(`select * from public.${table}`)).rejects.toThrow(
        'permission denied',
      );
    await pgOf().exec('reset role; set role anon');
    await expect(pgOf().query('select public.learning_head_v17()')).rejects.toThrow(
      'permission denied',
    );
    await pgOf().exec(
      `reset role; set request.jwt.claim.sub = '${A}'; set request.jwt.claim.anonymous = 'true'; set role authenticated`,
    );
    await expect(pgOf().query('select public.learning_head_v17()')).rejects.toThrow(
      'Account required',
    );
  });

  it('rejects a wrong revision, incomplete parts and malformed changes without a partial write', async () => {
    await engine().connect(true);
    const before = await rows('select * from public.learning_rows order by table_name, row_id');
    const word = { upsert: [{ id: 'x' }], remove: [] };
    await expect(commitDirectly(7, { format: 'kotoba-delta', tables: {} })).rejects.toThrow(
      'Revision conflict',
    );
    for (const payload of [
      { format: 'kotoba-delta', tables: { words: word, unknown: word } },
      {
        format: 'kotoba-delta',
        tables: { words: { upsert: [{ id: 'x' }, { id: 'x' }], remove: [] } },
      },
      {
        format: 'kotoba-delta',
        tables: {
          words: word,
          metadata: { upsert: [{ key: 'study-time-generation', value: 'g' }], remove: [] },
        },
      },
      {
        format: 'kotoba-delta',
        tables: { words: word, settings: { upsert: [], remove: ['user'] } },
      },
      { format: 'kotoba', tables: {} },
    ])
      await expect(commitDirectly(1, payload)).rejects.toThrow();
    expect(await rows('select * from public.learning_rows order by table_name, row_id')).toEqual(
      before,
    );
  });

  it('splits a delta without dividing or losing a row', () => {
    const base = { settings: [] } as unknown as Backup;
    const next = { words: words, settings: [defaultSettings] } as unknown as Backup;
    const parts = deltaParts(snapshotDelta(base, next), 1500).map(
      (text) => JSON.parse(text) as { tables: Record<string, { upsert: { id: string }[] }> },
    );
    expect(parts.length).toBeGreaterThan(4);
    expect(parts.flatMap((p) => p.tables.words?.upsert ?? []).map((w) => w.id)).toEqual(
      words.map((w) => w.id),
    );
  });
});

/** Sends one part and commits it as account A, as another device would. */
async function commitDirectly(revision: number, payload: object) {
  const text = JSON.stringify(payload).replaceAll("'", "''");
  const operation = crypto.randomUUID();
  await asUser(A);
  await pgOf().exec(
    `select public.put_learning_part_v17('${operation}', 0, '${text}', encode(sha256(convert_to('${text}','UTF8')),'hex'));
     select public.commit_learning_changes_v17(${revision}, '${operation}', 1,
       encode(sha256(convert_to(encode(sha256(convert_to('${text}','UTF8')),'hex'),'UTF8')),'hex'));`,
  );
}
type Device = Map<string, unknown[]>;
async function dumpDevice(): Promise<Device> {
  const device: Device = new Map();
  for (const table of db.tables) device.set(table.name, await table.toArray());
  return device;
}
async function loadDevice(device: Device) {
  forgetRows();
  await db.transaction('rw', db.tables, async () => {
    for (const table of db.tables) {
      await table.clear();
      await table.bulkPut(device.get(table.name)!);
    }
  });
}

it.skipIf(!process.env.KOTOBA_BENCHMARK)(
  'measures 50,000 synthetic answers beyond the snapshot limit',
  async () => {
    const template = attempt(0);
    const count = 50_000;
    await db.attempts.bulkPut(
      Array.from({ length: count }, (_, i) => ({
        ...template,
        id: `synthetic-${i}`,
        // Padded to the size of an answer with its session's question snapshot.
        prompt: `synthetic prompt ${i} `.padEnd(900, 'x'),
      })),
    );
    const snapshot = await createBackup();
    const transport = createRowTransport(A);
    const timed = async <T>(work: () => Promise<T>) => {
      const start = performance.now();
      const value = await work();
      return [Math.round(performance.now() - start), value] as const;
    };
    const [upload, revision] = await timed(() => transport.push(0, snapshot, null));
    const next = { ...snapshot, attempts: [...snapshot.attempts, { ...template, id: 'one-more' }] };
    state.calls = [];
    const [change] = await timed(() => transport.push(revision, next, null));
    const parts = state.calls.filter((n) => n === 'put_learning_part_v17').length;
    const { size } = (
      await rows<{ size: number }>('select bytes::float8 as size from public.learning_row_heads')
    )[0];
    forgetRows();
    console.log(
      JSON.stringify({ fixture: 'synthetic, PGlite', count, bytes: size, upload, change, parts }),
    );
    expect(size).toBeGreaterThan(MAX_SYNC_BYTES);
    expect(parts).toBe(1);
    expect(change).toBeLessThan(upload);
  },
  300_000,
);
