import { createHash } from 'node:crypto';
import { loadEnv } from 'vite';
import type { BrowserContext, Page } from '@playwright/test';
import type { Backup } from '../src/backup/snapshot';

// A small in-memory stand-in for the synchronization service (v0.16.6): an authenticated
// synthetic owner, the snapshot table and the save RPC with receipts. Synthetic data only.

export const cloudUrl =
  loadEnv('production', process.cwd(), 'VITE_').VITE_SUPABASE_URL ||
  'https://kotoba-test.supabase.co';
const storageKey = `sb-${new URL(cloudUrl).hostname.split('.')[0]}-auth-token`;
export const owner = '11111111-1111-4111-8111-111111111111';
export const syncUnavailable = async (page: Page) =>
  (await page.getByText('Synchronization isn’t available in this build.').count()) > 0;

export async function signedIn(context: BrowserContext) {
  await context.addInitScript(
    ({ owner, storageKey }) => {
      const encode = (data: unknown) =>
        btoa(JSON.stringify(data)).replaceAll('=', '').replaceAll('+', '-').replaceAll('/', '_');
      localStorage.setItem(
        storageKey,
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
    { owner, storageKey },
  );
}

export type Cloud = {
  remote: { revision: number; snapshot: Backup } | null;
  /** Saves answer with this HTTP status while set (a generic, non-retryable failure). */
  failSaves?: number;
  /** Holds every library request until this resolves, as a slow connection does. */
  hold?: Promise<unknown>;
  /** Library requests fail like an unreachable service while set. */
  down?: boolean;
  /** Characters the account's usage function reports; requests to it are counted. */
  audio?: { characters: number; checks: number };
};
/** Routes the service for `context` to `cloud`; returns `cloud` for inspection. */
export async function fakeCloud(context: BrowserContext, cloud: Cloud = { remote: null }) {
  await signedIn(context);
  const receipts = new Map<string, { revision: number; content_hash: string }>();
  await context.route(`${cloudUrl}/**`, async (route) => {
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
    const url = new URL(request.url());
    if (url.pathname.includes('/rpc/japanese_audio_usage')) {
      if (cloud.audio) cloud.audio.checks++;
      return route.fulfill({
        headers,
        json: {
          month: new Date().toISOString().slice(0, 7),
          characters: cloud.audio?.characters ?? 0,
          calls: 1,
          allowance: 100000,
        },
      });
    }
    if (url.pathname.includes('/rest/v1/')) {
      await cloud.hold;
      if (cloud.down) return route.fulfill({ status: 503, headers, body: '{}' });
    }
    if (url.pathname.includes('/rest/v1/learning_snapshot_receipts')) {
      const id = url.searchParams.get('operation_id')?.replace('eq.', '');
      const receipt = id ? receipts.get(id) : undefined;
      return route.fulfill({ headers, body: JSON.stringify(receipt ? [receipt] : []) });
    }
    if (url.pathname.includes('/rest/v1/learning_snapshots'))
      return route.fulfill({
        headers,
        body: JSON.stringify(
          cloud.remote
            ? [
                url.searchParams.get('select') === 'revision'
                  ? { revision: cloud.remote.revision }
                  : cloud.remote,
              ]
            : [],
        ),
      });
    if (url.pathname.includes('/rpc/save_learning_snapshot')) {
      if (cloud.failSaves)
        return route.fulfill({
          status: cloud.failSaves,
          headers,
          body: JSON.stringify({ code: '42501', message: 'Synthetic refusal' }),
        });
      const { expected_revision, payload_text, operation_id } = request.postDataJSON();
      const payload = JSON.parse(payload_text);
      const hash = createHash('sha256').update(payload_text).digest('hex');
      if (expected_revision !== (cloud.remote?.revision ?? 0))
        return route.fulfill({
          status: 409,
          headers,
          body: JSON.stringify({ code: '40001', message: 'Revision conflict' }),
        });
      let snapshot: Backup = payload;
      if (payload.format === 'kotoba-delta') {
        snapshot = structuredClone(cloud.remote!.snapshot);
        for (const [name, delta] of Object.entries(payload.tables) as [
          keyof Backup,
          { upsert: Record<string, unknown>[]; remove: string[] },
        ][]) {
          const id = (r: Record<string, unknown>) => String(r.id ?? r.key ?? r.packId ?? r.scope);
          const rows = (snapshot[name] as unknown as Record<string, unknown>[]).filter(
            (r) =>
              !delta.remove.includes(id(r)) && !delta.upsert.some((next) => id(next) === id(r)),
          );
          Object.assign(snapshot, { [name]: [...rows, ...delta.upsert] });
        }
      }
      cloud.remote = { revision: expected_revision + 1, snapshot };
      if (operation_id)
        receipts.set(operation_id, { revision: cloud.remote.revision, content_hash: hash });
      return route.fulfill({ headers, body: JSON.stringify(cloud.remote.revision) });
    }
    return route.fulfill({
      headers,
      body: JSON.stringify({ id: owner, email: 'synthetic@example.test' }),
    });
  });
  return cloud;
}

/** Fills the space for backups saved before sync with eight distinct synthetic copies. */
export async function fillSavedBackups(page: Page) {
  await page.evaluate(
    (owner) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('kotoba');
        open.onsuccess = () => {
          const tx = open.result.transaction('deviceState', 'readwrite');
          for (let i = 0; i < 8; i++)
            tx.objectStore('deviceState').put({
              key: `sync-recovery-local-conflict-0000000${i}-0000-4000-8000-000000000000`,
              value: {
                owner,
                snapshot: { format: 'kotoba', version: 16, exportedAt: '' },
                hash: `synthetic-${i}`,
                hashVersion: 2,
                bytes: 2 ** 20 * (i + 1),
                savedAt: `2026-12-0${i + 1}T10:00:00.000Z`,
              },
            });
          tx.oncomplete = () => {
            open.result.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    owner,
  );
}
