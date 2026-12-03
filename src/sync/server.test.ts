import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { beforeAll, afterAll, expect, it } from 'vitest';
let pg: PGlite;
const owner = '11111111-1111-4111-8111-111111111111',
  other = '22222222-2222-4222-8222-222222222222';
async function asUser(id: string, role = 'authenticated', anonymous = false) {
  await pg.exec(
    `reset role; set request.jwt.claim.sub = '${id}'; set request.jwt.claim.anonymous = '${anonymous}'; set role ${role};`,
  );
}
beforeAll(async () => {
  pg = new PGlite();
  await pg.exec(`create role anon; create role authenticated; create schema auth;
    create table auth.users(id uuid primary key);
    insert into auth.users values('${owner}'),('${other}');
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create function auth.jwt() returns jsonb language sql stable as $$ select jsonb_build_object('is_anonymous',current_setting('request.jwt.claim.anonymous',true)::boolean) $$;
    grant usage on schema auth, public to authenticated, anon;
    grant execute on function auth.uid(), auth.jwt() to authenticated, anon;`);
  await pg.exec(readFileSync('supabase/migrations/202611290001_mobile_sync.sql', 'utf8'));
  await pg.exec(readFileSync('supabase/migrations/202611290002_learning_v060.sql', 'utf8'));
  await pg.exec(readFileSync('supabase/migrations/202611300001_progression_v070.sql', 'utf8'));
  await pg.exec(readFileSync('supabase/migrations/202612020001_skills_v080.sql', 'utf8'));
  await pg.exec(readFileSync('supabase/migrations/202612020002_packs_v090.sql', 'utf8'));
  await pg.exec(readFileSync('supabase/migrations/202612020003_word_building_v0100.sql', 'utf8'));
  await pg.exec(readFileSync('supabase/migrations/20261203172101_study_time_v0110.sql', 'utf8'));
  await pg.exec(
    readFileSync('supabase/migrations/20261203185000_progressive_learning_v0120.sql', 'utf8'),
  );
}, 30000);
afterAll(async () => {
  await pg.close();
});
it('preserves v6 fields and refuses old-client full or delta writes after upgrading', async () => {
  await asUser(other);
  const before = {
    format: 'kotoba',
    version: 5,
    words: [{ id: 'manual', manuallyDifficult: true }],
  };
  await pg.query('select public.save_learning_snapshot(0,$1::jsonb)', [JSON.stringify(before)]);
  const delta = {
    format: 'kotoba-delta',
    tables: { words: { upsert: [{ id: 'manual', manuallyDifficult: false }], remove: [] } },
  };
  await pg.query('select public.save_learning_snapshot_v6(1,$1::jsonb)', [JSON.stringify(delta)]);
  const result = await pg.query<{ snapshot: typeof before }>(
    'select snapshot from public.learning_snapshots',
  );
  expect(result.rows[0].snapshot).toMatchObject({
    version: 6,
    words: [{ manuallyDifficult: false }],
  });
  for (const payload of [before, delta])
    await expect(
      pg.query('select public.save_learning_snapshot(2,$1::jsonb)', [JSON.stringify(payload)]),
    ).rejects.toThrow('Update Kotoba');
  await expect(
    pg.query('select public.save_learning_snapshot_v6(2,$1::jsonb)', [JSON.stringify(before)]),
  ).rejects.toThrow('Version 6');
  // Restore original test isolation for existing owner/RLS assertions.
  await pg.exec('reset role');
  await pg.exec(`delete from public.learning_snapshots where user_id = '${other}'`);
});
it('reports only the authenticated owner usage and rejects anonymous access', async () => {
  await asUser(other);
  const result = await pg.query<{ usage: { characters: number; allowance: number } }>(
    'select public.japanese_audio_usage() as usage',
  );
  expect(result.rows[0].usage).toMatchObject({ characters: 0, allowance: 100000 });
  await asUser(other, 'authenticated', true);
  await expect(pg.exec('select public.japanese_audio_usage()')).rejects.toThrow('Account required');
});
it('checks atomic revisions, delta replacement/deletion, RLS and anonymous rejection on real PostgreSQL WASM', async () => {
  await asUser(owner);
  const payload = { format: 'kotoba', version: 5, words: [{ id: 'one' }, { id: 'two' }] };
  await pg.query('select public.save_learning_snapshot(0,$1::jsonb)', [JSON.stringify(payload)]);
  await expect(
    pg.query('select public.save_learning_snapshot(0,$1::jsonb)', [JSON.stringify(payload)]),
  ).rejects.toThrow('Revision conflict');
  const delta = {
    format: 'kotoba-delta',
    tables: { words: { upsert: [{ id: 'two', notes: 'edited' }], remove: ['one'] } },
  };
  await pg.query('select public.save_learning_snapshot(1,$1::jsonb)', [JSON.stringify(delta)]);
  const result = await pg.query<{ snapshot: typeof payload }>(
    'select snapshot from public.learning_snapshots',
  );
  expect(result.rows[0].snapshot.words).toEqual([{ id: 'two', notes: 'edited' }]);
  await expect(pg.exec('update public.learning_snapshots set revision=100')).rejects.toThrow(
    'permission denied',
  );
  await asUser(other);
  expect((await pg.query('select * from public.learning_snapshots')).rows).toHaveLength(0);
  await asUser(owner, 'authenticated', true);
  expect((await pg.query('select * from public.learning_snapshots')).rows).toHaveLength(0);
  await expect(
    pg.query('select public.save_learning_snapshot(2,$1::jsonb)', [JSON.stringify(payload)]),
  ).rejects.toThrow('Account required');
  await asUser('', 'anon');
  await expect(pg.exec('select * from public.learning_snapshots')).rejects.toThrow(
    'permission denied',
  );
});
it('reserves server quotas atomically and denies anonymous quota requests', async () => {
  await asUser(owner);
  for (let i = 0; i < 20; i++)
    expect(
      (await pg.query<{ allowed: boolean }>('select public.reserve_japanese_audio(500) as allowed'))
        .rows[0].allowed,
    ).toBe(true);
  expect(
    (await pg.query<{ allowed: boolean }>('select public.reserve_japanese_audio(1) as allowed'))
      .rows[0].allowed,
  ).toBe(false);
  await expect(pg.exec('select public.reserve_japanese_audio(501)')).rejects.toThrow(
    'Invalid length',
  );
  await asUser(owner, 'authenticated', true);
  await expect(pg.exec('select public.reserve_japanese_audio(1)')).rejects.toThrow(
    'Account required',
  );
});

it('preserves official exam snapshots and rejects v6 clients after protocol upgrade', async () => {
  await asUser(other);
  const row = await pg.query<{ revision: number }>(
    'select revision from public.learning_snapshots where user_id = auth.uid()',
  );
  const revision = Number(row.rows[0]?.revision ?? 0);
  const snapshot = {
    format: 'kotoba',
    version: 7,
    sessions: [{ id: 'exam', officialExam: { packId: 'p', contents: 'snapshot' } }],
  };
  await pg.query('select public.save_learning_snapshot_v7($1,$2::jsonb)', [
    revision,
    JSON.stringify(snapshot),
  ]);
  await expect(
    pg.query('select public.save_learning_snapshot_v6($1,$2::jsonb)', [
      revision + 1,
      JSON.stringify({ ...snapshot, version: 6 }),
    ]),
  ).rejects.toThrow(/Update Kotoba/);
  const saved = await pg.query<{ snapshot: unknown }>(
    'select snapshot from public.learning_snapshots where user_id = auth.uid()',
  );
  expect(saved.rows[0].snapshot).toEqual(snapshot);
});

it('synchronizes recovery choices and pack origin across the v7-to-v8 delta and protects v8 from every older writer', async () => {
  await asUser(other);
  const old = await pg.query<{ revision: number }>(
    'select revision from public.learning_snapshots',
  );
  const previous = Number(old.rows[0]?.revision ?? 0);
  await pg.query('select public.save_learning_snapshot_v7($1,$2::jsonb)', [
    previous,
    JSON.stringify({
      format: 'kotoba',
      version: 7,
      words: [],
      sessions: [{ id: 'exam', officialExam: { packId: 'p', contents: 'snapshot' } }],
    }),
  ]);
  const revision = previous + 1;
  const markedAt = '2026-12-02T10:00:00.000Z';
  const words = [false, true].map((enabled) => ({
    id: String(enabled),
    manuallyDifficult: true,
    difficultyRecovery: { enabled, markedAt },
  }));
  const sessions = [
    { id: 'pack-session', config: { packIds: ['p'], packActivity: 'preparation' } },
  ];
  const delta = {
    format: 'kotoba-delta',
    tables: { words: { upsert: words, remove: [] }, sessions: { upsert: sessions, remove: [] } },
  };
  await pg.query('select public.save_learning_snapshot_v8($1,$2::jsonb)', [
    revision,
    JSON.stringify(delta),
  ]);
  const saved = await pg.query<{ snapshot: unknown }>(
    'select snapshot from public.learning_snapshots',
  );
  expect(saved.rows[0].snapshot).toMatchObject({
    version: 8,
    words,
    sessions: expect.arrayContaining(sessions),
  });
  for (const [rpc, version] of [
    ['', 5],
    ['_v6', 6],
    ['_v7', 7],
  ] as const) {
    for (const payload of [delta, { format: 'kotoba', version, words: [] }])
      await expect(
        pg.query(`select public.save_learning_snapshot${rpc}($1,$2::jsonb)`, [
          revision + 1,
          JSON.stringify(payload),
        ]),
      ).rejects.toThrow('Update Kotoba');
  }
});

it('upgrades a v8 snapshot with folders and meanings, and rejects every old writer', async () => {
  await asUser(owner);
  const old = await pg.query<{ revision: number }>(
    'select revision from public.learning_snapshots',
  );
  let revision = Number(old.rows[0]?.revision ?? 0);
  const rpc = (version: string, payload: unknown) =>
    pg.query(`select public.save_learning_snapshot${version}($1,$2::jsonb)`, [
      revision,
      JSON.stringify(payload),
    ]);
  await rpc('_v8', { version: 8, format: 'kotoba', words: [], packs: [{ id: 'p' }] });
  revision++;
  const word = {
    id: 'w',
    meanings: ['sample'],
    meaningDetails: [{ id: 'sense', meaning: 'sample', acceptedAnswers: ['example'] }],
  };
  const delta = {
    format: 'kotoba-delta',
    tables: {
      words: { upsert: [word], remove: [] },
      folders: { upsert: [{ id: 'f', name: 'Folder' }], remove: [] },
      packs: { upsert: [{ id: 'p', folderId: 'f' }], remove: [] },
    },
  };
  await rpc('_v9', delta);
  revision++;
  for (const [name, version] of [
    ['', 5],
    ['_v6', 6],
    ['_v7', 7],
    ['_v8', 8],
  ] as const) {
    await expect(rpc(name, { version, format: 'kotoba', words: [] })).rejects.toThrow(
      'Update Kotoba',
    );
    await expect(rpc(name, { format: 'kotoba-delta', tables: {} })).rejects.toThrow(
      name ? 'Update Kotoba' : 'Invalid or oversized snapshot',
    );
  }
  const saved = await pg.query<{ snapshot: unknown }>(
    'select snapshot from public.learning_snapshots',
  );
  expect(saved.rows[0].snapshot).toMatchObject({
    version: 9,
    folders: [{ id: 'f', name: 'Folder' }],
    packs: [{ id: 'p', folderId: 'f' }],
    words: [word],
  });
  await rpc('_v9', {
    format: 'kotoba-delta',
    tables: {
      packs: { upsert: [{ id: 'p' }], remove: [] },
      folders: { upsert: [], remove: ['f'] },
    },
  });
  const unfiled = await pg.query<{ snapshot: unknown }>(
    'select snapshot from public.learning_snapshots',
  );
  expect(unfiled.rows[0].snapshot).toMatchObject({
    version: 9,
    folders: [],
    packs: [{ id: 'p' }],
    words: [word],
  });
});

it('upgrades a v9 snapshot by delta and protects saved tiles from older writers', async () => {
  await asUser(other);
  const old = await pg.query<{ revision: number }>(
    'select revision from public.learning_snapshots',
  );
  const revision = Number(old.rows[0]?.revision ?? 0);
  const historical = { id: 'legacy', questions: [{ exercise: 'en-ja-type' }] };
  const current = {
    id: 'tiles',
    questions: [{ exercise: 'word-building', tiles: ['羽', '択', '選'] }],
  };
  const snapshot = { format: 'kotoba', version: 9, sessions: [historical], folders: [] };
  await pg.query('select public.save_learning_snapshot_v9($1,$2::jsonb)', [
    revision,
    JSON.stringify(snapshot),
  ]);
  const delta = { format: 'kotoba-delta', tables: { sessions: { upsert: [current], remove: [] } } };
  await pg.query('select public.save_learning_snapshot_v10($1,$2::jsonb)', [
    revision + 1,
    JSON.stringify(delta),
  ]);
  for (const [rpc, payload] of [
    ['save_learning_snapshot_v9', delta],
    ['save_learning_snapshot_v9', snapshot],
    ['save_learning_snapshot_v8', { ...snapshot, version: 8 }],
  ] as const)
    await expect(
      pg.query(`select public.${rpc}($1,$2::jsonb)`, [revision + 2, JSON.stringify(payload)]),
    ).rejects.toThrow('Update Kotoba');

  const saved = await pg.query<{ snapshot: unknown }>(
    'select snapshot from public.learning_snapshots',
  );
  expect(saved.rows[0].snapshot).toEqual({
    ...snapshot,
    version: 10,
    sessions: [historical, current],
  });
});

it('keeps v11 study checkpoints idempotent and owner-scoped across a v10 upgrade', async () => {
  await asUser(owner);
  const head = await pg.query<{ revision: number }>(
    'select revision from public.learning_snapshots',
  );
  const revision = Number(head.rows[0].revision);
  const row = {
    id: '32fc4002-4445-401d-a94a-da05623d77ec',
    day: '2026-12-03',
    exercise: 'matching',
    durationMs: 7000,
  };
  const write = (current: number, payload: unknown) =>
    pg.query('select public.save_learning_snapshot_v11($1,$2::jsonb)', [
      current,
      JSON.stringify(payload),
    ]);
  const delta = { format: 'kotoba-delta', tables: { studyTime: { upsert: [row], remove: [] } } };
  await write(revision, delta);
  await expect(write(revision, delta)).rejects.toThrow('Revision conflict');
  await write(revision + 1, delta);
  await expect(
    pg.query('select public.save_learning_snapshot_v10($1,$2::jsonb)', [
      revision + 2,
      JSON.stringify({ format: 'kotoba-delta', tables: {} }),
    ]),
  ).rejects.toThrow('Update Kotoba to v0.11.0');
  const result = await pg.query<{ snapshot: unknown }>(
    'select snapshot from public.learning_snapshots',
  );
  expect(result.rows[0].snapshot).toMatchObject({ version: 11, studyTime: [row] });
  await asUser(other);
  expect(
    (await pg.query("select * from public.learning_snapshots where snapshot ? 'studyTime'")).rows,
  ).toHaveLength(0);
  await asUser(owner, 'authenticated', true);
  await expect(write(revision + 2, delta)).rejects.toThrow('Account required');
  await asUser(owner, 'anon');
  await expect(write(revision + 2, delta)).rejects.toThrow('permission denied');
});

it('requires a clean format-12 upgrade and protects group unlocks and the tag catalog from v11 writers', async () => {
  await asUser(owner);
  const old = await pg.query<{ revision: number; snapshot: Record<string, unknown> }>(
    'select revision, snapshot from public.learning_snapshots',
  );
  const revision = Number(old.rows[0].revision);
  const payload = {
    ...old.rows[0].snapshot,
    version: 12,
    words: [{ id: 'original' }],
    packLearning: [{ packId: 'pack', groups: [{ id: 'group', nextGroupUnlocked: true }] }],
    settings: [{ id: 'user', vocabularyTags: ['探索'] }],
  };
  const writer = (version: number, expected: number, data: unknown) =>
    pg.query(`select public.save_learning_snapshot_v${version}($1,$2::jsonb)`, [
      expected,
      JSON.stringify(data),
    ]);
  const delta = { format: 'kotoba-delta', tables: {} };
  await expect(writer(12, revision, delta)).rejects.toThrow('Initial version 12 snapshot required');
  await writer(12, revision, payload);
  await expect(writer(11, revision + 1, delta)).rejects.toThrow('Update Kotoba to v0.12.0');
  await expect(writer(12, revision, delta)).rejects.toThrow('Revision conflict');
  await writer(12, revision + 1, delta);
  const result = await pg.query<{ snapshot: unknown }>(
    'select snapshot from public.learning_snapshots',
  );
  expect(result.rows[0].snapshot).toMatchObject(payload);
  await asUser(other);
  expect(
    (await pg.query("select * from public.learning_snapshots where snapshot->>'version' = '12'"))
      .rows,
  ).toHaveLength(0);
  await asUser(owner, 'authenticated', true);
  await expect(writer(12, revision + 2, delta)).rejects.toThrow('Account required');
});
