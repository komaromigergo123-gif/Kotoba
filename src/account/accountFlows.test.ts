import { PGlite } from '@electric-sql/pglite';
import { readdirSync, readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  accountAccessEnabled,
  completeRecovery,
  createInvitedAccount,
  deleteAccount,
  openAccountLink,
  readAccountLink,
  requestPasswordReset,
  type AccountClient,
} from './accountFlows';

const owner = '11111111-1111-4111-8111-111111111111';
const guest = '22222222-2222-4222-8222-222222222222';

it('is not reachable in the released application', () => {
  expect(accountAccessEnabled).toBe(false);
});

describe('client flows with a synthetic auth client', () => {
  const auth = {
    getSession: vi.fn(),
    resetPasswordForEmail: vi.fn(),
    signInWithPassword: vi.fn(),
    signOut: vi.fn(),
    signUp: vi.fn(),
    updateUser: vi.fn(),
    verifyOtp: vi.fn(),
  };
  const rpc = vi.fn();
  const client = { auth, rpc } as unknown as AccountClient;
  const cleared = vi.fn(async () => {});
  beforeEach(() => {
    vi.resetAllMocks();
    auth.signOut.mockResolvedValue({ error: null });
    rpc.mockResolvedValue({ data: null, error: null });
  });
  const token = 'a'.repeat(40);

  it('takes the token out of the address and ignores anything else', () => {
    const { link, clean } = readAccountLink(
      `https://example.test/Kotoba/?account=recovery&token_hash=${token}&x=1#/settings`,
    );
    expect(link).toEqual({ type: 'recovery', tokenHash: token });
    expect(clean).toBe('https://example.test/Kotoba/?x=1#/settings');
    expect(
      readAccountLink(`https://e.test/?account=admin&token_hash=${token}`).link,
    ).toBeUndefined();
    expect(
      readAccountLink('https://e.test/?account=recovery&token_hash=<script>').link,
    ).toBeUndefined();
  });

  it('never reveals whether an address has an account', async () => {
    auth.resetPasswordForEmail.mockResolvedValueOnce({ error: null });
    const known = await requestPasswordReset(client, ' a@example.test ', 'https://e.test/');
    auth.resetPasswordForEmail.mockResolvedValueOnce({ error: { status: 400 } });
    expect(await requestPasswordReset(client, 'b@example.test', 'https://e.test/')).toBe(known);
    expect(auth.resetPasswordForEmail).toHaveBeenNthCalledWith(1, 'a@example.test', {
      redirectTo: 'https://e.test/',
    });
    auth.resetPasswordForEmail.mockResolvedValueOnce({ error: { status: 0 } });
    await expect(requestPasswordReset(client, 'b@example.test', '')).rejects.toThrow('connection');
  });

  it('recovery signs out other devices; a used link and a short password change nothing', async () => {
    auth.verifyOtp.mockResolvedValueOnce({ data: { user: { id: owner } }, error: null });
    expect(await openAccountLink(client, { type: 'recovery', tokenHash: token }, owner)).toBe(
      owner,
    );
    await expect(completeRecovery(client, 'short')).rejects.toThrow('at least 8');
    expect(auth.updateUser).not.toHaveBeenCalled();
    auth.updateUser.mockResolvedValueOnce({ error: null });
    expect(await completeRecovery(client, 'long enough')).toBe('changed');
    expect(auth.signOut).toHaveBeenCalledWith({ scope: 'others' });
    auth.verifyOtp.mockResolvedValueOnce({ data: { user: null }, error: { status: 403 } });
    await expect(
      openAccountLink(client, { type: 'recovery', tokenHash: token }, undefined),
    ).rejects.toThrow('expired or was already used');
  });

  it('a link of another account never meets this device’s library', async () => {
    auth.verifyOtp.mockResolvedValueOnce({ data: { user: { id: guest } }, error: null });
    await expect(
      openAccountLink(client, { type: 'signup', tokenHash: token }, owner),
    ).rejects.toThrow('different account');
    expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('an account can be created only with an invitation', async () => {
    auth.signUp.mockResolvedValueOnce({ data: { session: null }, error: { status: 403 } });
    await expect(createInvitedAccount(client, 'x@example.test', 'long enough')).rejects.toThrow(
      'An invitation is needed',
    );
    auth.signUp.mockResolvedValueOnce({ data: { session: null }, error: null });
    expect(await createInvitedAccount(client, 'x@example.test', 'long enough')).toBe(
      'confirm-email',
    );
  });

  it('deletion clears this device only after the server confirmed it', async () => {
    const request = {
      owner,
      email: 'a@example.test',
      password: 'pw',
      confirmation: 'DELETE ACCOUNT',
    };
    const run = (change = {}) => deleteAccount(client, { ...request, ...change }, cleared);
    await expect(run({ confirmation: 'delete' })).rejects.toThrow('Type DELETE ACCOUNT');
    auth.signInWithPassword.mockResolvedValueOnce({ data: {}, error: { status: 400 } });
    await expect(run()).rejects.toThrow('not correct');
    auth.signInWithPassword.mockResolvedValueOnce({ data: { user: { id: guest } }, error: null });
    await expect(run()).rejects.toThrow('Account changed');
    expect(rpc).not.toHaveBeenCalled();
    auth.signInWithPassword.mockResolvedValue({ data: { user: { id: owner } }, error: null });
    rpc.mockResolvedValueOnce({ error: { code: '42501' } });
    await expect(run()).rejects.toThrow('Nothing was deleted');
    expect(cleared).not.toHaveBeenCalled();
    await run();
    expect(cleared).toHaveBeenCalledTimes(1);
  });
});

describe('server rules on PostgreSQL WASM', () => {
  let pg: PGlite;
  const as = (id: string, amr: number | null = Date.now() / 1000, role = 'authenticated') =>
    pg.exec(
      `reset role; set request.jwt.claim.sub = '${id}'; set request.jwt.claims.amr = '${amr === null ? '[]' : JSON.stringify([{ method: 'password', timestamp: Math.floor(amr) }])}'; set role ${role};`,
    );
  beforeAll(async () => {
    pg = new PGlite();
    await pg.exec(`create role anon; create role authenticated; create role supabase_auth_admin;
      create schema auth; create table auth.users(id uuid primary key);
      insert into auth.users values('${owner}'), ('${guest}');
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      create function auth.jwt() returns jsonb language sql stable as $$ select jsonb_build_object('is_anonymous', false, 'amr', current_setting('request.jwt.claims.amr', true)::jsonb) $$;
      grant usage on schema auth, public to authenticated, anon, supabase_auth_admin;
      grant execute on function auth.uid(), auth.jwt() to authenticated, anon;`);
    for (const folder of ['migrations', 'pending'])
      for (const name of readdirSync(`supabase/${folder}`)
        .filter((n) => n.endsWith('.sql'))
        .sort())
        await pg.exec(readFileSync(`supabase/${folder}/${name}`, 'utf8'));
    await pg.exec(`insert into kotoba_private.account_owners values('${owner}')`);
  }, 60000);
  afterAll(() => pg.close());
  const hook = async (email: string, anonymous = false) => {
    await as(owner, null, 'supabase_auth_admin');
    const { rows } = await pg.query<{ v: { error?: { http_code: number } } }>(
      'select public.require_invitation($1::jsonb) as v',
      [JSON.stringify({ user: { email, is_anonymous: anonymous } })],
    );
    return rows[0].v.error?.http_code ?? 'allowed';
  };

  it('only an invited, unexpired, unrevoked address can register', async () => {
    expect(await hook('friend@example.test')).toBe(403);
    await as(guest);
    await expect(
      pg.query("select public.create_invitation('friend@example.test')"),
    ).rejects.toThrow('Not allowed');
    await as(owner);
    const { rows } = await pg.query<{ id: string }>(
      "select public.create_invitation(' Friend@Example.test ') as id",
    );
    expect(await hook('friend@example.test')).toBe('allowed');
    expect(await hook('FRIEND@example.test')).toBe('allowed');
    expect(await hook('friend@example.test', true)).toBe(403);
    expect(await hook('other@example.test')).toBe(403);
    // The address itself is never stored.
    await pg.exec('reset role');
    expect(
      JSON.stringify((await pg.query('select * from kotoba_private.invitations')).rows),
    ).not.toContain('friend');
    await pg.exec("update kotoba_private.invitations set expires_at = now() - interval '1 minute'");
    expect(await hook('friend@example.test')).toBe(403);
    await as(owner);
    await pg.query("select public.create_invitation('friend@example.test')");
    await pg.query('select public.revoke_invitation($1)', [rows[0].id]);
    expect(await hook('friend@example.test')).toBe(403);
    await as(guest);
    await expect(pg.query('select * from kotoba_private.invitations')).rejects.toThrow(
      'permission denied',
    );
    await expect(pg.query("select public.require_invitation('{}')")).rejects.toThrow(
      'permission denied',
    );
  });

  it('deletes exactly the signed-in account, after a fresh sign-in and the typed text', async () => {
    const snapshot = (id: string) =>
      `insert into public.learning_snapshots(user_id, revision, snapshot) values('${id}', 1, '{"version":16}')`;
    await pg.exec(`reset role; ${snapshot(owner)}; ${snapshot(guest)};
      insert into public.audio_usage values('${owner}:month:202612', 1, 5), ('${guest}:month:202612', 1, 5), ('project:month:202612', 2, 10);
      insert into public.learning_snapshot_receipts(user_id, operation_id, revision, content_hash) values('${guest}', gen_random_uuid(), 1, repeat('a', 64));`);
    const remove = (text: string) => pg.query('select public.delete_own_account($1)', [text]);
    await as(guest);
    await expect(remove('yes')).rejects.toThrow('Confirmation required');
    await as(guest, Date.now() / 1000 - 3600);
    await expect(remove('DELETE ACCOUNT')).rejects.toThrow('Sign in again');
    await as(guest, null);
    await expect(remove('DELETE ACCOUNT')).rejects.toThrow('Sign in again');
    await as(guest, null, 'anon');
    await expect(remove('DELETE ACCOUNT')).rejects.toThrow('permission denied');
    await as(guest);
    await remove('DELETE ACCOUNT');
    await pg.exec('reset role');
    const all = async (sql: string) => (await pg.query<{ v: string }>(sql)).rows.map((r) => r.v);
    expect(await all('select id::text as v from auth.users')).toEqual([owner]);
    expect(await all('select user_id::text as v from public.learning_snapshots')).toEqual([owner]);
    expect(await all('select user_id::text as v from public.learning_snapshot_receipts')).toEqual(
      [],
    );
    expect(await all('select bucket as v from public.audio_usage order by 1')).toEqual([
      `${owner}:month:202612`,
      'project:month:202612',
    ]);
  });
});
