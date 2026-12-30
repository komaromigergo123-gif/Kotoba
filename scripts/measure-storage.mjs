// Where a library's storage goes (issue #27, phase 2.1): rows and JSON size per table of synthetic
// libraries, what the fields of sessions and answers add, and what the browser stores on disk.
// Usage: node scripts/measure-storage.mjs <checkout with dist> [--fixture=small,large,history]
//   [--packed] waits until finished sessions share their words and sentences.
import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { awaitSavedHistory, seed, sizes } from './bench-fixture.mjs';

const args = process.argv.slice(2);
const option = (name, fallback) =>
  args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? fallback;
const dir = path.resolve(args.find((a) => !a.startsWith('--')) ?? '.');
const port = Number(option('port', '4295'));
const origin = `http://127.0.0.1:${port}`;
const server = spawn('node', ['scripts/serve.mjs'], {
  cwd: dir,
  env: { ...process.env, KOTOBA_TEST_PORT: String(port) },
  stdio: 'ignore',
});
const browser = await chromium.launch({ executablePath: process.env.KOTOBA_TEST_CHROMIUM });
try {
  await new Promise((r) => setTimeout(r, 600));
  for (const name of option('fixture', 'small,large,history').split(',')) {
    const context = await browser.newContext();
    const page = await context.newPage();
    page.setDefaultTimeout(300_000);
    await page.goto(origin);
    await page.getByRole('button', { name: 'Add starter collection', exact: true }).waitFor();
    await page.evaluate(seed, sizes[name]);
    await page.goto(origin);
    await page.locator('.learning-hero').waitFor();
    await awaitSavedHistory(page);
    const unpacked = () =>
      page.evaluate(
        () =>
          new Promise((resolve) => {
            const open = indexedDB.open('kotoba');
            open.onsuccess = () => {
              const db = open.result;
              let whole = 0;
              const cursor = db.transaction('sessions').objectStore('sessions').openCursor();
              cursor.onsuccess = () => {
                const at = cursor.result;
                if (at) {
                  if (!at.value.packed && at.value.status !== 'active') whole++;
                  return at.continue();
                }
                db.close();
                resolve(whole);
              };
            };
          }),
      );
    while (args.includes('--packed') && (await unpacked())) await page.waitForTimeout(5000);
    const report = await page.evaluate(async () => {
      const db = await new Promise((resolve) => {
        const open = indexedDB.open('kotoba');
        open.onsuccess = () => resolve(open.result);
      });
      const bytes = (value) => new TextEncoder().encode(JSON.stringify(value) ?? '').length;
      const tables = {};
      const fields = {};
      for (const table of db.objectStoreNames)
        await new Promise((resolve) => {
          const total = (tables[table] = { rows: 0, kib: 0 });
          const own = (fields[table] = {});
          const cursor = db.transaction(table).objectStore(table).openCursor();
          cursor.onsuccess = () => {
            const at = cursor.result;
            if (!at) return resolve();
            total.rows++;
            total.kib += bytes(at.value) / 1024;
            if (table === 'attempts')
              for (const [key, value] of Object.entries(at.value))
                own[key] = (own[key] ?? 0) + (bytes(value) + key.length + 4) / 1024;
            if (table === 'sessions')
              for (const question of at.value.questions ?? [])
                for (const [key, value] of Object.entries(question))
                  own[`questions.${key}`] =
                    (own[`questions.${key}`] ?? 0) + (bytes(value) + key.length + 4) / 1024;
            at.continue();
          };
        });
      db.close();
      const tidy = (record) =>
        Object.fromEntries(
          Object.entries(record)
            .filter(([, kib]) => kib >= 1)
            .sort((a, b) => b[1] - a[1])
            .map(([key, kib]) => [key, Math.round(kib)]),
        );
      const { usageDetails, usage } = await navigator.storage.estimate();
      return {
        tables: Object.fromEntries(
          Object.entries(tables)
            .filter(([, t]) => t.rows)
            .map(([key, t]) => [key, { rows: t.rows, kib: Math.round(t.kib) }]),
        ),
        sessions: tidy(fields.sessions),
        attempts: tidy(fields.attempts),
        diskMiB: Math.round(((usageDetails?.indexedDB ?? usage) / 2 ** 20) * 10) / 10,
      };
    });
    console.log(JSON.stringify({ fixture: name, ...sizes[name], ...report }));
    await context.close();
  }
} finally {
  await browser.close();
  server.kill();
}
