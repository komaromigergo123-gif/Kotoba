// Real Chrome installation + historical release upgrade. Only isolated synthetic profiles.
// Prepare historical /Kotoba/ builds as documented in TESTING.md, then run this file.
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { readFile, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { chromium, expect } from '@playwright/test';
import { loadEnv } from 'vite';
const config = loadEnv('production', process.cwd(), 'VITE_');
const cloudUrl = config.VITE_SUPABASE_URL;
const owner = '11111111-1111-4111-8111-111111111111';
const key = cloudUrl
  ? `sb-${new URL(cloudUrl).hostname.split('.')[0]}-auth-token`
  : 'synthetic-credentials';
const v061 = process.argv.includes('--v061-only');
const v0120 = process.argv.includes('--v0120-only');
const v0146 = process.argv.includes('--v0146-only');
const v0148 = process.argv.includes('--v0148-only');
const v0180 = process.argv.includes('--v0180-only');
const v0177 = v0180 || process.argv.includes('--v0177-only');
const v0176 = v0177 || process.argv.includes('--v0176-only');
const v0175 = v0176 || process.argv.includes('--v0175-only');
const v0174 = v0175 || process.argv.includes('--v0174-only');
const v0173 = v0174 || process.argv.includes('--v0173-only');
const v0172 = v0173 || process.argv.includes('--v0172-only');
const v0171 = v0172 || process.argv.includes('--v0171-only');
// Every later upgrade repeats the earlier checks with its own additions.
const v0170 = v0171 || process.argv.includes('--v0170-only');
// The v0.17.0 upgrade repeats every v0.16.9 check with its own additions.
const v0169 = v0170 || process.argv.includes('--v0169-only');
const v0135 = process.argv.includes('--v0135-only');
const v0110 = process.argv.includes('--v0110-only');
const v0101 = process.argv.includes('--v0101-only');
const v0100 = process.argv.includes('--v0100-only');
const v091 = process.argv.includes('--v091-only');
const v090 = process.argv.includes('--v090-only');
const v080 = process.argv.includes('--v080-only');
const v014x = v0146 || v0148 || v0169;
const applicationSettings = v091 || v0100 || v0101 || v0110 || v0120 || v0135 || v014x;
const currentAudioCache = v061 || v080 || v090 || applicationSettings;
const roots = {
  '0.18.0': path.resolve('artifacts/upgrade/v0180-base/dist'),
  '0.17.7': path.resolve('artifacts/upgrade/v0177-base/dist'),
  '0.17.6': path.resolve('artifacts/upgrade/v0176-base/dist'),
  '0.17.5': path.resolve('artifacts/upgrade/v0175-base/dist'),
  '0.17.4': path.resolve('artifacts/upgrade/v0174-base/dist'),
  '0.17.3': path.resolve('artifacts/upgrade/v0173-base/dist'),
  '0.17.2': path.resolve('artifacts/upgrade/v0172-base/dist'),
  '0.17.1': path.resolve('artifacts/upgrade/v0171-base/dist'),
  '0.17.0': path.resolve('artifacts/upgrade/v0170-base/dist'),
  '0.16.9': path.resolve('artifacts/upgrade/v0169-base/dist'),
  '0.14.8': path.resolve('artifacts/upgrade/v0148-base/dist'),
  '0.14.6': path.resolve('artifacts/upgrade/v0146-base/dist'),
  '0.13.5': path.resolve('artifacts/upgrade/v0135-base/dist'),
  candidate: path.resolve(
    v0177
      ? v0180
        ? 'artifacts/upgrade/v0180'
        : 'artifacts/upgrade/v0177'
      : v0176
        ? 'artifacts/upgrade/v0176'
        : v0175
          ? 'artifacts/upgrade/v0175'
          : v0174
            ? 'artifacts/upgrade/v0174'
            : v0173
              ? 'artifacts/upgrade/v0173'
              : v0172
                ? 'artifacts/upgrade/v0172'
                : v0171
                  ? 'artifacts/upgrade/v0171'
                  : v0170
                    ? 'artifacts/upgrade/v0170'
                    : v0169
                      ? 'artifacts/upgrade/v0169'
                      : v0148
                        ? 'artifacts/upgrade/v0148'
                        : v0146
                          ? 'artifacts/upgrade/v0146'
                          : 'artifacts/upgrade/v0135',
  ),
  '0.12.0': path.resolve('artifacts/upgrade/v0120'),
  '0.11.0': path.resolve(v0120 ? 'artifacts/upgrade/v0110-base/dist' : 'artifacts/upgrade/v0110'),
  '0.10.2': path.resolve('artifacts/upgrade/v0102-base/dist'),
  '0.10.1': path.resolve('artifacts/upgrade/v0101'),
  '0.10.0': path.resolve(v0101 ? 'artifacts/upgrade/v0100-base/dist' : 'artifacts/upgrade/v0100'),
  '0.9.2': path.resolve('artifacts/upgrade/v092-base/dist'),
  '0.9.1': path.resolve('artifacts/upgrade/v091'),
  '0.8.1': path.resolve('artifacts/upgrade/v081/dist'),
  '0.9.0': path.resolve(v091 ? 'artifacts/upgrade/v090-base/dist' : 'artifacts/upgrade/v090'),
  '0.7.3': path.resolve('artifacts/upgrade/v073/dist'),
  '0.8.0': path.resolve('artifacts/upgrade/v080'),
  '0.5.1': path.resolve(process.env.KOTOBA_UPGRADE_051 || 'artifacts/upgrade/v051/dist'),
  '0.5.2': path.resolve(process.env.KOTOBA_UPGRADE_052 || 'artifacts/upgrade/v052/dist'),
  '0.5.3': path.resolve('artifacts/upgrade/v053/dist'),
  '0.6.1': path.resolve('artifacts/upgrade/v061'),
  '0.6.0': path.resolve(process.env.KOTOBA_UPGRADE_CURRENT || 'artifacts/upgrade/current'),
};
// The candidate is labelled with the working tree's package version.
const packageVersion = JSON.parse(await readFile(path.resolve('package.json'), 'utf8')).version;
const label = (release) => (release === 'candidate' ? packageVersion : release);
const releaseOnly = currentAudioCache || process.argv.includes('--v060-only');
const upgrades = [
  [v0180, '0.18.0', 'candidate'],
  [v0177 && !v0180, '0.17.7', 'candidate'],
  [v0176 && !v0177, '0.17.6', 'candidate'],
  [v0175, '0.17.5', 'candidate'],
  [v0174, '0.17.4', 'candidate'],
  [v0173, '0.17.3', 'candidate'],
  [v0172, '0.17.2', 'candidate'],
  [v0171, '0.17.1', 'candidate'],
  [v0170, '0.17.0', 'candidate'],
  [v0169, '0.16.9', 'candidate'],
  [v0148, '0.14.8', 'candidate'],
  [v0146, '0.14.6', 'candidate'],
  [v0135, '0.13.5', 'candidate'],
  [v0120, '0.11.0', '0.12.0'],
  [v0110, '0.10.2', '0.11.0'],
  [v0101, '0.10.0', '0.10.1'],
  [v0100, '0.9.2', '0.10.0'],
  [v091, '0.9.0', '0.9.1'],
  [v090, '0.8.1', '0.9.0'],
  [v080, '0.7.3', '0.8.0'],
  [v061, '0.6.0', '0.6.1'],
];
const [, fromRelease, toRelease] = upgrades.find(([enabled]) => enabled) ?? [
  true,
  '0.5.3',
  '0.6.0',
];
for (const release of releaseOnly ? [fromRelease, toRelease] : ['0.5.1', '0.5.2', '0.5.3', '0.6.0'])
  await readFile(path.join(roots[release], 'sw.js'));
let version = releaseOnly ? fromRelease : '0.5.1';
let blocked = '';
let workerRevision = 0;
const requests = [];
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1:4174');
  requests.push(url.pathname);
  const file = url.pathname.replace(/^\/Kotoba\//, '') || 'index.html';
  if (!url.pathname.startsWith('/Kotoba/') || (blocked && file.includes(blocked)))
    return res.writeHead(404).end();
  const filename = path.resolve(roots[version], file);
  if (!filename.startsWith(roots[version] + path.sep)) return res.writeHead(403).end();
  try {
    const body = await readFile(filename);
    const type =
      {
        '.html': 'text/html',
        '.js': 'text/javascript',
        '.css': 'text/css',
        '.webmanifest': 'application/manifest+json',
        '.png': 'image/png',
        '.svg': 'image/svg+xml',
        // As GitHub Pages serves the analyzer (v0.14.9) and its compressed dictionary.
        '.wasm': 'application/wasm',
        '.json': 'application/json',
        '.gz': 'application/gzip',
      }[path.extname(filename)] || 'application/octet-stream';
    res
      .writeHead(200, { 'Content-Type': type, 'Cache-Control': 'max-age=600' })
      .end(
        file === 'sw.js' && workerRevision
          ? Buffer.concat([body, Buffer.from('\n// Test revision ' + workerRevision)])
          : body,
      );
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((resolve) => server.listen(4174, '127.0.0.1', resolve));
const url = 'http://127.0.0.1:4174/Kotoba/';
await mkdir('artifacts/upgrade/profiles', { recursive: true });
const profile = await mkdtemp(path.resolve('artifacts/upgrade/profiles/run-'));
const context = await chromium.launchPersistentContext(profile, {
  ...(process.env.KOTOBA_TEST_CHROMIUM
    ? { executablePath: process.env.KOTOBA_TEST_CHROMIUM }
    : { channel: 'chrome' }),
  args: ['--mute-audio'],
  headless: true,
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
});
const results = [];
async function checkpoint(name) {
  results.push(name);
  console.log('PASS', name);
}
async function snapshot(page) {
  return page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('kotoba');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction([...db.objectStoreNames]);
          const rows = {};
          for (const name of db.objectStoreNames) {
            // Only portable and pre-existing device records have an equivalent before v15 and v16.
            if (
              [
                'changeLog',
                'syncRows',
                'wordHistory',
                'sessionHistory',
                'sessionIndex',
                'derivedState',
                'staging',
                'sessionSnapshots',
                'syncSnapshots',
              ].includes(name)
            )
              continue;
            const request = tx.objectStore(name).getAll();
            request.onsuccess = () => {
              rows[name] = request.result;
            };
          }
          tx.oncomplete = () => {
            // Since v16 an answered session is a first version with patches; its fixed fields
            // are in that first version.
            const journal = rows.sessionJournal ?? [];
            delete rows.sessionJournal;
            rows.sessions = rows.sessions?.map((row) =>
              row.journal ? journal.find(({ id, base }) => base && id === row.id)?.base : row,
            );
            db.close();
            if (rows.folders?.length === 0) delete rows.folders;
            if (rows.studyTime?.length === 0) delete rows.studyTime;
            resolve(rows);
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
  );
}
/**
 * Opens the page that names the installed version. Since v0.16.6 a phone shows Settings as a list
 * whose categories open as pages; earlier releases had an Application button (none before v0.9.1).
 */
const listSettings = (release) =>
  [
    'candidate',
    '0.18.0',
    '0.17.7',
    '0.17.6',
    '0.17.5',
    '0.17.4',
    '0.17.3',
    '0.17.2',
    '0.17.1',
    '0.17.0',
    '0.16.9',
  ].includes(release);
async function openAbout(page, release) {
  if (listSettings(release)) {
    await page.goto(url + '#/settings?section=app');
    await expect(page.getByText('Version ' + label(release), { exact: true })).toBeVisible();
    return;
  }
  await page.goto(url + '#/settings');
  if (
    v0100 ||
    v0101 ||
    v0110 ||
    v0120 ||
    v0135 ||
    v014x ||
    (applicationSettings && release !== fromRelease)
  )
    await page.getByRole('button', { name: 'Application', exact: true }).click();
  await expect(page.getByText('Kotoba v' + label(release), { exact: true })).toBeVisible();
}
/** The audio cache count, inside Advanced audio settings since v0.16.1. */
async function expectCachedRecording(page, release) {
  if (listSettings(release)) {
    await page.goto(url + '#/settings?section=audio');
    await page.locator('summary').filter({ hasText: 'Advanced audio settings' }).click();
  } else if (v080 || v090 || applicationSettings)
    await page.getByRole('button', { name: 'Audio', exact: true }).click();
  await expect(page.getByText(/On this device: 1 \/ 10,000 recordings/)).toBeVisible();
}
async function removeAsset(page, fragment) {
  await page.evaluate(async (fragment) => {
    for (const name of await caches.keys()) {
      if (!name.startsWith('workbox-precache-') || !name.endsWith('/Kotoba/')) continue;
      const cache = await caches.open(name);
      for (const request of await cache.keys())
        if (new URL(request.url).pathname.includes(fragment)) await cache.delete(request);
    }
  }, fragment);
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
}
try {
  await context.addInitScript(() => {
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: {
        getVoices: () => [],
        speak: () => {},
        cancel: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
      },
    });
    HTMLMediaElement.prototype.play = async function () {};
    HTMLMediaElement.prototype.pause = function () {};
  });
  await context.route('**/functions/v1/japanese-audio', (route) => route.abort());
  // Synthetic cached credentials; all cloud traffic is intercepted, no live account.
  await context.addInitScript(
    ({ owner, key }) => {
      if (localStorage.getItem(key)) return;
      const enc = (value) =>
        btoa(JSON.stringify(value)).replaceAll('=', '').replaceAll('+', '-').replaceAll('/', '_');
      localStorage.setItem(
        key,
        JSON.stringify({
          access_token: `${enc({ alg: 'HS256' })}.${enc({ sub: owner, exp: 4102444800, role: 'authenticated' })}.synthetic`,
          refresh_token: 'synthetic-only',
          token_type: 'bearer',
          expires_at: 4102444800,
          user: {
            id: owner,
            email: 'synthetic@example.test',
            aud: 'authenticated',
            app_metadata: {},
            user_metadata: {},
          },
        }),
      );
    },
    { owner, key },
  );
  if (cloudUrl)
    await context.route(`${cloudUrl}/**`, (route) =>
      route.fulfill({
        status: 503,
        headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' },
        body: '{}',
      }),
    );
  let page = context.pages()[0];
  page.on('dialog', (dialog) => dialog.accept());
  await page.goto(url);
  await page.getByRole('button', { name: 'Add starter collection', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Add starter collection', exact: true }),
  ).toHaveCount(0);
  if (v091) {
    await page.goto(url + '#/packs');
    await page.getByRole('button', { name: 'Downloadable packs', exact: true }).click();
    await page.getByRole('button', { name: 'Preview At a Japanese café' }).click();
    await page.getByRole('button', { name: 'Confirm import' }).click();
    await expect(page.getByRole('heading', { name: 'At a Japanese café' })).toBeVisible();
    await page.goto(url);
  }
  if (currentAudioCache) {
    await page.evaluate(
      ({ exercise, shortcuts }) =>
        new Promise((resolve, reject) => {
          const open = indexedDB.open('kotoba');
          open.onsuccess = () => {
            const db = open.result,
              tx = db.transaction('settings', 'readwrite'),
              store = tx.objectStore('settings');
            const get = store.get('user');
            get.onsuccess = () =>
              store.put({
                ...get.result,
                ...(shortcuts ? { shortcuts } : {}),
                config: {
                  ...get.result.config,
                  adaptive: false,
                  exercises: [exercise],
                  count: 10,
                },
              });
            tx.oncomplete = () => {
              db.close();
              resolve();
            };
            tx.onerror = () => reject(tx.error);
          };
        }),
      {
        exercise: v0100 ? 'en-ja-type' : 'ja-en-type',
        shortcuts: v0170 ? { tile10: ['Backquote'] } : undefined,
      },
    );
    await page.reload();
  }
  // Since v0.16.3 Quick practice starts from the Practice hub.
  if (v0169) await page.goto(url + '#/practice');
  // v0.13.5 Home names the quick-practice action "Start practice" under its Quick practice heading.
  if (v0135 || v014x)
    await page.getByRole('button', { name: 'Start practice', exact: true }).click();
  else if (currentAudioCache)
    await page.getByRole('button', { name: 'Quick practice', exact: true }).click();
  else
    await page
      .locator('.exercise-card')
      .filter({ has: page.getByRole('heading', { name: 'Type the meaning', exact: true }) })
      .click();
  await page
    .getByRole('textbox', { name: 'Your answer', exact: true })
    .fill('synthetic incorrect response');
  await page.getByRole('button', { name: /Check answer/ }).click();
  await expect(page.locator('.feedback')).toBeVisible();
  if (v0101) {
    // v0.10.0 could carry a legacy session forward from a restore or an earlier release.
    await page.evaluate(
      () =>
        new Promise((resolve, reject) => {
          const open = indexedDB.open('kotoba');
          open.onsuccess = () => {
            const db = open.result;
            const tx = db.transaction('sessions', 'readwrite');
            const first = tx.objectStore('sessions').openCursor();
            first.onsuccess = () => {
              const cursor = first.result;
              const session = cursor.value;
              cursor.update({
                ...session,
                config: { ...session.config, exercises: ['en-ja-type'] },
                questions: session.questions.map((question, i) =>
                  i === 0
                    ? question
                    : {
                        ...question,
                        exercise: 'en-ja-type',
                        skill: 'production',
                        prompt: question.targets[0].meanings[0],
                        expected: [question.targets[0].japanese],
                        acceptKana: false,
                      },
                ),
              });
            };
            tx.oncomplete = () => {
              db.close();
              resolve();
            };
            tx.onerror = () => reject(tx.error);
          };
        }),
    );
  }
  if (v080) {
    await page.evaluate(async () => {
      const open = indexedDB.open('kotoba');
      await new Promise((resolve, reject) => {
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction(['words', 'sessions'], 'readwrite');
          for (const name of ['words', 'sessions']) {
            const store = tx.objectStore(name);
            const first = store.openCursor();
            first.onsuccess = () => {
              const cursor = first.result;
              const value = cursor.value;
              cursor.update(
                name === 'words'
                  ? { ...value, manuallyDifficult: true }
                  : {
                      ...value,
                      config: { ...value.config, preparation: true, packIds: ['starter-everyday'] },
                    },
              );
            };
          }
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      });
    });
  }
  await page.goto(url + '?synthetic=guided#/packs/starter-everyday/learn');
  await page.getByRole('button', { name: 'Start learning', exact: true }).click();
  // v0.13.5 reveals the introduced word with Continue.
  await page.getByRole('button', { name: v0135 || v014x ? 'Continue' : /Reveal word/ }).click();
  await page.getByRole('button', { name: v014x ? /^Unfamiliar/ : /New to me/ }).click();
  await expect
    .poll(
      async () =>
        (await snapshot(page)).packLearning[0]?.groups[0]?.introduced &&
        Object.keys((await snapshot(page)).packLearning[0].groups[0].introduced).length,
    )
    .toBe(1);
  await page.evaluate(
    ({ owner, v0180 }) =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('kotoba');
        open.onsuccess = () => {
          const db = open.result,
            tx = db.transaction(
              v0180 ? ['deviceState', 'folders', 'packs', 'words'] : ['deviceState'],
              'readwrite',
            );
          // Keep the full before/after comparison meaningful for folders and recovery too.
          if (v0180) {
            const folderId = 'synthetic-folder';
            tx.objectStore('folders').add({ id: folderId, name: 'Upgrade check' });
            const pack = tx.objectStore('packs').get('starter-everyday');
            pack.onsuccess = () => tx.objectStore('packs').put({ ...pack.result, folderId });
            const first = tx.objectStore('words').openCursor();
            first.onsuccess = () =>
              first.result.update({
                ...first.result.value,
                manuallyDifficult: true,
                difficultyRecovery: { enabled: true, markedAt: '2026-12-30T12:00:00.000Z' },
              });
          }
          tx.objectStore('deviceState').put({
            key: 'sync-state',
            value: { owner, revision: 7, base: 'synthetic acknowledged prior library' },
          });
          tx.objectStore('deviceState').put({
            key: 'sync-recovery-synthetic',
            value: { owner, note: 'synthetic retained recovery checkpoint' },
          });
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    { owner, v0180 },
  );
  await page.evaluate(
    (v061) =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('kotoba-audio', v061 ? 20 : 10);
        open.onupgradeneeded = () => {
          open.result
            .createObjectStore('recordings', { keyPath: 'key' })
            .createIndex('used', 'used');
          if (v061) {
            open.result
              .createObjectStore('entries', { keyPath: 'key' })
              .createIndex('used', 'used');
            open.result.createObjectStore('accounting', { keyPath: 'key' });
          }
        };
        open.onsuccess = () => {
          const db = open.result,
            tx = db.transaction(
              v061 ? ['recordings', 'entries', 'accounting'] : ['recordings'],
              'readwrite',
            );
          if (v061) {
            tx.objectStore('entries').put({ key: 'synthetic-preserved-audio', bytes: 8, used: 1 });
            tx.objectStore('accounting').put({
              key: 'state',
              bytes: 8,
              count: 1,
              limit: 524288000,
            });
          }
          tx.objectStore('recordings').put({
            key: 'synthetic-preserved-audio',
            bytes: 8,
            used: 1,
            blob: new Blob(['existing']),
          });
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    currentAudioCache,
  );
  const before = await snapshot(page);
  if (v0180) {
    assert.equal(before.folders[0].id, 'synthetic-folder');
    assert.ok(before.packs.some((p) => p.folderId === before.folders[0].id));
    assert.ok(before.words.some((w) => w.manuallyDifficult && w.difficultyRecovery?.enabled));
  }
  assert.equal(before.words.length, v091 ? 65 : 60);
  assert.equal(before.attempts.length, 1);
  assert.equal(before.sessions[0].status, 'active');
  if (v0100) assert.equal(before.sessions[0].questions[0].exercise, 'en-ja-type');
  const credentials = await page.evaluate((key) => localStorage.getItem(key), key);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  const browserCdp = await context.browser().newBrowserCDPSession();
  await browserCdp.send('PWA.install', { manifestId: url, installUrlOrBundleUrl: url });
  const launchedPage = context.waitForEvent('page');
  const { targetId } = await browserCdp.send('PWA.launch', { manifestId: url });
  const installedPage = await launchedPage;
  await installedPage.waitForLoadState();
  await installedPage.close();
  assert.ok(targetId);
  for (const other of context.pages()) if (other !== page) await other.close();
  await checkpoint(
    `Installed and launched v${version} PWA with an actual checked attempt, active session, guided progress, credentials and pending sync`,
  );
  if (!releaseOnly) {
    await page.reload();
    await page.getByRole('link', { name: 'Settings', exact: true }).click();
    await expect(page.getByText('Kotoba v0.5.1', { exact: true })).toBeVisible();
    version = '0.5.2';
    await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
    await page.getByRole('button', { name: 'Apply available update', exact: true }).click();
    await expect(page.getByText('Kotoba v0.5.2', { exact: true })).toBeVisible();
    assert.deepEqual(await snapshot(page), before);
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByText('Kotoba v0.5.2', { exact: true })).toBeVisible();
    assert.deepEqual(await snapshot(page), before);
    await context.setOffline(false);
    await checkpoint(
      'v0.5.2 update through Settings and offline lazy Settings startup preserved every database table',
    );
    // Explicit fault injection, not a claim about the phone: missing main bundle.
    await removeAsset(page, '/assets/index-');
    blocked = 'assets/index-';
    await page.reload();
    await expect(page.locator('#root')).toBeEmpty();
    assert.equal(await page.locator('#startup-recovery').count(), 0);
    await checkpoint('Injected missing entry asset reproduced the old unrecoverable empty root');
    blocked = '';
    version = '0.5.3';
    // Equivalent to unregistering only this scope in chrome://serviceworker-internals.
    await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).unregister());
    for (const open of context.pages()) await open.close();
    page = await context.newPage();
    await page.goto(url);
    await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
    assert.deepEqual(await snapshot(page), before);
    assert.equal(await page.evaluate((key) => localStorage.getItem(key), key), credentials);
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
    await checkpoint(
      'Recovered affected v0.5.2 install by unregistering only its worker, closing it, and reopening v0.5.3; all data and credentials identical',
    );
    await removeAsset(page, '/assets/index-');
    blocked = 'assets/index-';
    await page.reload();
    await expect(
      page.getByRole('heading', { name: 'Kotoba could not open', exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Update application files', exact: true }),
    ).toBeVisible();
    blocked = '';
    await page.getByRole('button', { name: 'Update application files', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
    assert.deepEqual(await snapshot(page), before);
    await checkpoint(
      'v0.5.3 missing entry asset displayed recovery and repaired without deleting storage',
    );
    await removeAsset(page, '/assets/Analytics-');
    blocked = 'assets/Analytics-';
    await page.getByRole('link', { name: 'Statistics', exact: true }).click();
    await expect(
      page.getByRole('heading', { name: 'Kotoba could not open', exact: true }),
    ).toBeVisible();
    blocked = '';
    await page.getByRole('button', { name: 'Update application files', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
    assert.deepEqual(await snapshot(page), before);
    await checkpoint(
      'Lazy module failure displayed actionable recovery with unchanged learning data',
    );
    await page.goto(url + 'recover.html');
    await expect(
      page.getByRole('heading', { name: 'Kotoba could not open', exact: true }),
    ).toBeVisible();
    assert.equal(await page.locator('script[type="module"]').count(), 0);
    await context.setOffline(true);
    await page.getByRole('button', { name: 'Update application files', exact: true }).click();
    await expect(
      page.getByText('Connect to the internet, then try again.', { exact: true }),
    ).toBeVisible();
    await context.setOffline(false);
    await page.getByRole('button', { name: 'Update application files', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
    await context.setOffline(true);
    await page.reload();
    await page.getByRole('link', { name: 'Vocabulary', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Vocabulary', exact: true })).toBeVisible();
    assert.deepEqual(await snapshot(page), before);
    assert.equal(await page.evaluate((key) => localStorage.getItem(key), key), credentials);
    await context.setOffline(false);
    await checkpoint(
      'Standalone recovery bypassed SPA fallback; offline update guidance and offline lazy vocabulary remained functional',
    );
    await page.screenshot({ path: 'artifacts/upgrade/v053-mobile.png' });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const diagnosticFailure = await context.newPage();
    await diagnosticFailure.addInitScript(() => {
      performance.measure = () => {
        throw new Error('synthetic timing API failure');
      };
    });
    await diagnosticFailure.goto(url);
    await expect(
      diagnosticFailure.getByRole('heading', { name: 'Home', exact: true }),
    ).toBeVisible();
    await expect(diagnosticFailure.locator('#startup-recovery')).toBeHidden();
    assert.deepEqual(await snapshot(diagnosticFailure), before);
    await diagnosticFailure.close();
    await checkpoint(
      'Unavailable Performance.measure could not block existing learning data or deferred synchronization',
    );
    const broken = await context.newPage();
    await broken.addInitScript(() => {
      indexedDB.open = () => {
        throw new Error('synthetic IndexedDB unavailable');
      };
    });
    await broken.goto(url);
    await expect(
      broken.getByRole('heading', { name: 'Kotoba could not open', exact: true }),
    ).toBeVisible();
    await broken.close();
    await checkpoint('Database initialization failure displayed recovery before React mounted');
    const pending = await context.newPage();
    await pending.addInitScript(() => {
      indexedDB.open = () => ({});
    });
    await pending.goto(url);
    await expect(
      pending.getByRole('heading', { name: 'Kotoba could not open', exact: true }),
    ).toBeVisible({ timeout: 25000 });
    await expect(pending.locator('#startup-diagnostic')).toHaveText('Startup: startup-timeout');
    await pending.close();
    await checkpoint('Hung initialization exposed recovery without bypassing account isolation');
  }
  if (releaseOnly) {
    await openAbout(page, fromRelease);
    const upgraded = v0120
      ? {
          ...before,
          words: before.words.map(({ jlpt: _level, partOfSpeech: _pos, ...word }) => word),
        }
      : before;
    version = toRelease;
    await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
    await expect
      .poll(() =>
        page.evaluate(async () => {
          const r = await navigator.serviceWorker.getRegistration();
          return !!r.waiting && !r.installing;
        }),
      )
      .toBe(true);
    // Recovery may leave a previous script-URL replacement waiting. Remount Settings
    // after the actual new worker finishes so its update button targets that worker.
    await page.reload();
    await page.getByRole('button', { name: 'Apply available update', exact: true }).click();
    if (v014x)
      await Promise.all([
        page.waitForEvent('load'),
        page.getByRole('button', { name: 'Reload Kotoba', exact: true }).click(),
      ]);
    await openAbout(page, toRelease);
    // Only the v0.17.0 page offers a report, so the new files are running whatever their label.
    if (v0169)
      await expect(
        page.getByRole('button', { name: 'Report a problem', exact: true }),
      ).toBeVisible();
    const migrated = await snapshot(page);
    if (v0120) {
      assert.equal(migrated.undoCheckpoints.length, upgraded.undoCheckpoints.length);
      upgraded.undoCheckpoints = upgraded.undoCheckpoints.map((checkpoint, index) => ({
        ...checkpoint,
        guard: migrated.undoCheckpoints[index].guard,
      }));
    }
    assert.deepEqual(migrated, upgraded);
    assert.equal(await page.evaluate((key) => localStorage.getItem(key), key), credentials);
    await expectCachedRecording(page, toRelease);
    await context.setOffline(true);
    await openAbout(page, toRelease);
    await page.reload();
    await openAbout(page, toRelease);
    await page.getByRole('link', { name: 'Home', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
    assert.deepEqual(await snapshot(page), upgraded);
    await context.setOffline(false);
    await checkpoint(
      `Populated installed v${fromRelease} upgraded to v${label(toRelease)}${toRelease === 'candidate' ? ' candidate' : ''} online/offline with credentials, pending sync, interrupted learning and cached audio intact`,
    );
    // Failed asset loading remains recoverable after the new schema opens.
    await removeAsset(page, '/assets/index-');
    blocked = 'assets/index-';
    await page.reload();
    await expect(
      page.getByRole('heading', { name: 'Kotoba could not open', exact: true }),
    ).toBeVisible();
    blocked = '';
    await page.getByRole('button', { name: 'Update application files', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
    assert.deepEqual(await snapshot(page), upgraded);
    await checkpoint(
      `v${label(toRelease)} missing-asset startup recovers without resetting upgraded data`,
    );
  }
  if (v0169) {
    // The practice interrupted in v0.16.9 resumes on its saved feedback and counts once.
    const session = before.sessions.find((s) => !s.guided);
    await page.goto(url + '#/practice?session=' + session.id);
    await expect(page.locator('.feedback-incorrect')).toBeVisible();
    assert.deepEqual((await snapshot(page)).attempts, before.attempts);
    await page.getByRole('button', { name: /^Continue/ }).click();
    // The synthetic account cannot be reached: since v0.17.2 study goes on here without a question.
    await page.getByRole('textbox', { name: 'Your answer', exact: true }).fill('second answer');
    await page.getByRole('button', { name: /Check answer/ }).click();
    await expect.poll(async () => (await snapshot(page)).attempts.length).toBe(2);
    // The rows sync kept before the upgrade are still there, untouched.
    const { deviceState } = await snapshot(page);
    for (const row of before.deviceState)
      assert.deepEqual(
        deviceState.find((r) => r.key === row.key),
        row,
      );
    await checkpoint(
      `Practice interrupted in v${fromRelease} resumes in v${label(toRelease)} without a duplicate answer`,
    );
  }
  if (v0170) {
    // v0.17.1 reads the saved Quick practice as it was and keeps an old position key working.
    const session = (await snapshot(page)).sessions.find((s) => !s.guided);
    // v0.17.0 recorded no starting count; what v0.17.1 recorded is kept.
    assert.equal(session.difficultAtStart, v0171 ? 0 : undefined);
    await page.goto(url + '#/practice');
    await expect(page.locator('.learning-hero')).toContainText('Type the meaning');
    await expect(page.locator('.learning-hero')).toContainText('10 questions');
    // Phones hide Keyboard settings; e2e/v0171.spec.ts covers how the old key is shown.
    assert.deepEqual((await snapshot(page)).settings[0].shortcuts, { tile10: ['Backquote'] });
    await checkpoint('Saved Quick practice and an old position key are kept');
  }
  if (v0148) {
    // v0.14.9 (D22): the upgraded installation downloads the analyzer once, then reads
    // sentences offline from the device copy. Added after the data comparisons above.
    const precached = await page.evaluate(async () => {
      const paths = [];
      for (const name of await caches.keys())
        if (name.startsWith('workbox-precache-'))
          for (const request of await (await caches.open(name)).keys())
            paths.push(new URL(request.url).pathname);
      return paths;
    });
    assert.ok(precached.some((p) => /\/assets\/analyzer\.worker-[^/]+\.js$/.test(p)));
    assert.ok(!precached.some((p) => p.includes('/furigana/') || p.endsWith('.wasm')));
    await page.evaluate(
      () =>
        new Promise((resolve, reject) => {
          const open = indexedDB.open('kotoba');
          open.onsuccess = () => {
            const db = open.result;
            const tx = db.transaction(['words', 'examples'], 'readwrite');
            const all = tx.objectStore('words').getAll();
            all.onsuccess = () => {
              const eat = all.result.find((word) => word.japanese === '食べる');
              tx.objectStore('examples').put({
                id: 'upgrade-furigana-example',
                japanese: '今日は友達と日本料理を食べました。',
                translation: 'Today I ate Japanese food with a friend.',
                vocabularyIds: [eat.id],
                segments: [
                  { text: '今日は友達と日本料理を', blank: false, acceptedAnswers: [] },
                  { text: '食べ', blank: true, acceptedAnswers: ['食べ', 'たべ'] },
                  { text: 'ました。', blank: false, acceptedAnswers: [] },
                ],
              });
            };
            tx.oncomplete = () => {
              db.close();
              resolve();
            };
            tx.onerror = () => reject(tx.error);
          };
          open.onerror = () => reject(open.error);
        }),
    );
    // The application reads the library once per page; load the page again to see the example.
    await page.reload();
    const contextual = async () => {
      await page.goto(url + '#/vocabulary');
      await page.locator('.word-link').filter({ hasText: '食べる' }).click();
      const sentence = page.locator('.word-examples .sentence-text');
      await expect(sentence).toHaveAttribute('data-furigana', 'context', { timeout: 60000 });
      await expect(sentence.locator('ruby').filter({ hasText: '料理' })).toContainText('りょうり');
    };
    const downloads = requests.filter((p) => p.includes('/furigana/')).length;
    await contextual();
    assert.equal(requests.filter((p) => p.includes('/furigana/')).length - downloads, 9);
    await context.setOffline(true);
    await page.reload();
    await contextual();
    await context.setOffline(false);
    assert.equal(requests.filter((p) => p.includes('/furigana/')).length - downloads, 9);
    await checkpoint(
      `v${label(toRelease)} contextual furigana downloads its dictionary once after the upgrade and works offline`,
    );
  }
  if (v0100) {
    await page.goto(url + '#/practice?session=' + before.sessions[0].id);
    await expect(
      page.getByRole('heading', { name: 'Japanese recall (typing)', exact: true }),
    ).toBeVisible();
    await expect(page.locator('.feedback-incorrect')).toBeVisible();
    assert.deepEqual(await snapshot(page), before);
    await checkpoint('The v0.9.2 Japanese typing question and submitted feedback resume unchanged');
  }
  if (v0101) {
    await page.goto(url + '#/practice?session=' + before.sessions[0].id);
    await expect(page.locator('.feedback-incorrect')).toBeVisible();
    await expect
      .poll(async () => (await snapshot(page)).sessions[0].questions[1].exercise)
      .toBe('word-building');
    const repaired = await snapshot(page);
    const original = before.sessions[0];
    assert.deepEqual(repaired.attempts, before.attempts);
    assert.deepEqual(repaired.sessions[0].questions[0], original.questions[0]);
    assert.deepEqual(repaired.sessions[0].feedback, original.feedback);
    assert.deepEqual(
      repaired.sessions[0].questions.map((q) => [q.id, q.targets]),
      original.questions.map((q) => [q.id, q.targets]),
    );
    await page.getByRole('button', { name: 'Next question', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Word building', exact: true })).toBeVisible();
    await checkpoint(
      'Resume preserves submitted feedback and converts unanswered legacy typing after the installed upgrade',
    );
  }
  if (v091) {
    const application = url + '#/settings?section=app';
    const apply = page.getByRole('button', { name: 'Apply available update', exact: true });
    await page.goto(application);
    const check = page.getByRole('button', { name: 'Check for updates', exact: true });
    await check.click();
    await expect(page.getByText('Kotoba is up to date.')).toBeVisible();
    await context.setOffline(true);
    await check.click();
    await expect(page.getByText('Connect to the internet to check for updates.')).toBeVisible();
    workerRevision++;
    await context.setOffline(false);
    await expect(apply).toBeVisible();
    await page.getByRole('button', { name: 'Audio', exact: true }).click();
    await page.getByRole('button', { name: 'Application', exact: true }).click();
    await expect(apply).toBeVisible();
    await Promise.all([page.waitForEvent('load'), apply.click()]);
    await expect(apply).toHaveCount(0);
    await expect(page.getByText('Kotoba v0.9.1')).toBeVisible();
    await checkpoint(
      'Manual check reports offline and reconnect discovers a waiting worker without reloading',
    );

    await page.goto(url);
    await page.getByRole('link', { name: 'Resume practice', exact: true }).click();
    await expect(page.locator('.feedback')).toBeVisible();
    const activeURL = page.url();
    const navigations = [];
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame()) navigations.push(frame.url());
    });
    const updater = await context.newPage();
    updater.on('dialog', (dialog) => dialog.accept());
    await updater.addInitScript(() => {
      const now = performance.now.bind(performance);
      let elapsed = 0;
      performance.now = () => now() + elapsed;
      window.addEventListener('simulate-time-away', () => (elapsed += 61000));
    });
    await updater.goto(application);
    const updaterCheck = updater.getByRole('button', { name: 'Check for updates', exact: true });
    await expect(updater.getByText('Kotoba is up to date.')).toBeVisible();
    workerRevision++;
    const previousRequests = requests.filter((request) => request.endsWith('/sw.js')).length;
    await updater.evaluate(() => {
      window.dispatchEvent(new Event('simulate-time-away'));
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('focus'));
      void window.kotobaUpdates.check();
    });
    const updaterApply = updater.getByRole('button', {
      name: 'Apply available update',
      exact: true,
    });
    await expect(updaterApply).toBeVisible();
    assert.equal(
      requests.filter((request) => request.endsWith('/sw.js')).length,
      previousRequests + 1,
    );
    await expect(updaterCheck).toBeVisible();
    await updaterApply.click();
    await expect(updaterApply).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => window.kotobaUpdates.getStatus())).toBe('reload');
    await expect(page.locator('.feedback')).toBeVisible();
    assert.equal(page.url(), activeURL);
    assert.deepEqual(navigations, []);
    assert.deepEqual(await snapshot(page), before);
    await checkpoint(
      'One foreground check found a new worker and another tab applied it without reloading active learning',
    );
  }
  await writeFile(
    v0177
      ? v0180
        ? 'artifacts/upgrade/results-v0180.json'
        : 'artifacts/upgrade/results-v0177.json'
      : v0176
        ? 'artifacts/upgrade/results-v0176.json'
        : v0175
          ? 'artifacts/upgrade/results-v0175.json'
          : v0174
            ? 'artifacts/upgrade/results-v0174.json'
            : v0173
              ? 'artifacts/upgrade/results-v0173.json'
              : v0172
                ? 'artifacts/upgrade/results-v0172.json'
                : v0171
                  ? 'artifacts/upgrade/results-v0171.json'
                  : v0170
                    ? 'artifacts/upgrade/results-v0170.json'
                    : v0169
                      ? 'artifacts/upgrade/results-v0169.json'
                      : v0148
                        ? 'artifacts/upgrade/results-v0148.json'
                        : v0101
                          ? 'artifacts/upgrade/results-v0101.json'
                          : v0100
                            ? 'artifacts/upgrade/results-v0100.json'
                            : v091
                              ? 'artifacts/upgrade/results-v091.json'
                              : v090
                                ? 'artifacts/upgrade/results-v090.json'
                                : v080
                                  ? 'artifacts/upgrade/results-v080.json'
                                  : v061
                                    ? 'artifacts/upgrade/results-v061.json'
                                    : releaseOnly
                                      ? 'artifacts/upgrade/results-v060.json'
                                      : 'artifacts/upgrade/results.json',
    JSON.stringify(
      {
        results,
        historicalRoots: roots,
        phoneRootCause: 'Not reproduced on desktop Chrome; injected faults are separate tests.',
      },
      null,
      2,
    ),
  );
} catch (error) {
  for (const p of context.pages())
    console.error(
      'FAILURE PAGE',
      await p
        .locator('body')
        .innerText()
        .catch(() => ''),
      await p
        .evaluate(() => ({
          startup: !!window.kotobaStartup,
          controller: navigator.serviceWorker.controller?.scriptURL,
        }))
        .catch(() => ({})),
    );
  console.error('REQUESTS', requests.slice(-20));
  throw error;
} finally {
  await context.close();
  await new Promise((resolve) => server.close(resolve));
}
