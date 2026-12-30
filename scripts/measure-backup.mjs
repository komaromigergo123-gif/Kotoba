// Backup capacity benchmark (issue #27, phase 2): writes and restores full backups of synthetic
// libraries of about the given sizes, on a production build, and reports time, file size, the
// longest block of the page and memory. Fresh browser profiles and synthetic data only.
// Usage: node scripts/measure-backup.mjs <checkout with dist> [--mib=120,135,185,230] [--out=name]
//   [--busy] keeps changing the library from another tab, and stops after the file is written.
import { chromium } from '@playwright/test';
import { execFileSync, spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { instrument, seed } from './bench-fixture.mjs';

const args = process.argv.slice(2);
const option = (name, fallback) =>
  args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? fallback;
const dir = path.resolve(args.find((a) => !a.startsWith('--')) ?? '.');
const sizes = option('mib', '120,135,185,230').split(',').map(Number);
const port = Number(option('port', '4290'));
const origin = `http://127.0.0.1:${port}`;
const PER_ANSWER = 1429; // Bytes of backup JSON one answer of the fixture takes.

/** Resident memory of the browser's renderer processes, in MiB. */
function rendererMemory(marker) {
  const rows = execFileSync('ps', ['-eo', 'rss=,args='], { encoding: 'utf8' }).split('\n');
  return Math.max(
    0,
    ...rows
      .filter((row) => row.includes('--type=renderer') && row.includes(marker))
      .map((row) => Number.parseInt(row, 10) / 1024),
  );
}
async function measure(size) {
  const profile = await mkdtemp(path.join(tmpdir(), 'kotoba-bench-'));
  const marker = path.basename(profile);
  const context = await chromium.launchPersistentContext(profile, {
    executablePath: process.env.KOTOBA_TEST_CHROMIUM,
    args: [`--js-flags=`, `--user-agent=bench-${marker}`],
    acceptDownloads: true,
    viewport: { width: 1280, height: 900 },
  });
  await context.addInitScript(instrument);
  const page = context.pages()[0] ?? (await context.newPage());
  page.setDefaultTimeout(600_000);
  const cdp = await context.newCDPSession(page);
  const heap = async () => (await cdp.send('Runtime.getHeapUsage')).usedSize / 2 ** 20;
  const result = { mib: size };
  const during = async (name, work) => {
    await cdp.send('HeapProfiler.collectGarbage');
    const [baseHeap, baseMemory] = [await heap(), rendererMemory(marker)];
    let [peakHeap, peakMemory, running] = [0, 0, true];
    const watch = (async () => {
      while (running) {
        peakHeap = Math.max(peakHeap, await heap().catch(() => 0));
        peakMemory = Math.max(peakMemory, rendererMemory(marker));
        await new Promise((r) => setTimeout(r, 100));
      }
    })();
    await page.evaluate(() => void (window.bench.long = []));
    const start = performance.now();
    const value = await work();
    result[name] = {
      ms: Math.round(performance.now() - start),
      heapMiB: Math.round(peakHeap - baseHeap),
      rendererMiB: Math.round(peakMemory - baseMemory),
      longestBlockMs: Math.round(await page.evaluate(() => Math.max(0, ...window.bench.long))),
    };
    running = false;
    await watch;
    return value;
  };
  try {
    await page.goto(origin);
    await page.getByRole('button', { name: 'Add starter collection', exact: true }).waitFor();
    const sessions = Math.round((size * 2 ** 20 - 3_800_000) / PER_ANSWER / 20);
    await page.evaluate(seed, { words: 5000, sessions, perSession: 20 });
    result.answers = sessions * 20;
    await page.goto(`${origin}/settings?section=data`);
    const button = page.getByRole('button', { name: 'Download backup', exact: true });
    await button.first().waitFor();
    await page.waitForTimeout(3000);
    if (args.includes('--busy')) {
      const other = await context.newPage();
      await other.goto(`${origin}/settings?section=data`);
      await other.evaluate(() => {
        const open = indexedDB.open('kotoba');
        open.onsuccess = () =>
          setInterval(() => {
            const log = open.result.transaction('changeLog', 'readwrite').objectStore('changeLog');
            const last = log.openCursor(null, 'prev');
            last.onsuccess = () => {
              const { seq: _seq, ...row } = last.result?.value ?? { table: 'words', keys: [] };
              log.add(row);
            };
          }, 500);
      });
      await page.bringToFront();
    }
    const file = path.join(profile, 'backup.bin');
    const saved = await during('write', async () => {
      const download = page.waitForEvent('download').then((d) => d);
      const refused = page
        .getByText(/above the .* limit/)
        .first()
        .waitFor()
        .then(() => undefined);
      refused.catch(() => undefined);
      await button.first().click();
      return Promise.race([download, refused]);
    });
    if (!saved) return { ...result, refused: true };
    await saved.saveAs(file);
    result.fileMiB = Math.round(((await stat(file)).size / 2 ** 20) * 10) / 10;
    if (args.includes('--busy')) return result;
    const confirm = page.getByRole('button', { name: 'Replace data & restore', exact: true });
    await during('check', async () => {
      await page.getByLabel('Restore backup file').setInputFiles(file);
      await confirm.waitFor();
    });
    await during('replace', async () => {
      await confirm.click();
      await page.getByText('Backup restored.').first().waitFor();
    });
    return result;
  } finally {
    await context.close();
    await rm(profile, { recursive: true, force: true });
  }
}
const server = spawn('node', ['scripts/serve.mjs'], {
  cwd: dir,
  env: { ...process.env, KOTOBA_TEST_PORT: String(port) },
  stdio: 'ignore',
});
try {
  await new Promise((r) => setTimeout(r, 800));
  const results = [];
  for (const size of sizes) {
    results.push(await measure(size).catch((error) => ({ mib: size, error: error.message })));
    console.log(JSON.stringify(results.at(-1)));
  }
  await mkdir('artifacts', { recursive: true });
  await writeFile(`artifacts/${option('out', 'backup')}.json`, JSON.stringify(results, null, 2));
} finally {
  server.kill();
}
