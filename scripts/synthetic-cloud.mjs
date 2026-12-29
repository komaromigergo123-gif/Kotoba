// An in-memory stand-in for the synchronization service for benchmarks and scripts (the e2e suite
// has its own in e2e/cloud-fixture.ts). Synthetic owner and data only.
import { createHash } from 'node:crypto';

const url = process.env.VITE_SUPABASE_URL || 'https://kotoba-test.supabase.co';
export const owner = '11111111-1111-4111-8111-111111111111';

export async function syntheticCloud(context, { latencyMs = 60 } = {}) {
  await context.addInitScript(
    ({ owner, key }) => {
      const encode = (data) =>
        btoa(JSON.stringify(data)).replaceAll('=', '').replaceAll('+', '-').replaceAll('/', '_');
      localStorage.setItem(
        key,
        JSON.stringify({
          access_token: `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: owner, exp: 4102444800, role: 'authenticated' })}.synthetic`,
          refresh_token: 'synthetic-refresh',
          token_type: 'bearer',
          expires_at: 4102444800,
          expires_in: 86400,
          user: {
            id: owner,
            email: 'synthetic@example.test',
            aud: 'authenticated',
            role: 'authenticated',
            app_metadata: {},
            user_metadata: {},
            created_at: '2026-01-01T00:00:00Z',
          },
        }),
      );
    },
    { owner, key: `sb-${new URL(url).hostname.split('.')[0]}-auth-token` },
  );
  const cloud = { remote: null, saves: 0 };
  const receipts = new Map();
  await context.route(`${url}/**`, async (route) => {
    const request = route.request();
    const headers = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': '*',
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
      'Content-Type': 'application/json',
    };
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (request.url().includes('/rpc/pull_learning_rows_v177'))
      return route.fulfill({
        status: 404,
        headers,
        json: { code: 'PGRST202', message: 'Function unavailable' },
      });
    await new Promise((resolve) => setTimeout(resolve, latencyMs));
    const target = new URL(request.url());
    if (target.pathname.includes('/rest/v1/learning_snapshot_receipts')) {
      const receipt = receipts.get(target.searchParams.get('operation_id')?.replace('eq.', ''));
      return route.fulfill({ headers, body: JSON.stringify(receipt ? [receipt] : []) });
    }
    if (target.pathname.includes('/rest/v1/learning_snapshots'))
      return route.fulfill({
        headers,
        body: JSON.stringify(
          !cloud.remote
            ? []
            : target.searchParams.get('select') === 'revision'
              ? [{ revision: cloud.remote.revision }]
              : [cloud.remote],
        ),
      });
    if (target.pathname.includes('/rpc/save_learning_snapshot')) {
      const { expected_revision, payload_text, operation_id } = request.postDataJSON();
      if (expected_revision !== (cloud.remote?.revision ?? 0))
        return route.fulfill({ status: 409, headers, body: '{"code":"40001"}' });
      const payload = JSON.parse(payload_text);
      let snapshot = payload;
      if (payload.format === 'kotoba-delta') {
        snapshot = { ...cloud.remote.snapshot };
        const id = (r) => String(r.id ?? r.key ?? r.packId ?? r.scope);
        for (const [name, delta] of Object.entries(payload.tables)) {
          const rows = new Map((snapshot[name] ?? []).map((row) => [id(row), row]));
          for (const gone of delta.remove) rows.delete(gone);
          for (const row of delta.upsert) rows.set(id(row), row);
          snapshot[name] = [...rows.values()];
        }
      }
      cloud.saves++;
      cloud.remote = { revision: expected_revision + 1, snapshot };
      if (operation_id)
        receipts.set(operation_id, {
          revision: cloud.remote.revision,
          content_hash: createHash('sha256').update(payload_text).digest('hex'),
        });
      return route.fulfill({ headers, body: JSON.stringify(cloud.remote.revision) });
    }
    return route.fulfill({
      headers,
      body: JSON.stringify({ id: owner, email: 'synthetic@example.test' }),
    });
  });
  return cloud;
}
