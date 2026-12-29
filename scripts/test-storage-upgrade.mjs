// Pass the released v0.17.6 checkout built at / as the first argument. Route
// only its assets through the same isolated origin, never an installed profile.
import { chromium, expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { seed, sizes, instrument, awaitSavedHistory } from './bench-fixture.mjs';

const base = process.argv[2];
if (!base) throw new Error('Provide the v0.17.6 checkout with a production dist directory.');
const origin = 'http://127.0.0.1:4291';
const servers = [base, '.'].map((cwd, i) =>
  spawn('node', ['scripts/serve.mjs'], {
    cwd,
    env: { ...process.env, KOTOBA_TEST_PORT: String(4290 + i) },
    stdio: 'ignore',
  }),
);
const browser = await chromium.launch({
  executablePath: process.env.KOTOBA_TEST_CHROMIUM,
  args: ['--mute-audio'],
});
try {
  await new Promise((resolve) => setTimeout(resolve, 1500));
  assert(servers.every((child) => child.exitCode === null));
  const context = await browser.newContext({ serviceWorkers: 'block' });
  await context.addInitScript(instrument);
  const page = await context.newPage();
  page.setDefaultTimeout(180000);
  let legacy = true;
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/idle')
      return route.fulfill({ contentType: 'text/html', body: '<p>Closed</p>' });
    if (!legacy) return route.continue();
    url.port = '4290';
    return route.fulfill({ response: await route.fetch({ url: url.href }) });
  });
  const state = () =>
    page.evaluate(
      () =>
        new Promise((resolve, reject) => {
          const open = indexedDB.open('kotoba');
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const db = open.result;
            const tx = db.transaction([...db.objectStoreNames]);
            const snapshot = {};
            const keep = (name, request) =>
              (request.onsuccess = () => {
                snapshot[name] = request.result;
              });
            for (const name of ['words', 'sessions', 'attempts', 'examples'])
              keep(name, tx.objectStore(name).count());
            for (const name of ['settings', 'packLearning'])
              keep(name, tx.objectStore(name).getAll());
            keep('active', tx.objectStore('sessions').get('current'));
            keep('last', tx.objectStore('attempts').get('bench-attempt-099999'));
            tx.oncomplete = () => {
              db.close();
              resolve({ version: db.version, snapshot });
            };
            tx.onabort = () => reject(tx.error);
          };
        }),
    );
  await page.goto(origin);
  await page.getByRole('button', { name: 'Add starter collection', exact: true }).waitFor();
  await page.evaluate(seed, { ...sizes.stress, guided: true });
  await page.goto(origin + '/idle');
  const before = await state();
  assert.equal(before.version, 140);
  assert.equal(before.snapshot.attempts, 100000);
  assert.ok(before.snapshot.active);
  await page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const request = indexedDB.open('kotoba', 150);
        request.onupgradeneeded = () => {
          request.result.createObjectStore('changeLog', { keyPath: 'seq', autoIncrement: true });
          request.transaction.objectStore('attempts').clear();
          request.transaction.abort();
        };
        request.onerror = () =>
          request.error.name === 'AbortError' ? resolve() : reject(request.error);
        request.onsuccess = () => reject(new Error('Upgrade did not abort'));
      }),
  );
  assert.deepEqual(await state(), before);
  console.log(
    'PASS aborted upgrade preserves version, counts, settings, last answer and active session',
  );
  legacy = false;
  await page.goto(origin);
  await page.locator('.learning-hero').waitFor();
  const after = await state();
  assert.equal(after.version, 150);
  assert.deepEqual(after.snapshot, before.snapshot);
  console.log('PASS v14 → v15 with 10,000 words and 100,000 attempts');
  await awaitSavedHistory(page);
  await page.reload();
  await page.locator('.learning-hero').waitFor();
  const reads = await page.evaluate(() => window.bench.reads);
  assert(
    !reads.attempts && !reads.sessions && reads.wordHistory && reads.sessionIndex,
    JSON.stringify(reads),
  );
  console.log('PASS saved history reopen', reads);
  legacy = true;
  await page.goto(origin);
  await expect(page.getByText('Kotoba was updated in another tab.', { exact: true })).toBeVisible({
    timeout: 60000,
  });
  assert.deepEqual(await state(), after);
  console.log('PASS v0.17.6 reports read-only after upgrade');
  legacy = false;
  await page.goto(origin + '/packs/bench-pack-0/learn');
  await page.locator('[data-practice-answer]').waitFor();
  assert.deepEqual((await state()).snapshot.active, before.snapshot.active);
  console.log('PASS forward recovery resumes the active question');
} finally {
  await browser.close();
  servers.forEach((server) => server.kill());
}
