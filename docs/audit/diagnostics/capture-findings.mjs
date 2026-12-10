// Audit evidence capture (2026-12-10). Synthetic, isolated browser profiles only; nothing is sent
// to Supabase or Azure (audio is mocked, the build has no cloud configuration).
// Usage: npm run build (local-only), node scripts/serve.mjs (another shell), then
//   node docs/audit/diagnostics/capture-findings.mjs
// Writes screenshots to docs/audit/screenshots/ and prints observed session plans.
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const base = process.env.KOTOBA_BASE_URL ?? 'http://127.0.0.1:4173';
const out = new URL('../screenshots/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.KOTOBA_TEST_CHROMIUM ?? '/opt/pw-browsers/chromium',
});

async function profile({ width, height, dark = false, touch = false }) {
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 2,
    colorScheme: dark ? 'dark' : 'light',
    hasTouch: touch,
    isMobile: touch,
  });
  await context.route('**/functions/v1/japanese-audio', (r) => r.fulfill({ status: 503 }));
  await context.addInitScript(() => {
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: {
        getVoices: () => [],
        speak() {},
        cancel() {},
        pause() {},
        resume() {},
        addEventListener() {},
        removeEventListener() {},
      },
    });
    HTMLMediaElement.prototype.play = async function () {};
  });
  const page = await context.newPage();
  page.on('pageerror', (e) => console.log('pageerror', e.message));
  await page.goto(base + '/');
  await page.getByRole('button', { name: 'Add starter collection', exact: true }).click();
  // Wait until the starter collection is committed (same condition as e2e addStarter).
  const start = page
    .locator('.activity-card')
    .filter({ hasText: 'Quick practice' })
    .getByRole('button', { name: /Start practice|Open Practice/ });
  await start.waitFor();
  for (let i = 0; i < 100 && !(await start.isEnabled()); i++) await page.waitForTimeout(100);
  return { context, page };
}

/** Reads a whole IndexedDB table of the synthetic profile. */
const table = (page, name) =>
  page.evaluate(
    (name) =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('kotoba');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const request = open.result.transaction(name).objectStore(name).getAll();
          request.onsuccess = () => {
            open.result.close();
            resolve(request.result);
          };
        };
      }),
    name,
  );

/** Marks every synthetic word familiar so adaptive selection does not choose introductions. */
async function familiarize(page) {
  await page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('kotoba');
        open.onsuccess = () => {
          const tx = open.result.transaction('words', 'readwrite');
          const store = tx.objectStore('words');
          const all = store.getAll();
          all.onsuccess = () => {
            for (const w of all.result) store.put({ ...w, familiarity: 'familiar' });
          };
          tx.oncomplete = () => {
            open.result.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
  );
  await page.reload();
}

async function customSetup(page, exercises, { adaptive, count }) {
  await page.goto(base + '/practice?activity=custom');
  const setup = page.getByRole('dialog', { name: 'Custom practice' });
  const toggle = setup.getByLabel('Choose exercises adaptively');
  if (adaptive) await toggle.check();
  else await toggle.uncheck();
  await setup.locator('.setup-exercises input').first().waitFor();
  const checked = setup.locator('.setup-exercises input:checked');
  while (await checked.count()) await checked.first().uncheck();
  for (const name of exercises) await setup.getByLabel(name, { exact: true }).check();
  await setup.getByLabel('Question count').fill(String(count));
  return setup;
}

// 1. Custom practice: only Kanji reading selected, "Choose exercises adaptively" left on (default).
for (const device of [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'phone', width: 412, height: 915, touch: true },
]) {
  const { context, page } = await profile(device);
  await familiarize(page);
  const setup = await customSetup(page, ['Kanji reading'], { adaptive: true, count: 12 });
  await setup.screenshot({ path: `${out}custom-practice-kanji-only-adaptive-${device.name}.png` });
  if (device.name === 'desktop') {
    await setup.getByRole('button', { name: /Start/ }).click();
    await page.locator('.exercise-stage, .session').first().waitFor();
    await page.waitForTimeout(500);
    const session = (await table(page, 'sessions')).find((s) => s.status === 'active');
    const planned = session.questions.map(
      (q) => q.exercise + (q.recallDirection ? `:${q.recallDirection}` : ''),
    );
    console.log('Kanji reading only + adaptive, planned exercises:', planned.join(', '));
    // Step through the session and capture the first directional Mental recall card.
    for (let i = 0; i < 12; i++) {
      const current = (await table(page, 'sessions')).find((s) => s.status === 'active');
      if (!current) break;
      const q = current.questions[current.index];
      console.log(
        `question ${current.index + 1} shown as ${q.exercise} ${q.recallDirection ?? ''}`,
      );
      if (q.exercise === 'mental' && q.recallDirection) {
        await page.waitForTimeout(300);
        await page.screenshot({
          path: `${out}custom-practice-kanji-only-got-mental-${q.recallDirection}.png`,
        });
        break;
      }
      if (q.exercise === 'mental') {
        await page.getByRole('button', { name: /^Check answer/ }).click();
        await page.getByRole('button', { name: /^Knew it/ }).click();
      } else {
        await page.getByRole('button', { name: /^Reveal answer/ }).click();
        await page.getByRole('button', { name: /^Continue/ }).click();
      }
      await page.waitForTimeout(250);
    }
  }
  await context.close();
}

// 2. Meaning recall: "Accept & save alternative meaning" stores a new primary meaning.
{
  const { context, page } = await profile({ width: 1440, height: 900 });
  const setup = await customSetup(page, ['Meaning recall'], { adaptive: false, count: 1 });
  await setup.getByRole('button', { name: 'Start practice' }).click();
  const input = page.getByLabel('Your answer');
  await input.fill('a loosely related synonym');
  await page.getByRole('button', { name: /^Check answer/ }).click();
  await page.getByRole('button', { name: /^Accept & save alternative meaning/ }).click();
  const dialog = page.locator('.confirm-dialog');
  await dialog.waitFor();
  await page.waitForTimeout(800); // let the dialog finish its opening transition
  await page.screenshot({ path: `${out}accept-save-alternative-dialog.png` });
  await dialog.locator('.dialog-actions > .btn').last().click();
  await dialog.waitFor({ state: 'detached' });
  const session = (await table(page, 'sessions'))[0];
  const wordId = session.questions[0].targets[0].id;
  const word = (await table(page, 'words')).find((w) => w.id === wordId);
  console.log('after Accept & save alternative meaning:', word.japanese, word.meanings);
  await page.getByRole('button', { name: 'Edit vocabulary' }).click();
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${out}accept-save-alternative-word-editor.png` });
  await context.close();
}

await browser.close();
