// Pack ZIP export and import on a large studied library (v0.17.7): time, longest page block and
// what was written. Usage: node scripts/measure-transfer.mjs [--fixture=history,stress] [--cpu=4]
// Needs a current dist/. Synthetic data in a fresh browser profile; no account, no network.
import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import JSZip from 'jszip';
import { chromium } from 'playwright';
import { seed, sizes } from './bench-fixture.mjs';

const option = (name, fallback) =>
  process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const port = Number(option('port', '4391'));
const origin = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['scripts/serve.mjs'], {
  env: { ...process.env, KOTOBA_TEST_PORT: String(port) },
  stdio: 'ignore',
});
const browser = await chromium.launch({
  executablePath: process.env.KOTOBA_TEST_CHROMIUM || undefined,
});
try {
  for (const size of option('fixture', 'history,stress').split(',')) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    await page.addInitScript(() => {
      window.blocks = [];
      new PerformanceObserver((list) =>
        window.blocks.push(...list.getEntries().map((entry) => entry.duration)),
      ).observe({ type: 'longtask' });
    });
    for (let tries = 0; ; tries++)
      try {
        await page.goto(origin);
        break;
      } catch (error) {
        if (tries > 20) throw error;
        await page.waitForTimeout(250);
      }
    await page.getByRole('main').waitFor();
    await page.waitForTimeout(1000);
    await page.evaluate(seed, sizes[size]);
    await page.goto(`${origin}/packs`);
    const button = (name) => page.getByRole('button', { name, exact: typeof name === 'string' });
    await button('Export').waitFor();
    await page.waitForTimeout(3000);
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(option('cpu', '4')) });
    const changes = () =>
      page.evaluate(
        () =>
          new Promise((resolve, reject) => {
            const open = indexedDB.open('kotoba');
            open.onerror = () => reject(open.error);
            open.onsuccess = () => {
              const cursor = open.result
                .transaction('changeLog')
                .objectStore('changeLog')
                .openKeyCursor(null, 'prev');
              cursor.onsuccess = () => {
                open.result.close();
                resolve(cursor.result?.key ?? 0);
              };
            };
          }),
      );
    const measure = async (step, work) => {
      const before = await changes();
      await page.evaluate(() => (window.blocks = []));
      const start = performance.now();
      const result = await work();
      const ms = Math.round(performance.now() - start);
      await page.waitForTimeout(300);
      const blocks = await page.evaluate(() => window.blocks);
      const row = {
        size,
        step,
        ms,
        longestBlock: Math.round(Math.max(0, ...blocks)),
        logged: (await changes()) - before,
      };
      console.log(JSON.stringify(row));
      return result;
    };
    await button('Export').click();
    const buffer = await measure('export', async () => {
      const download = page.waitForEvent('download', { timeout: 120_000 });
      await button(/^Download ZIP/).click();
      return readFile(await (await download).path());
    });
    console.log(JSON.stringify({ size, zipKB: Math.round(buffer.length / 1024) }));
    const importZip = async (content, label) => {
      await button('Import').click();
      await measure(`${label}: review`, async () => {
        await page
          .getByLabel('Import file', { exact: true })
          .setInputFiles({ name: 'packs.zip', mimeType: 'application/zip', buffer: content });
        await button('Import 1 file').waitFor({ timeout: 120_000 });
      });
      await measure(`${label}: import`, async () => {
        await button('Import 1 file').click();
        await button('Done').waitFor({ timeout: 120_000 });
      });
      await button('Done').click();
    };
    await importZip(buffer, 'unedited');
    const zip = await JSZip.loadAsync(buffer);
    const files = Object.keys(zip.files).filter((name) => name.endsWith('.kotoba.json'));
    for (const name of files) {
      const pack = JSON.parse(await zip.file(name).async('string'));
      for (const entry of pack.vocabulary.slice(0, 10))
        for (const example of [
          ...(entry.examples ?? []),
          ...entry.meanings.flatMap((meaning) => meaning.examples ?? []),
        ])
          example.translation = `${example.translation} Corrected.`;
      zip.file(name, JSON.stringify(pack));
    }
    await importZip(
      await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }),
      `${files.length * 10} corrected`,
    );
    await context.close();
  }
} finally {
  await browser.close();
  server.kill();
}
