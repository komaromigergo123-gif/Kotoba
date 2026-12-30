// Server-side scaling of row synchronization (issue #27, phase 4.4), on the real migrations in
// PostgreSQL WASM. No hosted project is contacted. Compares one account alone with the same
// account among many: idle check, one answer's commit, another device's pull, first download page.
// Usage: node scripts/measure-server.mjs [--accounts=1,20,60] [--rows=8000]
import { PGlite } from '@electric-sql/pglite';
import { createHash, randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';

const option = (name, fallback) =>
  process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? fallback;
const steps = option('accounts', '1,20,60').split(',').map(Number);
const rows = Number(option('rows', '8000'));
const sha = (text) => createHash('sha256').update(text).digest('hex');
const account = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

const pg = new PGlite();
await pg.exec(`create role anon; create role authenticated; create schema auth;
  create table auth.users(id uuid primary key);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  create function auth.jwt() returns jsonb language sql stable as $$ select '{"is_anonymous":false}'::jsonb $$;
  grant usage on schema auth, public to authenticated, anon;
  grant execute on function auth.uid(), auth.jwt() to authenticated, anon;`);
for (const name of readdirSync('supabase/migrations').sort())
  await pg.exec(readFileSync(`supabase/migrations/${name}`, 'utf8'));

const attempt = (id) => ({
  id,
  sessionId: 'session',
  vocabularyId: 'word',
  questionId: 'question',
  exercise: 'ja-en-type',
  variant: 'ja-en-type',
  skill: 'meaning',
  prompt: '言葉',
  expected: ['word', 'language'],
  answer: 'word',
  result: 'correct',
  hint: false,
  reveal: false,
  durationMs: 1500,
  timestamp: '2026-12-30T12:00:00.000Z',
});
async function addAccount(n) {
  const id = account(n);
  await pg.query('insert into auth.users values ($1)', [id]);
  await pg.query(
    `insert into public.learning_rows(user_id, table_name, row_id, revision, data, bytes, hash)
     select $1, 'attempts', 'a' || i, 1 + i / 50, ($2::jsonb || jsonb_build_object('id', 'a' || i)), 420, 0
     from generate_series(1, $3::int) i`,
    [id, JSON.stringify(attempt('x')), rows],
  );
  await pg.query(
    `insert into public.learning_rows(user_id, table_name, row_id, revision, data, bytes, hash)
     values ($1, 'settings', 'user', 1, '{"id":"user"}', 13, 0)`,
    [id],
  );
  await pg.query(
    `insert into public.learning_row_heads(user_id, revision, adopted, format, live_rows, bytes, digest)
     values ($1, $2, 1, 16, $3, $4, 0)`,
    [id, 1 + rows / 50, rows + 1, rows * 420],
  );
}
const timed = async (work) => {
  const start = performance.now();
  const value = await work();
  return [performance.now() - start, value];
};
const revisions = new Map();
async function pull(n, since) {
  await pg.exec(`set request.jwt.claim.sub = '${account(n)}'`);
  return timed(() => pg.query('select public.pull_learning_rows_v177($1) as page', [since]));
}
async function commit(n) {
  const [, before] = await pull(n, 1e9);
  const { revision, rows: live } = before.rows[0].page;
  // Hash 0 keeps the expected digest unchanged: only cost is measured here.
  const payload = JSON.stringify({
    format: 'kotoba-rows',
    tables: {
      attempts: { upsert: [attempt(randomUUID())], hashes: ['0'.repeat(16)], remove: [] },
    },
  });
  const [ms] = await timed(() =>
    pg.query(
      `select public.commit_learning_rows_v177(expected_revision => $1, operation_id => $2,
        content_hash => $3, expected_rows => $4, expected_digest => $5, payload_text => $6)`,
      [revision, randomUUID(), sha(sha(payload)), live + 1, '0'.repeat(16), payload],
    ),
  );
  revisions.set(n, revision);
  return ms;
}
let created = 0;
for (const accounts of steps) {
  while (created < accounts) await addAccount(created++);
  await pg.exec('analyze');
  const result = { accounts, rowsEach: rows };
  const samples = 15;
  const idle = [];
  const commits = [];
  const pulls = [];
  for (let i = 0; i < samples; i++) {
    idle.push((await pull(0, 1e9))[0]);
    commits.push(await commit(0));
    pulls.push((await pull(0, revisions.get(0)))[0]);
  }
  const [firstPage] = await pull(0, 0);
  // Every account in turn, as when all of them study: total time per exchange.
  const [all] = await timed(async () => {
    for (let n = 0; n < accounts; n++) await commit(n);
  });
  const ms = (value) => Math.round(value * 100) / 100;
  Object.assign(result, {
    idleCheckMs: ms(median(idle)),
    commitAnswerMs: ms(median(commits)),
    pullAnswerMs: ms(median(pulls)),
    firstPageMs: ms(firstPage),
    commitPerAccountMs: ms(all / accounts),
  });
  console.log(JSON.stringify(result));
}
const plan = await pg.query(
  `explain (analyze, format text) select revision, table_name, row_id, data from public.learning_rows
   where user_id = '${account(0)}' and revision > 150 order by revision, table_name, row_id limit 2001`,
);
console.log(plan.rows.map((row) => row['QUERY PLAN']).join('\n'));
const size = await pg.query(
  `select pg_table_size('public.learning_rows') as data, pg_indexes_size('public.learning_rows') as indexes, count(*) as rows from public.learning_rows`,
);
console.log(JSON.stringify(size.rows[0], (_, v) => (typeof v === 'bigint' ? Number(v) : v)));
