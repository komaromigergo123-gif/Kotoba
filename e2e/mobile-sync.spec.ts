import {
  test,
  confirmDialog,
  expect,
  openSection,
  type BrowserContext,
  type Page,
  startQuickPractice,
} from './fixtures';
import { starterWords } from '../src/domain/starter';
import {
  defaultConfig,
  defaultPronunciation,
  defaultSettings,
  type Session,
} from '../src/domain/models';
import { registry, seeded } from '../src/practice/exercises';
import type { Backup } from '../src/backup/snapshot';
import { loadEnv } from 'vite';
import { createHash } from 'node:crypto';

const cloudUrl =
  loadEnv('production', process.cwd(), 'VITE_').VITE_SUPABASE_URL ||
  'https://kotoba-test.supabase.co';
const storageKey = `sb-${new URL(cloudUrl).hostname.split('.')[0]}-auth-token`;

const owner = '11111111-1111-4111-8111-111111111111';
test('empty create-account action does not request anonymous authentication', async ({ page }) => {
  let signups = 0;
  await page.route(`${cloudUrl}/**`, async (route) => {
    if (route.request().url().includes('/auth/v1/signup')) signups++;
    await route.fulfill({ status: 400, contentType: 'application/json', body: '{}' });
  });
  await page.goto('/settings?section=account');
  await page.getByRole('heading', { name: 'Account', exact: true }).waitFor();
  test.skip(
    (await page
      .getByText('Synchronization isn’t available in this build.', { exact: false })
      .count()) > 0,
    'Requires configured Supabase public build variables.',
  );
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await expect(
    page.getByText('Enter an email and a password of at least 8 characters.', { exact: true }),
  ).toBeVisible();
  expect(signups).toBe(0);
});
async function authenticate(context: BrowserContext) {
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

for (const missing of ['any', 'timeout'] as const) {
  test(`mocked sync and neural audio work without AbortSignal.${missing}`, async ({
    page,
    context,
  }) => {
    await authenticate(context);
    await page.addInitScript((name) => {
      Object.defineProperty(AbortSignal, name, { value: undefined });
    }, missing);
    let remoteReads = 0;
    let neuralCalls = 0;
    await page.route(`${cloudUrl}/**`, async (route) => {
      const request = route.request();
      const headers = {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': '*',
        'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
      };
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      if (request.url().includes('/rpc/pull_learning_rows_v177'))
        return route.fulfill({
          status: 404,
          headers,
          json: { code: 'PGRST202', message: 'Function unavailable' },
        });
      if (request.url().includes('/rest/v1/learning_snapshots')) {
        remoteReads++;
        return route.fulfill({ headers, json: [] });
      }
      if (request.url().includes('/functions/v1/japanese-audio')) {
        neuralCalls++;
        return route.fulfill({ headers, contentType: 'audio/wav', body: Buffer.alloc(20) });
      }
      return route.fulfill({ headers, json: { id: owner, email: 'synthetic@example.test' } });
    });
    await page.goto('/settings?section=account');
    await page.getByRole('heading', { name: 'Account', exact: true }).waitFor();
    test.skip(
      await page
        .getByText('Synchronization isn’t available in this build.', { exact: false })
        .isVisible(),
      'Requires configured Supabase public build variables.',
    );
    await page.getByRole('button', { name: 'Connect this device' }).click();
    await expect(
      page.getByText(/Confirm the initial upload to connect this library/),
    ).toBeVisible();
    expect(remoteReads).toBeGreaterThan(0);
    await page.goto('/settings?section=audio');
    await page.getByLabel('Japanese voice').selectOption('ja-JP-KeitaNeural');
    await page.getByRole('button', { name: 'Test voice', exact: true }).click();
    await expect.poll(() => neuralCalls).toBe(1);
  });
}

test('an authenticated account without Web Locks explains unavailable sync and sign-out clearing', async ({
  page,
  context,
}) => {
  await authenticate(context);
  await page.addInitScript(() => Object.defineProperty(navigator, 'locks', { value: undefined }));
  let requests = 0;
  await page.route(`${cloudUrl}/**`, async (route) => {
    requests++;
    await route.abort();
  });
  await page.goto('/settings?section=account');
  await page.getByRole('heading', { name: 'Account', exact: true }).waitFor();
  test.skip(
    await page
      .getByText('Synchronization isn’t available in this build.', { exact: false })
      .isVisible(),
    'Requires configured Supabase public build variables.',
  );
  await expect(
    page.getByText(/Synchronization and clearing this device on sign-out require Web Locks/),
  ).toBeVisible();
  await expect(page.getByText('synthetic@example.test', { exact: true })).toBeVisible();
  // v0.16.6: without Web Locks there is no Sync now and Sign out is unavailable.
  await expect(page.getByRole('button', { name: 'Sync now', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toBeDisabled();
  expect(requests).toBe(0);
});

async function confirmAfterAccountSwitch(page: Page) {
  // Queue confirmation execution behind another tab's work, then replace the session before
  // releasing the lock. A guard that runs only before acquiring the lock will miss this change.
  await page.evaluate(
    () =>
      new Promise<void>((ready) => {
        void navigator.locks.request(
          'kotoba-sync',
          () =>
            new Promise<void>((release) => {
              Object.assign(window, { releaseTestSync: release });
              ready();
            }),
        );
      }),
  );
  const dialog = page.locator('.confirm-dialog');
  await dialog.locator('.dialog-actions > .btn').last().click();
  await expect
    .poll(() =>
      page.evaluate(async () =>
        (await navigator.locks.query()).pending?.some((lock) => lock.name === 'kotoba-sync'),
      ),
    )
    .toBe(true);
  await page.evaluate((key) => {
    const previous = localStorage.getItem(key)!;
    const otherOwner = '22222222-2222-4222-8222-222222222222';
    const session = JSON.parse(previous);
    const [header, payload, signature] = session.access_token.split('.');
    const claims = JSON.parse(atob(payload.replaceAll('-', '+').replaceAll('_', '/')));
    claims.sub = otherOwner;
    const token = btoa(JSON.stringify(claims))
      .replaceAll('=', '')
      .replaceAll('+', '-')
      .replaceAll('/', '_');
    session.access_token = `${header}.${token}.${signature}`;
    session.user = { ...session.user, id: otherOwner, email: 'other@example.test' };
    Object.assign(window, { restoreTestAccount: () => localStorage.setItem(key, previous) });
    localStorage.setItem(key, JSON.stringify(session));
    (window as unknown as { releaseTestSync: () => void }).releaseTestSync();
  }, storageKey);
  await expect(dialog).toHaveCount(0);
}
async function restoreTestAccount(page: Page) {
  await page.evaluate(() =>
    (window as unknown as { restoreTestAccount: () => void }).restoreTestAccount(),
  );
}
async function mutate(page: Page, notes: string, seed = false) {
  const word = {
    ...starterWords()[0],
    id: 'synthetic-mobile',
    packIds: [],
    manuallyDifficult: true,
  };
  await page.evaluate(
    ({ word, notes, seed, settings }) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('kotoba');
        request.onsuccess = () => {
          const database = request.result,
            tx = database.transaction(['words', 'settings'], 'readwrite');
          const store = tx.objectStore('words');
          if (seed) {
            store.put({ ...word, notes });
            tx.objectStore('settings').put(settings);
          } else {
            const get = store.get(word.id);
            get.onsuccess = () => store.put({ ...get.result, notes });
          }
          tx.oncomplete = () => {
            database.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    { word, notes, seed, settings: defaultSettings },
  );
}
type LedgerRow = { id: string; day: string; exercise: string; durationMs: number };
/** Raw ledger edit; with `generation` it mirrors the reset/restore transaction (A37). */
async function writeLedger(page: Page, rows: LedgerRow[], generation?: string) {
  await page.evaluate(
    ({ rows, generation }) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('kotoba');
        open.onsuccess = () => {
          const tx = open.result.transaction(['studyTime', 'metadata'], 'readwrite');
          if (generation) {
            tx.objectStore('studyTime').clear();
            tx.objectStore('metadata').put({ key: 'study-time-generation', value: generation });
          }
          for (const row of rows) tx.objectStore('studyTime').put(row);
          tx.oncomplete = () => {
            open.result.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    { rows, generation },
  );
}
async function readLedger(page: Page) {
  return page.evaluate(
    () =>
      new Promise<string[]>((resolve) => {
        const open = indexedDB.open('kotoba');
        open.onsuccess = () => {
          const read = open.result.transaction('studyTime').objectStore('studyTime').getAll();
          read.onsuccess = () => {
            open.result.close();
            resolve((read.result as LedgerRow[]).map((row) => row.id).sort());
          };
        };
      }),
  );
}
const markerOf = (snapshot?: Backup) =>
  snapshot?.metadata.find((row) => row.key === 'study-time-generation')?.value ?? null;
async function notes(page: Page) {
  return page.evaluate(
    () =>
      new Promise<string>((resolve) => {
        const request = indexedDB.open('kotoba');
        request.onsuccess = () => {
          const database = request.result,
            tx = database.transaction('words'),
            get = tx.objectStore('words').get('synthetic-mobile');
          get.onsuccess = () => resolve(get.result?.notes);
          tx.oncomplete = () => database.close();
        };
      }),
  );
}
test('two isolated devices migrate, download, preserve offline conflicts, recover and reload offline', async ({
  browser,
}) => {
  const contexts = [
    await browser.newContext(),
    await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    }),
  ];
  let remote = null as { revision: number; snapshot: Backup } | null;
  const uploads: { rpc: string; full: boolean; expected: unknown; replace: unknown }[] = [];
  let outage = 0; // Pending synthetic 503 responses for the next uploads (A38).
  const receipts = new Map<string, { revision: number; content_hash: string }>();
  for (const context of contexts) {
    await authenticate(context);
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
      if (request.url().includes('/rest/v1/learning_snapshot_receipts')) {
        const id = new URL(request.url()).searchParams.get('operation_id')?.replace('eq.', '');
        const receipt = id ? receipts.get(id) : undefined;
        return route.fulfill({ headers, body: JSON.stringify(receipt ? [receipt] : []) });
      }
      if (request.url().includes('/rest/v1/learning_snapshots'))
        return route.fulfill({
          headers,
          body: JSON.stringify(
            remote
              ? [
                  new URL(request.url()).searchParams.get('select') === 'revision'
                    ? { revision: remote.revision }
                    : remote,
                ]
              : [],
          ),
        });
      if (request.url().includes('/rpc/save_learning_snapshot')) {
        const {
          expected_revision,
          payload_text,
          expected_generation,
          replace_generation,
          operation_id,
          content_hash,
        } = request.postDataJSON();
        // Mirrors the server: the payload is JSON text whose SHA-256 binds the receipt (A39).
        const payload = JSON.parse(payload_text);
        const payloadHash = createHash('sha256').update(payload_text).digest('hex');
        if (content_hash !== payloadHash)
          return route.fulfill({
            status: 400,
            headers,
            body: JSON.stringify({ code: '22023', message: 'Content hash' }),
          });
        uploads.push({
          rpc: new URL(request.url()).pathname.split('/').pop()!,
          full: payload.format === 'kotoba',
          expected: expected_generation,
          replace: replace_generation,
        });
        if (outage > 0) {
          outage--;
          return route.fulfill({
            status: 503,
            headers: { ...headers, 'Retry-After': '1' },
            body: JSON.stringify({ code: '', message: 'Service unavailable' }),
          });
        }
        // Mirrors the format-13 to format-16 server rule for generation changes (A37).
        const changed =
          remote && payload.format === 'kotoba' && markerOf(payload) !== markerOf(remote.snapshot);
        if (
          (changed &&
            (!replace_generation || expected_generation !== markerOf(remote!.snapshot))) ||
          (payload.format === 'kotoba-delta' &&
            JSON.stringify(payload.tables.metadata ?? '').includes('study-time-generation'))
        )
          return route.fulfill({
            status: 400,
            headers,
            body: JSON.stringify({ code: 'P0001', message: 'Generation' }),
          });
        if (expected_revision !== (remote?.revision ?? 0))
          return route.fulfill({
            status: 409,
            headers,
            body: JSON.stringify({ code: '40001', message: 'Revision conflict' }),
          });
        let snapshot: Backup = payload;
        if (payload.format === 'kotoba-delta') {
          snapshot = structuredClone(remote!.snapshot);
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
        remote = { revision: expected_revision + 1, snapshot };
        if (operation_id)
          receipts.set(operation_id, { revision: remote.revision, content_hash: payloadHash });
        return route.fulfill({ headers, body: JSON.stringify(remote.revision) });
      }
      return route.fulfill({
        headers,
        body: JSON.stringify({ id: owner, email: 'synthetic@example.test' }),
      });
    });
  }
  try {
    const [pc, phone] = await Promise.all(contexts.map((c) => c.newPage()));
    await pc.goto('/');
    await expect(pc.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
    await mutate(pc, 'desktop', true);
    await pc.goto('/settings?section=account');
    await pc.getByRole('heading', { name: 'Account', exact: true }).waitFor();
    test.skip(
      (await pc
        .getByText('Synchronization isn’t available in this build.', { exact: false })
        .count()) > 0,
      'Requires the documented synthetic Supabase build configuration.',
    );
    await pc.getByRole('button', { name: 'Upload this device’s library', exact: true }).click();
    await confirmAfterAccountSwitch(pc);
    await expect(pc.getByText('Account changed. Review the action again.')).toBeVisible();
    expect(remote).toBeNull();
    expect(await notes(pc)).toBe('desktop');
    await restoreTestAccount(pc);
    // v0.16.6: an unconnected device offers only the connection choices (no Sync now).
    await expect(pc.getByRole('button', { name: 'Sync now', exact: true })).toHaveCount(0);
    await pc.getByRole('button', { name: 'Upload this device’s library', exact: true }).click();
    await confirmDialog(pc);
    await expect.poll(() => remote?.revision).toBe(1);
    expect(remote?.snapshot.words[0].manuallyDifficult).toBe(true);
    await expect(pc.locator('[data-sync-phase=synced]').first()).toBeVisible();
    await phone.goto('/settings?section=account');
    await phone.getByRole('button', { name: 'Connect this device', exact: true }).click();
    await expect.poll(() => notes(phone)).toBe('desktop');
    // Let the worker install before navigating to the page that goes offline.
    await phone.evaluate(() => navigator.serviceWorker.ready.then(() => true));
    await phone.goto('/vocabulary');
    await expect.poll(() => phone.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    // The toggle's name follows its state ("Mark … as difficult" / "Remove difficult marking for …").
    const manual = phone.getByRole('button', {
      name: /^(Mark .* as difficult|Remove difficult marking for .*)$/,
    });
    await expect(manual).toHaveAttribute('aria-pressed', 'true');
    await contexts[1].setOffline(true);
    await manual.click();
    await expect(manual).toHaveAttribute('aria-pressed', 'false');
    await phone.goto('/settings?section=account');
    await pc.goto('/settings?section=appearance');
    // The theme stays on the device (v0.17.0); another preference makes the account newer.
    await pc.getByLabel('Theme', { exact: true }).selectOption('light');
    await pc.getByLabel('Subtle animations').click();
    await expect.poll(() => remote?.snapshot.settings[0].animations).toBe(false);
    expect(remote?.snapshot.settings[0].theme).toBe('dark');
    await pc.goto('/settings?section=account');
    await contexts[1].setOffline(true);
    await mutate(phone, 'offline phone');
    await mutate(pc, 'new desktop');
    await pc.getByRole('button', { name: 'Sync now', exact: true }).click();
    await expect.poll(() => remote?.snapshot.words[0].notes).toBe('new desktop');
    await contexts[1].setOffline(false);
    await expect(phone.locator('[data-sync-phase=conflict]').last()).toBeVisible();
    expect(await notes(phone)).toBe('offline phone');
    await phone.goto('/');
    await expect(phone.getByRole('alert')).toContainText('conflict decision');
    await expect(phone.getByText(/^Sync:/)).toHaveCount(0);
    await phone.getByRole('link', { name: 'Open Account', exact: true }).click();
    await phone.getByRole('button', { name: 'Keep this device’s version', exact: true }).click();
    await mutate(pc, 'another desktop edit');
    await pc.getByRole('button', { name: 'Sync now', exact: true }).click();
    await expect.poll(() => remote?.snapshot.words[0].notes).toBe('another desktop edit');
    await confirmDialog(phone);
    await expect(
      phone.getByText('The remote library changed. Review the conflict again.'),
    ).toBeVisible();
    expect(remote?.snapshot.words[0].notes).toBe('another desktop edit');
    expect(await notes(phone)).toBe('offline phone');
    await phone.getByRole('button', { name: 'Keep this device’s version', exact: true }).click();
    await confirmDialog(phone);
    await expect.poll(() => remote?.snapshot.words[0].notes).toBe('offline phone');
    expect(remote?.snapshot.words[0].manuallyDifficult).toBe(false);
    await pc.getByRole('button', { name: 'Sync now', exact: true }).click();
    await expect.poll(() => notes(pc)).toBe('offline phone');

    // A16: each distinct library is kept once; the learner removes older copies after review,
    // while the latest pair (this phone's library and the last remote one) stays protected.
    const copyNotes = () =>
      phone.evaluate(async () => {
        const rows = await new Promise<{ key: string; value: { packed: { data: Uint8Array } } }[]>(
          (resolve, reject) => {
            const open = indexedDB.open('kotoba');
            open.onerror = () => reject(open.error);
            open.onsuccess = () => {
              const get = open.result
                .transaction('deviceState')
                .objectStore('deviceState')
                .getAll();
              get.onsuccess = () => {
                open.result.close();
                resolve(get.result);
              };
            };
          },
        );
        const notes = [];
        for (const { key, value } of rows) {
          if (!key.startsWith('sync-recovery-')) continue;
          const file = new Blob([value.packed.data as BlobPart]);
          const library = (await new Response(
            file.stream().pipeThrough(new DecompressionStream('gzip')),
          ).json()) as { words: { notes?: string }[] };
          notes.push(library.words[0]?.notes ?? '');
        }
        return notes.sort();
      });
    expect(await copyNotes()).toEqual(['', 'another desktop edit', 'new desktop', 'offline phone']);
    // v0.16.6: saved backups are managed in Data & backups → Manage saved backups.
    await phone.goto('/settings?section=data');
    await phone.getByRole('button', { name: /Manage saved backups/ }).click();
    const saved = phone.getByRole('dialog', { name: 'Saved backups' });
    const removable = saved.locator('.recovery-list input:not([disabled])');
    await expect(removable).toHaveCount(2);
    for (const box of await removable.all()) await box.check();
    await saved.getByRole('button', { name: 'Remove selected', exact: true }).click();
    const review = phone.locator('.confirm-dialog');
    await expect(review).toContainText('Remove 2 saved backups?');
    await expect(review).toContainText('Before connecting this device (');
    await expect(review).toContainText('Account version (');
    await confirmDialog(phone, 'Remove backups');
    await expect.poll(copyNotes).toEqual(['another desktop edit', 'offline phone']);
    await expect(removable).toHaveCount(0);
    await phone.keyboard.press('Escape');
    await phone.goto('/settings?section=account');
    expect(new Set(uploads.map((upload) => upload.rpc))).toEqual(
      new Set(['save_learning_snapshot_v16']),
    );

    // A37: a reset on one device is not undone by another device's older study time.
    const row = (id: string): LedgerRow => ({
      id,
      day: '2026-12-08',
      exercise: 'reading',
      durationMs: 4000,
    });
    const oldPhone = '0c8f1d4e-6f2a-4b8e-9a51-3d2f6c7b8a90';
    await writeLedger(phone, [row(oldPhone)]);
    await phone.getByRole('button', { name: 'Sync now', exact: true }).click();
    await expect.poll(() => remote?.snapshot.studyTime.map((r) => r.id)).toEqual([oldPhone]);
    await pc.getByRole('button', { name: 'Sync now', exact: true }).click();
    await expect.poll(() => readLedger(pc)).toEqual([oldPhone]);
    await contexts[1].setOffline(true);
    const offlinePhone = '1d9e2f5a-7a3b-4c9f-8b62-4e3a7d8c9ba1';
    await writeLedger(phone, [{ ...row(oldPhone), durationMs: 9000 }, row(offlinePhone)]);
    const reset = 'b7a1c2d3-e4f5-4a6b-8c7d-9e0f1a2b3c4d';
    await writeLedger(pc, [], reset);
    await pc.getByRole('button', { name: 'Sync now', exact: true }).click();
    await expect.poll(() => markerOf(remote?.snapshot)).toBe(reset);
    expect(remote?.snapshot.studyTime).toEqual([]);
    expect(uploads.at(-1)).toMatchObject({ full: true, expected: null, replace: true });
    await contexts[1].setOffline(false);
    await phone.getByRole('button', { name: 'Sync now', exact: true }).click();
    await expect.poll(() => readLedger(phone)).toEqual([]);
    await phone.getByRole('button', { name: 'Sync now', exact: true }).click();
    await expect(phone.locator('[data-sync-phase=synced]').first()).toBeVisible();
    expect(remote?.snapshot.studyTime).toEqual([]);
    expect(markerOf(remote?.snapshot)).toBe(reset);

    // A38: a transient server outage is retried automatically while the browser stays online.
    // The background check that follows an in-app edit meets the outage; only the automatic
    // retry, not a user action or the 30 s cadence, can deliver the edit within the poll window.
    // (The edit goes through the application, whose change marker lets idle checks skip reading
    // the library, A15; the raw `mutate` helper bypasses it and is followed by Sync now.)
    await expect(pc.locator('[data-sync-phase=synced]').first()).toBeVisible();
    // Let debounced follow-up checks from earlier edits (2.5 s) run first.
    await pc.waitForTimeout(3000);
    await pc.goto('/vocabulary');
    const marking = pc.getByRole('button', {
      name: /^(Mark .* as difficult|Remove difficult marking for .*)$/,
    });
    await expect(marking).toHaveAttribute('aria-pressed', 'false');
    // v0.16.3 (issue #14): a transient failure that the automatic retry recovers raises no
    // alert at any point; Account still shows the retry, never success.
    const flashes: string[] = [];
    await pc.exposeFunction('syntheticAlertSeen', (text: string) => flashes.push(text));
    await pc.evaluate(() => {
      const report = () =>
        document
          .querySelectorAll('.sync-attention')
          .forEach((node) =>
            (
              window as unknown as { syntheticAlertSeen: (text: string) => void }
            ).syntheticAlertSeen(node.textContent ?? ''),
          );
      new MutationObserver(report).observe(document.body, { childList: true, subtree: true });
    });
    outage = 1;
    await marking.click();
    await pc
      .getByRole('dialog', { name: 'Remove automatically after a correct-answer streak?' })
      .getByRole('button', { name: 'No', exact: true })
      .click();
    await expect
      .poll(() => remote?.snapshot.words[0].manuallyDifficult, { timeout: 10000 })
      .toBe(true);
    expect(outage).toBe(0);
    expect(flashes).toEqual([]);
    await expect(pc.getByRole('alert')).toHaveCount(0);
    // A persistent outage is reported once the automatic retries are exhausted, stays visible
    // through later attempts, survives a reload with the change still pending, and the change
    // reaches the server once it recovers.
    await pc.waitForTimeout(3000);
    outage = 1000;
    await marking.click();
    await expect(pc.getByRole('alert')).toContainText('Progress could not synchronize.', {
      timeout: 20000,
    });
    expect(remote?.snapshot.words[0].manuallyDifficult).toBe(true);
    await pc.reload();
    await expect(
      pc.getByRole('button', { name: /^(Mark .* as difficult|Remove difficult marking for .*)$/ }),
    ).toHaveAttribute('aria-pressed', 'false');
    await expect(pc.getByRole('alert')).toContainText('Progress could not synchronize.', {
      timeout: 20000,
    });
    outage = 0;
    await pc.goto('/settings?section=account');
    await pc.getByRole('button', { name: 'Sync now', exact: true }).click();
    await expect
      .poll(() => remote?.snapshot.words[0].manuallyDifficult, { timeout: 10000 })
      .toBe(false);
    await expect(pc.getByRole('alert')).toHaveCount(0);
    await pc.goto('/settings?section=account');
    // Restore the note the later offline-reload checks expect on both devices.
    await mutate(pc, 'offline phone');
    await pc.getByRole('button', { name: 'Sync now', exact: true }).click();
    await expect.poll(() => remote?.snapshot.words[0].notes).toBe('offline phone');
    await phone.getByRole('button', { name: 'Sync now', exact: true }).click();
    await expect.poll(() => notes(phone)).toBe('offline phone');
    // Neural transport is mocked with a silent WAV, not an audible quality test.
    let generations = 0;
    const requestedVoices: string[] = [];
    const wav = Buffer.alloc(16044);
    wav.write('RIFF');
    wav.writeUInt32LE(wav.length - 8, 4);
    wav.write('WAVEfmt ', 8);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(8000, 24);
    wav.writeUInt32LE(16000, 28);
    wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34);
    wav.write('data', 36);
    wav.writeUInt32LE(16000, 40);
    await contexts[0].route('**/functions/v1/japanese-audio', async (route) => {
      if (route.request().method() === 'OPTIONS')
        return route.fulfill({
          status: 204,
          headers: {
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Headers': '*',
            'Access-Control-Allow-Methods': 'POST,OPTIONS',
          },
        });
      expect(route.request().headers().authorization).toContain('Bearer ');
      generations++;
      requestedVoices.push(route.request().postDataJSON().voice);
      await route.fulfill({
        headers: { 'Content-Type': 'audio/wav', 'Access-Control-Allow-Origin': '*' },
        body: wav,
      });
    });
    const instrumentAudio = () => {
      const original = HTMLMediaElement.prototype.play;
      Object.assign(window, { syntheticAudioPlays: 0 });
      document.addEventListener('click', () => performance.mark('audio-action'), true);
      HTMLMediaElement.prototype.play = function () {
        const state = window as unknown as { syntheticAudioPlays: number };
        state.syntheticAudioPlays++;
        if (performance.getEntriesByName('audio-action').length)
          performance.measure('audio-play', 'audio-action');
        return original.call(this);
      };
    };
    await pc.addInitScript(instrumentAudio);
    await pc.evaluate(instrumentAudio);
    await pc.goto('/settings?section=audio');
    await pc.getByLabel('Japanese voice').selectOption('ja-JP-KeitaNeural');
    await pc.getByRole('button', { name: 'Test voice', exact: true }).click();
    await expect.poll(() => generations).toBe(1);
    await expect
      .poll(() =>
        pc.evaluate(
          () =>
            new Promise<number>((resolve) => {
              const open = indexedDB.open('kotoba-audio');
              open.onsuccess = () => {
                const database = open.result,
                  tx = database.transaction('recordings'),
                  get = tx.objectStore('recordings').count();
                get.onsuccess = () => resolve(get.result);
                tx.oncomplete = () => database.close();
              };
            }),
        ),
      )
      .toBe(1);
    await contexts[0].setOffline(true);
    await pc.getByRole('button', { name: 'Test voice', exact: true }).click();
    await expect
      .poll(() =>
        pc.evaluate(
          () => (window as unknown as { syntheticAudioPlays: number }).syntheticAudioPlays,
        ),
      )
      .toBe(2);
    expect(generations).toBe(1);
    await contexts[0].setOffline(false);
    await pc.evaluate(
      () =>
        new Promise<void>((resolve, reject) => {
          const open = indexedDB.open('kotoba');
          open.onsuccess = () => {
            const db = open.result,
              tx = db.transaction(['words', 'packs', 'settings'], 'readwrite');
            tx.objectStore('packs').put({
              id: 'audio-pack',
              name: 'Synthetic audio pack',
              description: '',
              starter: false,
            });
            const get = tx.objectStore('words').get('synthetic-mobile');
            get.onsuccess = () =>
              tx.objectStore('words').put({ ...get.result, packIds: ['audio-pack'] });
            const settings = tx.objectStore('settings').get('user');
            settings.onsuccess = () =>
              tx.objectStore('settings').put({
                ...settings.result,
                pronunciation: {
                  ...settings.result.pronunciation,
                  autoWord: true,
                  neuralVoice: 'ja-JP-KeitaNeural',
                },
                config: {
                  ...settings.result.config,
                  adaptive: false,
                  exercises: ['ja-en-type'],
                  count: 1,
                  packIds: ['audio-pack'],
                },
              });
            tx.oncomplete = () => {
              db.close();
              resolve();
            };
            tx.onerror = () => reject(tx.error);
          };
        }),
    );
    await pc.goto('/packs/audio-pack/learn');
    await pc.getByRole('button', { name: 'Start learning', exact: true }).click();
    await pc.getByRole('button', { name: 'Pronounce word', exact: true }).click();
    await expect.poll(() => generations).toBe(2);
    await expect
      .poll(() =>
        pc.evaluate(
          () => (window as unknown as { syntheticAudioPlays: number }).syntheticAudioPlays,
        ),
      )
      .toBe(1);
    await pc.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect
      .poll(() =>
        pc.evaluate(
          () => (window as unknown as { syntheticAudioPlays: number }).syntheticAudioPlays,
        ),
      )
      .toBe(2);
    if (process.env.KOTOBA_PROFILE_AUDIO)
      console.log(
        'Connected introduction, click to media.play (ms)',
        await pc.evaluate(() => performance.getEntriesByName('audio-play').map((e) => e.duration)),
      );
    // A one-word pack's final introduction keeps the ordinary ratings (v0.14.5).
    await pc.getByRole('button', { name: /^Unfamiliar/ }).click();
    await pc.getByRole('button', { name: 'Finish session', exact: true }).click();
    await confirmDialog(pc);
    await pc.goto('/');
    await expect(pc.getByText(/^Sync:/)).toHaveCount(0);
    await startQuickPractice(pc);
    await pc.getByLabel('Your answer', { exact: true }).fill('synthetic wrong');
    await pc.getByRole('button', { name: /Check answer/ }).click();
    await expect
      .poll(() =>
        pc.evaluate(
          () => (window as unknown as { syntheticAudioPlays: number }).syntheticAudioPlays,
        ),
      )
      .toBe(1);
    expect(generations).toBe(2);
    expect(requestedVoices).toEqual(['ja-JP-KeitaNeural', 'ja-JP-KeitaNeural']);
    await pc.getByRole('link', { name: 'Settings', exact: true }).click();
    await pc
      .getByRole('navigation', { name: 'Settings sections' })
      .getByRole('button', { name: 'Audio', exact: true })
      .click();
    // v0.16.1: playback diagnostics are in Advanced audio settings.
    await openSection(pc, 'Advanced audio settings');
    await expect(pc.getByText(/Last playback: Neural cache/)).toBeVisible();
    await phone.evaluate(() => navigator.serviceWorker.ready.then(() => true));
    await phone.reload();
    await expect(phone.getByRole('heading', { name: 'Account', level: 1 })).toBeVisible();
    await contexts[1].setOffline(true);
    await phone.reload();
    await expect(phone.getByRole('heading', { name: 'Account', level: 1 })).toBeVisible();
    expect(await notes(phone)).toBe('offline phone');
    const offlineIcon = await phone.evaluate(async () => {
      const response = await fetch('icon-maskable-512.png?v=0.5.2');
      return {
        ok: response.ok,
        type: response.headers.get('content-type'),
        bytes: (await response.arrayBuffer()).byteLength,
      };
    });
    expect(offlineIcon.ok).toBe(true);
    expect(offlineIcon.type).toBe('image/png');
    expect(offlineIcon.bytes).toBeGreaterThan(0);
    const manifest = await pc.evaluate(
      async () => await (await fetch(new URL('manifest.webmanifest', location.href))).json(),
    );
    expect(manifest.display).toBe('standalone');
    expect(manifest.icons.some((i: { sizes: string }) => i.sizes === '512x512')).toBe(true);
    expect(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    // Sign-out confirmation (A10): the sync lock is free while the owner decides, Cancel keeps
    // the library, and confirming clears this device under the lock.
    await pc.goto('/settings?section=account');
    await pc.getByRole('button', { name: 'Sync now', exact: true }).click();
    await expect(pc.locator('[data-sync-phase=synced]').first()).toHaveText('Up to date');
    const signOut = pc
      .locator('.settings-content')
      .getByRole('button', { name: 'Sign out', exact: true });
    await signOut.click();
    const confirmation = pc.locator('.confirm-dialog');
    await expect(confirmation).toContainText('stay in your account');
    await expect(confirmation.getByRole('button', { name: 'Cancel' })).toBeFocused();
    const heldLocks = () =>
      pc.evaluate(async () => (await navigator.locks.query()).held?.map((lock) => lock.name));
    expect(await heldLocks()).not.toContain('kotoba-sync');
    await pc.keyboard.press('Escape');
    await expect(confirmation).toHaveCount(0);
    expect(await notes(pc)).toBe('offline phone');
    expect(await heldLocks()).not.toContain('kotoba-sync');
    await signOut.click();
    await expect(confirmation).toBeVisible();
    await confirmAfterAccountSwitch(pc);
    await expect(pc.getByText('Account changed. Review the action again.')).toBeVisible();
    expect(await notes(pc)).toBe('offline phone');
    await restoreTestAccount(pc);
    await signOut.click();
    // Sign-out reloads the document. Read IndexedDB in the new page.
    await Promise.all([pc.waitForEvent('load'), confirmDialog(pc)]);
    await expect.poll(() => notes(pc)).toBeUndefined();
    // The reloaded page may synchronize briefly; the lock is released, never held on. A read
    // during the reload itself proves nothing, so it counts as held and is read again.
    await expect.poll(() => heldLocks().catch(() => ['kotoba-sync'])).not.toContain('kotoba-sync');
  } finally {
    await Promise.all(contexts.map((c) => c.close()));
  }
});

test('audio prefetch prepares the next recordings once over a delayed service (v0.16.4)', async ({
  page,
  context,
}) => {
  await authenticate(context);
  // Neural transport is mocked with a delayed silent body; never a paid or audible request.
  const generated: string[] = [];
  const requestTimes: number[] = [];
  const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': '*',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  };
  await page.route(`${cloudUrl}/**`, async (route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (request.url().includes('/rpc/pull_learning_rows_v177'))
      return route.fulfill({
        status: 404,
        headers,
        json: { code: 'PGRST202', message: 'Function unavailable' },
      });
    if (request.url().includes('/functions/v1/japanese-audio')) {
      requestTimes.push(performance.now());
      generated.push(request.postDataJSON().text);
      await new Promise((resolve) => setTimeout(resolve, 600));
      return route.fulfill({ headers, contentType: 'audio/mpeg', body: Buffer.alloc(64) });
    }
    if (request.url().includes('/rest/v1/')) return route.fulfill({ headers, json: [] });
    return route.fulfill({ headers, json: { id: owner, email: 'synthetic@example.test' } });
  });
  await page.addInitScript(() => {
    const state = { plays: 0 };
    Object.assign(window, { prefetchFixture: state });
    HTMLMediaElement.prototype.play = function () {
      state.plays++;
      queueMicrotask(() => this.dispatchEvent(new Event('playing')));
      return Promise.resolve();
    };
  });
  const plays = () =>
    page.evaluate(
      () => (window as unknown as { prefetchFixture: { plays: number } }).prefetchFixture.plays,
    );
  await page.goto('/settings?section=account');
  await page.getByRole('heading', { name: 'Account', exact: true }).waitFor();
  test.skip(
    await page
      .getByText('Synchronization isn’t available in this build.', { exact: false })
      .isVisible(),
    'Requires configured Supabase public build variables.',
  );
  const words = starterWords().slice(0, 8);
  const config = {
    ...defaultConfig,
    adaptive: false,
    maxRetries: 0,
    count: 7,
    exercises: ['en-ja-choice' as const],
  };
  const questions = words.slice(0, 7).map((word, i) => {
    const q = registry['en-ja-choice'].generate(word, words, seeded(i + 1), config, 4, []);
    q.phase = 'initial';
    return q;
  });
  const session: Session = {
    id: 'synthetic-prefetch',
    config,
    questions,
    index: 0,
    status: 'active',
    resolved: [],
    hintedQuestionIds: [],
    seed: 1,
    planned: questions.length,
    startedAt: '2026-01-01T00:00:00.000Z',
  };
  const settings = {
    ...defaultSettings,
    pronunciation: {
      ...defaultPronunciation,
      provider: 'neural',
      autoWord: true,
      autoSentence: false,
    },
  };
  await page.evaluate(
    ({ words, session, settings }) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('kotoba');
        open.onsuccess = () => {
          const db = open.result,
            tx = db.transaction(['words', 'sessions', 'settings'], 'readwrite');
          for (const word of words) tx.objectStore('words').put(word);
          tx.objectStore('sessions').put(session);
          tx.objectStore('settings').put(settings);
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    { words, session, settings },
  );
  const speech = (i: number) => questions[i].targets[0].reading || questions[i].targets[0].japanese;
  const opened = performance.now();
  await page.goto(`/practice?session=${session.id}`);
  await page.locator('.question-area').waitFor();
  // The current question first, then the next four, one request each and in order; nothing plays.
  await expect.poll(() => generated, { timeout: 15_000 }).toEqual([0, 1, 2, 3, 4].map(speech));
  expect(await plays()).toBe(0);
  const answer = async (i: number) => {
    const index = questions[i].choices.findIndex((c) => c.id === questions[i].targets[0].id);
    await page.locator('.answer-card').nth(index).click();
    await expect(page.locator('.feedback-correct')).toBeVisible();
  };
  // Warm automatic playback: immediate, from the device cache, no further request.
  const before = generated.length;
  const started = Date.now();
  await answer(0);
  await expect.poll(plays).toBe(1);
  const warm = Date.now() - started;
  expect(warm).toBeLessThan(600);
  if (process.env.KOTOBA_PROFILE_AUDIO)
    console.log(
      'Delayed prefetch, navigation to requests and warm answer to observed play (ms)',
      JSON.stringify({ requests: requestTimes.map((t) => Math.round(t - opened)), warm }),
    );
  expect(generated).toHaveLength(before);
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect.poll(() => generated, { timeout: 10_000 }).toEqual([0, 1, 2, 3, 4, 5].map(speech));
  await answer(1);
  await expect.poll(plays).toBe(2);
  // Offline: nothing optional is requested; the prepared recording still plays.
  await context.setOffline(true);
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.waitForTimeout(800);
  expect(generated).toHaveLength(6);
  await answer(2);
  await expect.poll(plays).toBe(3);
  await context.setOffline(false);
});
