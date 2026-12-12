import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { validateBackup, type Backup } from '../backup/snapshot';
import { defaultSettings } from '../domain/models';
import { starterWords } from '../domain/starter';
import { content, snapshotDelta } from './snapshot';
let pg: PGlite;
const owner = '11111111-1111-4111-8111-111111111111',
  other = '22222222-2222-4222-8222-222222222222';
const migrations = [
  '202611290001_mobile_sync.sql',
  '202611290002_learning_v060.sql',
  '202611300001_progression_v070.sql',
  '202612020001_skills_v080.sql',
  '202612020002_packs_v090.sql',
  '202612020003_word_building_v0100.sql',
  '20261203172101_study_time_v0110.sql',
  '20261203185000_progressive_learning_v0120.sql',
  '20261208120000_study_time_generations_v0140.sql',
];
const format14 = '20261208200000_isolated_practice_v0142.sql';
const format15 = '20261209120000_exam_responses_v0144.sql';
const migration = (name: string) => readFileSync(`supabase/migrations/${name}`, 'utf8');
/** A database with the Supabase roles and auth helpers the migrations expect. */
async function supabaseLike(users: string[]) {
  const db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create schema auth;
    create table auth.users(id uuid primary key);
    ${users.map((id) => `insert into auth.users values('${id}');`).join('\n')}
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create function auth.jwt() returns jsonb language sql stable as $$ select jsonb_build_object('is_anonymous',current_setting('request.jwt.claim.anonymous',true)::boolean) $$;
    grant usage on schema auth, public to authenticated, anon;
    grant execute on function auth.uid(), auth.jwt() to authenticated, anon;`);
  for (const name of migrations) await db.exec(migration(name));
  return db;
}
async function asUser(id: string, role = 'authenticated', anonymous = false, db = pg) {
  await db.exec(
    `reset role; set request.jwt.claim.sub = '${id}'; set request.jwt.claim.anonymous = '${anonymous}'; set role ${role};`,
  );
}
beforeAll(async () => {
  pg = await supabaseLike([owner, other]);
  await pg.exec(migration(format14));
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

describe('format 13: study-time generations and the server writer barrier (A37)', () => {
  const generation = (value: string) => ({ key: 'study-time-generation', value });
  const time = (durationMs: number, id: string = crypto.randomUUID()) => ({
    id,
    day: '2026-12-08',
    exercise: 'reading',
    durationMs,
  });
  const head = async () => {
    const result = await pg.query<{ revision: number; snapshot: Record<string, unknown> }>(
      'select revision, snapshot from public.learning_snapshots',
    );
    return { revision: Number(result.rows[0]?.revision ?? 0), snapshot: result.rows[0]?.snapshot };
  };
  const v13 = (
    revision: number,
    payload: unknown,
    expected: string | null = null,
    replace = false,
  ) =>
    pg.query('select public.save_learning_snapshot_v13($1,$2,$3,$4)', [
      revision,
      JSON.stringify(payload),
      expected,
      replace,
    ]);
  const legacy = (version: number, revision: number, payload: unknown) =>
    pg.query(`select public.save_learning_snapshot_v${version}($1,$2::jsonb)`, [
      revision,
      JSON.stringify(payload),
    ]);
  const full = (extra: Record<string, unknown> = {}) => ({
    format: 'kotoba',
    version: 13,
    exportedAt: '',
    words: [{ id: 'w' }],
    packs: [],
    examples: [],
    sessions: [],
    attempts: [],
    settings: [],
    metadata: [],
    studyTime: [],
    ...extra,
  });
  const delta = (tables: Record<string, unknown>) => ({ format: 'kotoba-delta', tables });

  it('adopts format 13 only by full snapshot and then refuses every older writer', async () => {
    await asUser(owner);
    const { revision, snapshot } = await head();
    expect(snapshot.version).toBe(12);
    const legacyRow = time(4000);
    // Older clients keep synchronizing the format-12 account before adoption.
    await legacy(12, revision, {
      format: 'kotoba-delta',
      tables: { studyTime: { upsert: [legacyRow], remove: [] } },
    });
    await expect(v13(revision + 1, delta({}))).rejects.toThrow(
      'Initial version 13 snapshot required',
    );
    await expect(v13(revision + 1, { ...full(), version: 12 })).rejects.toThrow(
      'Version 13 snapshot required',
    );
    await v13(revision + 1, full({ studyTime: [legacyRow] }));
    const adopted = await head();
    expect(adopted.revision).toBe(revision + 2);
    for (const version of [12, 11, 10, 9])
      await expect(
        legacy(version, adopted.revision, { ...adopted.snapshot, version }),
      ).rejects.toThrow('Update Kotoba to v0.14.0');
    for (const version of [12, 11, 10])
      await expect(legacy(version, adopted.revision, delta({}))).rejects.toThrow();
    for (const name of ['', '_v6', '_v7', '_v8'])
      await expect(
        pg.query(`select public.save_learning_snapshot${name}($1,$2::jsonb)`, [
          adopted.revision,
          JSON.stringify({ format: 'kotoba', version: 5, words: [] }),
        ]),
      ).rejects.toThrow();
    // Every rejection rolled back: the last good revision is intact.
    expect(await head()).toEqual(adopted);
    await v13(adopted.revision, delta({ words: { upsert: [{ id: 'x' }], remove: [] } }));
    expect((await head()).snapshot).toMatchObject({ version: 13, studyTime: [legacyRow] });
  });

  it('changes the generation only by explicit full replacement of the expected generation', async () => {
    await asUser(owner);
    let { revision } = await head();
    const first = crypto.randomUUID();
    const row = time(1000);
    const replaced = full({ metadata: [generation(first)], studyTime: [row] });
    await expect(v13(revision, replaced)).rejects.toThrow('without an explicit replacement');
    await expect(v13(revision, replaced, 'other', true)).rejects.toThrow(
      'without an explicit replacement',
    );
    await expect(
      v13(revision, delta({ metadata: { upsert: [generation(first)], remove: [] } })),
    ).rejects.toThrow('requires a full snapshot');
    await v13(revision, replaced, null, true);
    revision++;
    expect(await head()).toMatchObject({ revision, snapshot: { studyTime: [row] } });
    // Ordinary saves keep the generation; a replacement must carry a new one.
    await expect(v13(revision, replaced, first, true)).rejects.toThrow(
      'must carry a new generation',
    );
    await expect(v13(revision, full({ studyTime: [row] }))).rejects.toThrow(
      'without an explicit replacement',
    );
    await expect(
      v13(revision, delta({ metadata: { upsert: [], remove: ['study-time-generation'] } })),
    ).rejects.toThrow('requires a full snapshot');
    const later = { ...row, durationMs: 2000 };
    await v13(revision, delta({ studyTime: { upsert: [later], remove: [] } }));
    revision++;
    const second = crypto.randomUUID();
    // A concurrent replacement based on an older revision loses on the revision precondition.
    await expect(
      v13(revision - 1, full({ metadata: [generation(second)] }), first, true),
    ).rejects.toThrow('Revision conflict');
    await v13(revision, full({ metadata: [generation(second)], studyTime: [] }), first, true);
    expect((await head()).snapshot).toMatchObject({
      metadata: [generation(second)],
      studyTime: [],
    });
  });

  it('validates envelopes, deltas, identifiers and study-time rows before replacing the row', async () => {
    await asUser(owner);
    const before = await head();
    const { revision } = before;
    const current = before.snapshot.metadata as { key: string; value: string }[];
    const keep = (extra: Record<string, unknown>) => full({ metadata: current, ...extra });
    const invalid: [unknown, string][] = [
      [[], 'Invalid or oversized snapshot'],
      [{ format: 'other', version: 13 }, 'Invalid or oversized snapshot'],
      [keep({ extra: true }), 'Unknown snapshot field'],
      [keep({ words: {} }), 'Invalid words rows'],
      [keep({ words: [{ id: '' }] }), 'Invalid words row identifier'],
      [keep({ words: [{ id: 1 }] }), 'Invalid words row identifier'],
      [keep({ words: [{ id: 'a' }, { id: 'a' }] }), 'Duplicate words row identifier'],
      [keep({ metadata: [...current, { key: 'k', value: 1 }] }), 'Invalid metadata value'],
      [keep({ metadata: [generation('a'), generation('b')] }), 'Duplicate metadata row identifier'],
      [keep({ studyTime: [time(0)] }), 'Invalid study time row'],
      [keep({ studyTime: [time(1.5)] }), 'Invalid study time row'],
      [keep({ studyTime: [{ ...time(1), durationMs: '1' }] }), 'Invalid study time row'],
      [keep({ studyTime: [time(1, 'not-a-uuid')] }), 'Invalid study time row'],
      [keep({ studyTime: [{ ...time(1), day: '8.12.2026' }] }), 'Invalid study time row'],
      [keep({ studyTime: [{ ...time(1), exercise: '' }] }), 'Invalid study time row'],
      [keep({ studyTime: [{ ...time(1), packId: '' }] }), 'Invalid study time row'],
      [{ ...delta({}), extra: 1 }, 'Invalid delta'],
      [{ format: 'kotoba-delta', tables: [] }, 'Invalid delta'],
      [delta({ unknown: { upsert: [], remove: [] } }), 'Unknown table'],
      [delta({ words: { upsert: {}, remove: [] } }), 'Invalid words rows'],
      [delta({ words: { upsert: [], remove: [1] } }), 'Invalid words row identifier'],
      [delta({ words: { upsert: [], remove: [], other: [] } }), 'Invalid delta'],
      [delta({ words: { upsert: [{ id: 'a' }, { id: 'a' }], remove: [] } }), 'Duplicate'],
      [delta({ studyTime: { upsert: [time(-5)], remove: [] } }), 'Invalid study time row'],
    ];
    for (const [payload, message] of invalid)
      await expect(v13(revision, payload)).rejects.toThrow(message);
    await expect(
      v13(revision, keep({ metadata: [generation('')] }), current[0]?.value ?? null, true),
    ).rejects.toThrow('Invalid study-time generation');
    expect(await head()).toEqual(before);
  });

  it('commits only complete libraries the client can restore, keeping the last revision on rejection', async () => {
    await asUser(owner);
    const before = await head();
    const { revision } = before;
    const current = before.snapshot.metadata as { key: string; value: string }[];
    const keep = (extra: Record<string, unknown> = {}) => full({ metadata: current, ...extra });
    const without = (name: string) => {
      const { [name]: _omitted, ...rest } = keep() as Record<string, unknown>;
      return rest;
    };
    const invalid: [unknown, string][] = [
      [{ format: 'kotoba', version: 13, exportedAt: '' }, 'Missing words table'],
      ...['words', 'packs', 'examples', 'sessions', 'attempts', 'settings', 'metadata'].map(
        (name): [unknown, string] => [without(name), `Missing ${name} table`],
      ),
      [without('exportedAt'), 'Invalid snapshot envelope'],
      [keep({ exportedAt: 5 }), 'Invalid snapshot envelope'],
      [keep({ version: '13' }), 'Version 13 snapshot required'],
      [keep({ format: ['kotoba'] }), 'Invalid or oversized snapshot'],
      [keep({ folders: null }), 'Invalid folders rows'],
      [keep({ packLearning: {} }), 'Invalid packLearning rows'],
    ];
    for (const [payload, message] of invalid)
      await expect(v13(revision, payload)).rejects.toThrow(message);
    await expect(
      pg.query('select public.save_learning_snapshot_v13($1,$2)', [revision, '{"format":']),
    ).rejects.toThrow('Invalid or oversized snapshot');
    expect(await head()).toEqual(before);
    // Tables the client defaults stay optional; the stored result restores in the client.
    const minimal = without('studyTime');
    await v13(revision, minimal);
    const stored = await head();
    expect(stored.snapshot).toMatchObject({ folders: [], studyTime: [] });
    expect(() => validateBackup({ ...stored.snapshot, words: [] })).not.toThrow();
    await v13(stored.revision, delta({ words: { upsert: [], remove: ['w'] } }));
    expect((await head()).snapshot).toMatchObject({ words: [], packs: [], metadata: current });
  });

  it('keeps format-13 writes owner-scoped and refuses anonymous callers', async () => {
    await asUser(other);
    const { revision, snapshot } = await head();
    expect(snapshot.version).toBe(10);
    await v13(revision, full({ words: [{ id: 'theirs' }] }));
    expect((await head()).snapshot).toMatchObject({ words: [{ id: 'theirs' }] });
    await asUser(owner);
    expect((await head()).snapshot.words).not.toEqual([{ id: 'theirs' }]);
    await asUser(owner, 'authenticated', true);
    await expect(v13(0, full())).rejects.toThrow('Account required');
    await asUser(owner, 'anon');
    await expect(v13(0, full())).rejects.toThrow('permission denied');
  });
});

describe('upload receipts (A39)', () => {
  const text = (payload: unknown) => JSON.stringify(payload);
  const hash = (payload: unknown) => createHash('sha256').update(text(payload)).digest('hex');
  const save = (
    revision: number,
    payload: unknown,
    operation: string | null,
    contentHash: string | null = hash(payload),
  ) =>
    pg.query<{ revision: number }>(
      'select public.save_learning_snapshot_v13($1,$2,null,false,$3,$4) as revision',
      [revision, text(payload), operation, contentHash],
    );
  const receipt = async (operation: string) =>
    (
      await pg.query<{ revision: number; content_hash: string }>(
        'select revision, content_hash from public.learning_snapshot_receipts where operation_id = $1',
        [operation],
      )
    ).rows;
  const head = async () => {
    const result = await pg.query<{ revision: number; snapshot: unknown }>(
      'select revision, snapshot from public.learning_snapshots',
    );
    return { revision: Number(result.rows[0].revision), snapshot: result.rows[0].snapshot };
  };
  const words = (id: string) => ({
    format: 'kotoba-delta',
    tables: { words: { upsert: [{ id }], remove: [] } },
  });

  it('acknowledges a duplicate dispatch from its receipt without applying it twice', async () => {
    await asUser(other);
    const before = await head();
    const operation = crypto.randomUUID();
    const first = await save(before.revision, words('receipt-a'), operation);
    expect(Number(first.rows[0].revision)).toBe(before.revision + 1);
    const committed = await head();
    // The acknowledgement was lost; the same operation is sent again, even against a stale
    // revision, and returns the committed revision without a second write.
    const again = await save(before.revision, words('receipt-a'), operation);
    expect(Number(again.rows[0].revision)).toBe(before.revision + 1);
    expect(await head()).toEqual(committed);
    // The receipt holds the server's own SHA-256 of the exact payload text it committed.
    const rows = await receipt(operation);
    expect(rows).toHaveLength(1);
    expect(rows[0].content_hash).toBe(hash(words('receipt-a')));
    expect(Number(rows[0].revision)).toBe(before.revision + 1);
  });

  it('acknowledges a duplicate full snapshot only for identical bytes', async () => {
    await asUser(other);
    const before = await head();
    const library = { ...(before.snapshot as Record<string, unknown>), words: [{ id: 'full-a' }] };
    const operation = crypto.randomUUID();
    await save(before.revision, library, operation);
    const committed = await head();
    expect(Number((await save(before.revision, library, operation)).rows[0].revision)).toBe(
      committed.revision,
    );
    const modified = { ...library, words: [{ id: 'full-b' }] };
    await expect(save(committed.revision, modified, operation, hash(library))).rejects.toThrow(
      'Content hash does not match the payload',
    );
    await expect(save(committed.revision, modified, operation)).rejects.toThrow(
      'Operation ID reused with different content',
    );
    expect(await head()).toEqual(committed);
    expect((await receipt(operation))[0].content_hash).toBe(hash(library));
  });

  it('never acknowledges or applies a reused operation ID with other content', async () => {
    await asUser(other);
    const before = await head();
    const operation = crypto.randomUUID();
    const sent = words('receipt-b');
    await save(before.revision, sent, operation);
    const committed = await head();
    // A modified payload reusing the operation ID and the original, now incorrect, hash.
    await expect(
      save(committed.revision, words('receipt-c'), operation, hash(sent)),
    ).rejects.toThrow('Content hash does not match the payload');
    // The same modified payload with its own correct hash still cannot reuse the ID.
    await expect(save(committed.revision, words('receipt-c'), operation)).rejects.toThrow(
      'Operation ID reused with different content',
    );
    // The same JSON value serialized differently is a different payload.
    await expect(
      pg.query('select public.save_learning_snapshot_v13($1,$2,null,false,$3,$4)', [
        before.revision,
        text(sent).replace(':', ': '),
        operation,
        createHash('sha256').update(text(sent).replace(':', ': ')).digest('hex'),
      ]),
    ).rejects.toThrow('Operation ID reused with different content');
    expect(await head()).toEqual(committed);
    expect((await receipt(operation))[0].content_hash).toBe(hash(sent));
  });

  it('rejects an incorrect or malformed content hash before writing anything', async () => {
    await asUser(other);
    const before = await head();
    const operation = crypto.randomUUID();
    const payload = words('receipt-d');
    await expect(save(before.revision, payload, operation, hash(words('other')))).rejects.toThrow(
      'Content hash does not match the payload',
    );
    await expect(save(before.revision, payload, null, 'f'.repeat(64))).rejects.toThrow(
      'Content hash does not match the payload',
    );
    await expect(save(before.revision, payload, operation, 'short')).rejects.toThrow(
      'Invalid operation receipt',
    );
    await expect(save(before.revision, payload, operation, null)).rejects.toThrow(
      'Invalid operation receipt',
    );
    expect(await head()).toEqual(before);
    expect(await receipt(operation)).toHaveLength(0);
    // The rejected ID was never bound, so the correct dispatch still commits.
    await save(before.revision, payload, operation);
    expect((await head()).revision).toBe(before.revision + 1);
  });

  it('keeps receipts owner-private, read-only and limited to the latest 64', async () => {
    await asUser(other);
    let { revision } = await head();
    const operations: string[] = [];
    for (let i = 0; i < 66; i++) {
      const operation = crypto.randomUUID();
      operations.push(operation);
      await save(revision, words(`bulk-${i % 3}`), operation);
      revision++;
    }
    const kept = await pg.query<{ operation_id: string }>(
      'select operation_id from public.learning_snapshot_receipts order by revision',
    );
    expect(kept.rows.map((r) => r.operation_id)).toEqual(operations.slice(-64));
    await expect(pg.exec(`delete from public.learning_snapshot_receipts`)).rejects.toThrow(
      'permission denied',
    );
    await expect(
      pg.query(
        `insert into public.learning_snapshot_receipts(user_id, operation_id, revision, content_hash) values ('${other}', '${crypto.randomUUID()}', 1, '${'f'.repeat(64)}')`,
      ),
    ).rejects.toThrow('permission denied');
    await asUser(owner);
    expect(
      (
        await pg.query('select * from public.learning_snapshot_receipts where operation_id = $1', [
          operations[65],
        ])
      ).rows,
    ).toHaveLength(0);
    await asUser(other, 'authenticated', true);
    expect((await pg.query('select * from public.learning_snapshot_receipts')).rows).toHaveLength(
      0,
    );
    await asUser('', 'anon');
    await expect(pg.exec('select * from public.learning_snapshot_receipts')).rejects.toThrow(
      'permission denied',
    );
  });
});

describe('format 14: isolated practice and the writer barrier (D11)', () => {
  const learner = '33333333-3333-4333-8333-333333333333',
    newcomer = '44444444-4444-4444-8444-444444444444';
  let cloud: PGlite;
  const text = (payload: unknown) => JSON.stringify(payload);
  const hash = (payload: unknown) => createHash('sha256').update(text(payload)).digest('hex');
  const save = (version: number, revision: number, payload: unknown, operation?: string) =>
    cloud.query<{ revision: number }>(
      `select public.save_learning_snapshot_v${version}($1,$2,null,false,$3,$4) as revision`,
      [revision, text(payload), operation ?? null, operation ? hash(payload) : null],
    );
  const head = async () => {
    const result = await cloud.query<{ revision: number; snapshot: Record<string, unknown> }>(
      'select revision, snapshot from public.learning_snapshots',
    );
    return { revision: Number(result.rows[0]?.revision ?? 0), snapshot: result.rows[0]?.snapshot };
  };
  const session = (id: string) => ({ id, status: 'completed', startedAt: '2026-12-08T10:00:00Z' });
  const attempt = (id: string, sessionId: string) => ({
    id,
    sessionId,
    vocabularyId: 'w',
    correct: true,
  });
  const full = (version: number, extra: Record<string, unknown> = {}) => ({
    format: 'kotoba',
    version,
    exportedAt: '',
    words: [{ id: 'w' }],
    packs: [],
    examples: [],
    sessions: [session('ordinary')],
    attempts: [attempt('a1', 'ordinary')],
    settings: [],
    metadata: [],
    packLearning: [{ packId: 'p', groups: [{ id: 'g', nextGroupUnlocked: true }] }],
    studyTime: [],
    ...extra,
  });
  const delta = (tables: Record<string, unknown>) => ({ format: 'kotoba-delta', tables });
  const isolated = {
    sessions: [session('isolated-practice'), session('ordinary')],
    attempts: [attempt('a1', 'ordinary'), attempt('a2', 'isolated-practice')],
  };
  let beforeMigration: Awaited<ReturnType<typeof head>>;
  const pending = crypto.randomUUID();

  beforeAll(async () => {
    // A production-like database at v0.14.0 holding a format-13 library written by v0.14.1.
    cloud = await supabaseLike([learner, newcomer]);
    await asUser(learner, 'authenticated', false, cloud);
    await save(13, 0, full(13));
    await save(13, 1, delta({ words: { upsert: [{ id: 'w2' }], remove: [] } }), pending);
    beforeMigration = await head();
    await cloud.exec('reset role');
    await cloud.exec(migration(format14));
  }, 30000);
  afterAll(async () => {
    await cloud.close();
  });

  it('applies to existing data without rewriting it and keeps format-13 accounts synchronizing', async () => {
    await asUser(learner, 'authenticated', false, cloud);
    expect(await head()).toEqual(beforeMigration);
    const receipts = await cloud.query(
      'select operation_id from public.learning_snapshot_receipts',
    );
    expect(receipts.rows).toEqual([{ operation_id: pending }]);
    // A v0.14.1 device keeps working until the account adopts format 14.
    await save(13, 2, delta({ words: { upsert: [{ id: 'w3' }], remove: [] } }));
    await save(13, 3, full(13, { words: [{ id: 'w' }, { id: 'w2' }, { id: 'w3' }] }));
    expect((await head()).snapshot).toMatchObject({ version: 13 });
  });

  it('adopts format 14 only by full snapshot and then refuses every older writer', async () => {
    await asUser(learner, 'authenticated', false, cloud);
    const { revision } = await head();
    await expect(save(14, revision, delta({}))).rejects.toThrow(
      'Initial version 14 snapshot required',
    );
    await expect(save(14, revision, full(13))).rejects.toThrow('Version 14 snapshot required');
    await expect(save(14, revision, full(15))).rejects.toThrow('Version 14 snapshot required');
    await save(14, revision, full(14, isolated));
    const adopted = await head();
    expect(adopted).toMatchObject({
      revision: revision + 1,
      snapshot: { version: 14, ...isolated },
    });
    // Every format-13 write path names the update, whatever it sends, and nothing changes.
    for (const payload of [
      full(13),
      delta({}),
      delta({ attempts: { upsert: [attempt('a3', 'ordinary')], remove: [] } }),
      full(14, isolated),
    ])
      await expect(save(13, adopted.revision, payload)).rejects.toThrow(
        'Update Kotoba to v0.14.2 before synchronizing',
      );
    await expect(save(13, adopted.revision - 1, full(13))).rejects.toThrow(
      'Update Kotoba to v0.14.2',
    );
    for (const version of [12, 11, 10, 9])
      await expect(
        cloud.query(`select public.save_learning_snapshot_v${version}($1,$2::jsonb)`, [
          adopted.revision,
          text({ ...full(version), version }),
        ]),
      ).rejects.toThrow('Update Kotoba');
    const error = await save(13, adopted.revision, full(13)).catch((e: { code?: string }) => e);
    expect(error).toMatchObject({ code: '0A000' });
    expect(await head()).toEqual(adopted);
    // The format-13 receipt of an operation committed before adoption still acknowledges it.
    const replay = await save(
      13,
      1,
      delta({ words: { upsert: [{ id: 'w2' }], remove: [] } }),
      pending,
    );
    expect(Number(replay.rows[0].revision)).toBe(2);
    expect(await head()).toEqual(adopted);
    // Format-14 deltas keep the isolated sessions verbatim.
    await save(
      14,
      adopted.revision,
      delta({ attempts: { upsert: [attempt('a3', 'isolated-practice')], remove: [] } }),
    );
    const after = await head();
    expect(after.snapshot).toMatchObject({ version: 14, sessions: isolated.sessions });
    expect((after.snapshot.attempts as { id: string }[]).map((a) => a.id)).toEqual([
      'a1',
      'a2',
      'a3',
    ]);
    // A restored backup or study-time reset is still a full format-14 snapshot.
    await save(14, after.revision, full(14));
    expect((await head()).snapshot).toMatchObject({ version: 14, sessions: [session('ordinary')] });
  });

  it('starts a new account directly in format 14 and keeps it owner-scoped', async () => {
    await asUser(newcomer, 'authenticated', false, cloud);
    expect(await head()).toEqual({ revision: 0, snapshot: undefined });
    await expect(save(13, 0, full(14))).rejects.toThrow('Version 13 snapshot required');
    await save(14, 0, full(14, isolated));
    await expect(save(13, 1, full(13))).rejects.toThrow('Update Kotoba to v0.14.2');
    expect(await head()).toMatchObject({ revision: 1, snapshot: { version: 14 } });
    await asUser(newcomer, 'authenticated', true, cloud);
    await expect(save(14, 1, full(14))).rejects.toThrow('Account required');
    await asUser('', 'anon', false, cloud);
    await expect(save(14, 1, full(14))).rejects.toThrow('permission denied');
    await expect(
      cloud.query(
        'select kotoba_private.save_learning_snapshot_format(14, 1, $1, null, false, null, null)',
        [text(full(14))],
      ),
    ).rejects.toThrow('permission denied');
  });
});

describe('reverting the format-14 migration before adoption (recovery)', () => {
  const learner = '55555555-5555-4555-8555-555555555555';
  const revert = readFileSync('supabase/recovery/revert_isolated_practice_v0142.sql', 'utf8');
  const full = (version: number) =>
    JSON.stringify({
      format: 'kotoba',
      version,
      exportedAt: '',
      words: [{ id: 'w' }],
      packs: [],
      examples: [],
      sessions: [],
      attempts: [],
      settings: [],
      metadata: [],
    });
  const snapshot = async (db: PGlite) =>
    (await db.query('select revision, snapshot from public.learning_snapshots')).rows;

  it('restores the v0.14.0 contract without touching stored libraries', async () => {
    const db = await supabaseLike([learner]);
    try {
      await db.exec(migration(format14));
      await asUser(learner, 'authenticated', false, db);
      await db.query('select public.save_learning_snapshot_v13(0, $1)', [full(13)]);
      const before = await snapshot(db);
      await db.exec('reset role');
      await db.exec(revert);
      await asUser(learner, 'authenticated', false, db);
      expect(await snapshot(db)).toEqual(before);
      await db.query('select public.save_learning_snapshot_v13(1, $1)', [full(13)]);
      await expect(
        db.query('select public.save_learning_snapshot_v14(2, $1)', [full(14)]),
      ).rejects.toThrow('does not exist');
      await expect(
        db.query('select public.save_learning_snapshot_v13(2, $1)', [full(14)]),
      ).rejects.toThrow('Version 13 snapshot required');
    } finally {
      await db.close();
    }
  });

  it('refuses to revert once an account uses format 14', async () => {
    const db = await supabaseLike([learner]);
    try {
      await db.exec(migration(format14));
      await asUser(learner, 'authenticated', false, db);
      await db.query('select public.save_learning_snapshot_v14(0, $1)', [full(14)]);
      await db.exec('reset role');
      await expect(db.exec(revert)).rejects.toThrow('do not revert');
      await asUser(learner, 'authenticated', false, db);
      await db.query('select public.save_learning_snapshot_v14(1, $1)', [full(14)]);
    } finally {
      await db.close();
    }
  });
});

describe('format 15: editable exam responses and the writer barrier (D15)', () => {
  const learner = '66666666-6666-4666-8666-666666666666',
    newcomer = '77777777-7777-4777-8777-777777777777',
    reloaded = '88888888-8888-4888-8888-888888888888';
  let cloud: PGlite;
  const text = (payload: unknown) => JSON.stringify(payload);
  const hash = (payload: unknown) => createHash('sha256').update(text(payload)).digest('hex');
  const save = (version: number, revision: number, payload: unknown, operation?: string) =>
    cloud.query<{ revision: number }>(
      `select public.save_learning_snapshot_v${version}($1,$2,null,false,$3,$4) as revision`,
      [revision, text(payload), operation ?? null, operation ? hash(payload) : null],
    );
  const head = async () => {
    const result = await cloud.query<{ revision: number; snapshot: Record<string, unknown> }>(
      'select revision, snapshot from public.learning_snapshots',
    );
    return { revision: Number(result.rows[0]?.revision ?? 0), snapshot: result.rows[0]?.snapshot };
  };
  const exam = {
    id: 'exam',
    status: 'active',
    startedAt: '2026-12-09T10:00:00Z',
    exam: { policy: 'sections-v1', responses: { q1: { kind: 'answer', answer: 'water' } } },
  };
  const full = (version: number, extra: Record<string, unknown> = {}) => ({
    format: 'kotoba',
    version,
    exportedAt: '',
    words: [{ id: 'w' }],
    packs: [],
    examples: [],
    sessions: [],
    attempts: [],
    settings: [],
    metadata: [],
    studyTime: [],
    ...extra,
  });
  const delta = (tables: Record<string, unknown>) => ({ format: 'kotoba-delta', tables });
  let beforeMigration: Awaited<ReturnType<typeof head>>;
  const pending = crypto.randomUUID();

  beforeAll(async () => {
    // A production-like database at v0.14.2 holding a format-14 library written by v0.14.3.
    cloud = await supabaseLike([learner, newcomer, reloaded]);
    await cloud.exec(migration(format14));
    await asUser(learner, 'authenticated', false, cloud);
    await save(14, 0, full(14));
    await save(14, 1, delta({ words: { upsert: [{ id: 'w2' }], remove: [] } }), pending);
    beforeMigration = await head();
    await cloud.exec('reset role');
    await cloud.exec(migration(format15));
  }, 30000);
  afterAll(async () => {
    await cloud.close();
  });

  it('applies to existing data without rewriting it and keeps format-14 accounts synchronizing', async () => {
    await asUser(learner, 'authenticated', false, cloud);
    expect(await head()).toEqual(beforeMigration);
    // A v0.14.3 device keeps working until the account adopts format 15.
    await save(14, 2, delta({ words: { upsert: [{ id: 'w3' }], remove: [] } }));
    await save(14, 3, full(14, { words: [{ id: 'w' }, { id: 'w2' }, { id: 'w3' }] }));
    expect((await head()).snapshot).toMatchObject({ version: 14 });
  });

  it('applies a delta built from the persisted acknowledged base exactly (AUD-02)', async () => {
    await asUser(reloaded, 'authenticated', false, cloud);
    const words = starterWords()
      .slice(0, 40)
      .map((word) => ({ ...word, packIds: [] }));
    const device = {
      ...defaultSettings,
      pronunciation: { ...defaultSettings.pronunciation!, voiceURI: 'device-only voice' },
    };
    const sent: Backup = { ...full(15), words, settings: [device] } as unknown as Backup;
    await save(15, 0, sent);
    // After a reload only the acknowledged content survives: normalized, without device fields.
    const acknowledged = JSON.parse(content(sent)) as Backup;
    const edited: Backup = {
      ...sent,
      words: [{ ...words[0], notes: 'edited' }, ...words.slice(2), { ...words[1], id: 'new-word' }],
    };
    const payload = snapshotDelta(acknowledged, edited);
    expect(payload.tables.words.remove).toEqual([words[1].id]);
    await save(15, 1, payload);
    const stored = (await head()).snapshot as unknown as Backup;
    expect(stored.version).toBe(15);
    expect(content(stored)).toBe(content(edited));
    expect(text(payload).length).toBeLessThan(text(edited).length / 2);
  });

  it('adopts format 15 only by full snapshot and then refuses every older writer', async () => {
    await asUser(learner, 'authenticated', false, cloud);
    const { revision } = await head();
    await expect(save(15, revision, delta({}))).rejects.toThrow(
      'Initial version 15 snapshot required',
    );
    await expect(save(15, revision, full(14))).rejects.toThrow('Version 15 snapshot required');
    await save(15, revision, full(15, { sessions: [exam] }));
    const adopted = await head();
    expect(adopted).toMatchObject({
      revision: revision + 1,
      snapshot: { version: 15, sessions: [exam] },
    });
    for (const version of [14, 13])
      for (const payload of [full(version), delta({}), full(15)]) {
        const error = await save(version, adopted.revision, payload).catch(
          (e: { code?: string; message: string }) => e,
        );
        expect(error).toMatchObject({
          code: '0A000',
          message: 'Update Kotoba to v0.14.4 before synchronizing',
        });
      }
    for (const version of [12, 11, 10, 9])
      await expect(
        cloud.query(`select public.save_learning_snapshot_v${version}($1,$2::jsonb)`, [
          adopted.revision,
          text({ ...full(version), version }),
        ]),
      ).rejects.toThrow('Update Kotoba');
    expect(await head()).toEqual(adopted);
    // The format-14 receipt of an operation committed before adoption still acknowledges it.
    const replay = await save(
      14,
      1,
      delta({ words: { upsert: [{ id: 'w2' }], remove: [] } }),
      pending,
    );
    expect(Number(replay.rows[0].revision)).toBe(2);
    expect(await head()).toEqual(adopted);
    // Format-15 deltas keep the exam responses verbatim.
    const answered = {
      ...exam,
      exam: { ...exam.exam, responses: { ...exam.exam.responses, q2: { kind: 'skip' } } },
    };
    await save(15, adopted.revision, delta({ sessions: { upsert: [answered], remove: [] } }));
    expect((await head()).snapshot).toMatchObject({ version: 15, sessions: [answered] });
  });

  it('starts a new account directly in format 15 and keeps it owner-scoped', async () => {
    await asUser(newcomer, 'authenticated', false, cloud);
    await expect(save(14, 0, full(15))).rejects.toThrow('Version 14 snapshot required');
    await save(15, 0, full(15));
    await expect(save(14, 1, full(14))).rejects.toThrow('Update Kotoba to v0.14.4');
    await asUser('', 'anon', false, cloud);
    await expect(save(15, 1, full(15))).rejects.toThrow('permission denied');
  });
  it('adopts timed exams by full snapshot, fences older writers and guards recovery', async () => {
    const upgrade = migration('20261212120000_timed_exams_v0147.sql');
    const revert = readFileSync('supabase/recovery/revert_timed_exams_v0147.sql', 'utf8');
    await asUser(newcomer, 'authenticated', false, cloud);
    const before = await head();
    await cloud.exec('reset role');
    await cloud.exec(upgrade);
    await cloud.exec(revert);
    await asUser(newcomer, 'authenticated', false, cloud);
    expect(await head()).toEqual(before);
    await expect(save(16, 1, full(16))).rejects.toThrow('does not exist');
    await save(15, 1, full(15));
    await cloud.exec('reset role');
    await cloud.exec(upgrade);
    await asUser(newcomer, 'authenticated', false, cloud);
    await expect(save(16, 2, delta({}))).rejects.toThrow('Initial version 16');
    await expect(save(16, 2, full(15))).rejects.toThrow('Version 16 snapshot required');
    const timed = {
      ...exam,
      exam: {
        ...exam.exam,
        timing: { policy: 'shared-v1', state: 'running', limitMs: 30000, deadline: 50000 },
      },
    };
    await save(16, 2, full(16, { sessions: [timed] }));
    for (const v of [13, 14, 15])
      for (const payload of [full(v), delta({}), full(16)])
        await expect(save(v, 3, payload)).rejects.toThrow('Update Kotoba to v0.14.7');
    await save(16, 3, delta({ words: { upsert: [{ id: 'w2' }], remove: [] } }));
    expect(await head()).toMatchObject({
      revision: 4,
      snapshot: { version: 16, sessions: [timed] },
    });
    await asUser('', 'anon', false, cloud);
    await expect(save(16, 4, full(16))).rejects.toThrow('permission denied');
    await cloud.exec('reset role');
    await expect(cloud.exec(revert)).rejects.toThrow('already uses format 16');
  });
});

describe('reverting the format-15 migration before adoption (recovery)', () => {
  const learner = '88888888-8888-4888-8888-888888888888';
  const revert = readFileSync('supabase/recovery/revert_exam_responses_v0144.sql', 'utf8');
  const full = (version: number) =>
    JSON.stringify({
      format: 'kotoba',
      version,
      exportedAt: '',
      words: [{ id: 'w' }],
      packs: [],
      examples: [],
      sessions: [],
      attempts: [],
      settings: [],
      metadata: [],
    });
  const snapshot = async (db: PGlite) =>
    (await db.query('select revision, snapshot from public.learning_snapshots')).rows;

  it('restores the v0.14.2 contract without touching stored libraries', async () => {
    const db = await supabaseLike([learner]);
    try {
      await db.exec(migration(format14));
      await db.exec(migration(format15));
      await asUser(learner, 'authenticated', false, db);
      await db.query('select public.save_learning_snapshot_v14(0, $1)', [full(14)]);
      const before = await snapshot(db);
      await db.exec('reset role');
      await db.exec(revert);
      await asUser(learner, 'authenticated', false, db);
      expect(await snapshot(db)).toEqual(before);
      await db.query('select public.save_learning_snapshot_v14(1, $1)', [full(14)]);
      await expect(
        db.query('select public.save_learning_snapshot_v15(2, $1)', [full(15)]),
      ).rejects.toThrow('does not exist');
      await expect(
        db.query('select public.save_learning_snapshot_v14(2, $1)', [full(15)]),
      ).rejects.toThrow('Version 14 snapshot required');
    } finally {
      await db.close();
    }
  });

  it('refuses to revert once an account uses format 15', async () => {
    const db = await supabaseLike([learner]);
    try {
      await db.exec(migration(format14));
      await db.exec(migration(format15));
      await asUser(learner, 'authenticated', false, db);
      await db.query('select public.save_learning_snapshot_v15(0, $1)', [full(15)]);
      await db.exec('reset role');
      await expect(db.exec(revert)).rejects.toThrow('do not revert');
    } finally {
      await db.close();
    }
  });
});
