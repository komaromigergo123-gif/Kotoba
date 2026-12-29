// Interaction benchmark (issue #22, decision 64): answer feedback, Continue, keystrokes, editor
// typing with a closed and an open preview, history writes and exports, on synthetic libraries.
// Compares several production builds by interleaving their runs, so background load affects each
// alike. Usage: node scripts/measure-interactions.mjs <label>=<checkout> [<label>=<checkout> …]
// Options: --runs=3 --cpu=1,4 --fixture=small,large --samples=5 --questions=50 --out=<name>. Each checkout needs a current dist/.
// Fresh browser profiles and synthetic data only; writes artifacts/interactions.json.
import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { loadavg } from 'node:os';
import path from 'node:path';
import { instrument, seed, sizes, awaitSavedHistory } from './bench-fixture.mjs';

const args = process.argv.slice(2);
const option = (name, fallback) =>
  args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? fallback;
const builds = args
  .filter((a) => !a.startsWith('--'))
  .map((a, i) => {
    const [label, dir] = a.split('=');
    return { label, dir: path.resolve(dir || '.'), port: 4260 + i };
  });
const runs = Number(option('runs', '3'));
const cpus = option('cpu', '1,4').split(',').map(Number);
const fixtures = option('fixture', 'small,large').split(',');
const introduction = args.includes('--introduction');
const flash = args.includes('--flash');
const guided = introduction || args.includes('--guided');
const audit = flash || guided || args.includes('--audit');
const samples = Number(option('samples', '5'));
// Planned questions of the measured session: its saved row grows with them (AUD-03).
const questions = option('questions', '50');

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : null;
};
const round = (value) => (value === null ? null : Math.round(value * 10) / 10);

async function measure(browser, build, size, cpu) {
  const phone = audit && cpu > 1;
  const context = await browser.newContext({
    hasTouch: phone,
    viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 1000 },
  });
  await context.addInitScript(instrument);
  const page = await context.newPage();
  page.setDefaultTimeout(120000);
  const origin = `http://127.0.0.1:${build.port}`;
  const result = {};
  try {
    await page.goto(origin);
    await page.getByRole('button', { name: 'Add starter collection', exact: true }).waitFor();
    await page.evaluate(seed, { ...sizes[size], guided, introduction });
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
    let start = performance.now();
    await page.goto(origin);
    await page.locator('.learning-hero').waitFor();
    result.openHome = [performance.now() - start];
    result.homeReads = await page.evaluate(() => window.bench.reads);
    if (args.includes('--saved')) {
      // Wait for both background saves. Time only the subsequent cold navigation.
      await awaitSavedHistory(page);
      result.prepare = [performance.now() - start - result.openHome[0]];
      start = performance.now();
      await page.goto(origin);
      await page.locator('.learning-hero').waitFor();
      result.reopen = [performance.now() - start];
      result.reopenReads = await page.evaluate(() => window.bench.reads);
    }
    const typing = async (locator, text) => {
      await locator.click();
      await page.evaluate(() => (window.bench.keys = []));
      for (const key of text) {
        await page.keyboard.press(key);
        await page.waitForTimeout(30 * cpu);
      }
      return page.evaluate(() => {
        const { keys } = window.bench;
        window.bench.keys = undefined;
        return keys;
      });
    };
    // Practice: typed answers over the whole library.
    const setup = page.getByRole('dialog', { name: 'Custom practice' });
    const details = setup.locator('.setup-exercises-details');
    const checked = setup.locator('.setup-exercises input:checked');
    if (guided) {
      start = performance.now();
      await page.goto(origin + '/packs/bench-pack-0/learn');
    } else {
      await page.goto(`${origin}/practice?activity=custom`);
      await setup.waitFor();
      await details.waitFor();
      if (!(await details.evaluate((node) => node.open))) await details.locator('summary').click();
      await setup.locator('.setup-exercises input').first().waitFor();
      while (await checked.count()) await checked.first().uncheck();
      await setup.getByLabel(flash ? 'Flashcards' : 'Type the meaning', { exact: true }).check();
      await setup.getByLabel('Choose exercises adaptively').uncheck();
      await setup.getByLabel('Question count').fill(questions);
      start = performance.now();
      await setup.getByRole('button', { name: 'Start practice' }).click();
    }
    if (flash || introduction) {
      await page.locator(flash ? '.recall-answer' : '.discovery-question').waitFor();
      result.resume = [performance.now() - start];
      result.reveal = [];
      result.rate = [];
      await page.waitForTimeout(500 * cpu);
      for (let i = 0; i < Math.min(9, samples); i++) {
        result.reveal.push(
          await page.evaluate(() =>
            window.benchAct('button[data-practice-primary]:enabled', 'reveal'),
          ),
        );
        await page.waitForTimeout(200 * cpu);
        result.rate.push(
          await page.evaluate(
            (isFlash) =>
              window.benchAct('.recall-ratings button:enabled', isFlash ? 'newCard' : 'newWord'),
            flash,
          ),
        );
        await page.waitForTimeout(300 * cpu);
      }
      return result;
    }
    const answer = page.locator('[data-practice-answer]');
    await answer.waitFor();
    result.generate = [performance.now() - start];
    result.committed = [];
    result.answerKey = await typing(answer, 'abcdefgh');
    result.feedback = [];
    result.next = [];
    result.answerLong = [];
    for (let i = 0; i < samples; i++) {
      await answer.fill('synthetic response');
      await page.waitForTimeout(200);
      await page.evaluate(() =>
        Object.assign(window.bench, { long: [], puts: {}, reads: {}, counting: true }),
      );
      result.feedback.push(
        await page.evaluate(() =>
          window.benchAct('button[type=submit][data-practice-primary]', 'feedback'),
        ),
      );
      await page.waitForTimeout(400 * cpu);
      const { long, puts, reads } = await page.evaluate(() => {
        window.bench.counting = false;
        return structuredClone({ ...window.bench, keys: undefined });
      });
      result.committed.push(await page.evaluate(() => window.bench.commit));
      result.answerLong.push(Math.max(0, ...long));
      result.answerBytes = puts;
      result.answerReads = reads;
      result.next.push(
        await page.evaluate(() =>
          window.benchAct('button[data-practice-primary]:enabled', 'question'),
        ),
      );
      await page.waitForTimeout(150 * cpu);
    }
    if (guided) return result;
    if (audit) {
      start = performance.now();
      await page.getByRole('button', { name: 'Session history', exact: true }).click();
      await page.locator('.session-history-row').first().waitFor();
      result.history = [performance.now() - start];
      await page.keyboard.press('Escape');
    }
    if (audit) {
      result.heap = [];
      result.results = [];
      const finish = async () => {
        await page.getByRole('button', { name: 'Finish session', exact: true }).click();
        const confirm = page.locator('.confirm-dialog .dialog-actions > .btn').last();
        await confirm.waitFor();
        start = performance.now();
        await confirm.click();
        await page.locator('.session-results').waitFor();
        result.results.push(performance.now() - start);
        await cdp.send('HeapProfiler.collectGarbage');
        result.heap.push((await cdp.send('Runtime.getHeapUsage')).usedSize / 1048576);
      };
      await finish();
      for (let n = 0; n < 2; n++) {
        start = performance.now();
        await page.locator('.session-results [data-practice-primary]').click();
        await answer.waitFor();
        result.generate.push(performance.now() - start);
        await answer.fill('test');
        await page.evaluate(() =>
          window.benchAct('button[type=submit][data-practice-primary]', 'feedback'),
        );
        await finish();
      }
      start = performance.now();
      await page.goto(origin + '/packs/bench-pack-0/overview');
      await page.locator('.preparation-list').first().waitFor();
      result.overview = [performance.now() - start];
    }
    // Word editor from Vocabulary: typing with the preview closed, then open.
    if (audit) {
      start = performance.now();
      await page.goto(origin + '/statistics');
      await page.locator('.statistics-summary').waitFor();
      result.statistics = [performance.now() - start];
    }
    start = performance.now();
    await page.goto(`${origin}/vocabulary`);
    await page.locator('tbody tr').first().waitFor();
    result.vocabulary = [performance.now() - start];
    const search = page.getByLabel('Search vocabulary', { exact: true });
    result.searchKey = await typing(search, 'meaning');
    await search.fill('');
    await page.waitForTimeout(300 * cpu);
    start = performance.now();
    await page
      .locator('tbody')
      .getByRole('button', { name: /^Edit / })
      .first()
      .click();
    const editor = page.getByRole('dialog');
    const reading = editor.getByLabel('Reading', { exact: true });
    await reading.waitFor();
    result.editor = [performance.now() - start];
    result.editorKeyClosed = await typing(reading, 'abcdefgh');
    await editor.getByRole('button', { name: 'Preview', exact: true }).click();
    await page.waitForTimeout(500 * cpu);
    if (!phone) result.editorKeyOpen = await typing(reading, 'abcdefgh');
    if (args.includes('--practice-only')) return result;
    if (audit) {
      await page.goto(origin + '/packs?import=pack');
      const input = page.getByLabel('Import file', { exact: true });
      await input.waitFor({ state: 'attached' });
      start = performance.now();
      await input.setInputFiles(
        ['犬,いぬ,dog', '水,みず,water'].map((t, i) => ({
          name: i + '.csv',
          mimeType: 'text/csv',
          buffer: Buffer.from(t),
        })),
      );
      const submit = page.getByRole('button', { name: 'Import 2 files' });
      await submit.waitFor();
      result.preview = [performance.now() - start];
      start = performance.now();
      await submit.click();
      await page.getByText('Imported', { exact: true }).first().waitFor();
      result.batch = [performance.now() - start];
      await page.goto(origin + '/practice?activity=custom');
      await details.locator('summary').click();
      while (await checked.count()) await checked.first().uncheck();
      await setup.getByLabel('Matching pairs', { exact: true }).check();
      await setup.getByLabel('Choose exercises adaptively').uncheck();
      await setup.getByRole('button', { name: 'Start practice' }).click();
      const left = page.locator('.japanese-card:enabled');
      await left.first().waitFor();
      result.pair = [];
      for (let n = 0; n < 3 && (await left.count()) > 1; n++) {
        await left.first().click();
        const right = page.locator('.match-card:not(.japanese-card):enabled').first();
        await right.waitFor();
        start = performance.now();
        await right.evaluate((node) => node.click());
        await page.locator('.japanese-card:enabled:not(.selected)').first().waitFor();
        await page.locator('.japanese-card.selected').waitFor({ state: 'hidden' });
        result.pair.push(performance.now() - start);
      }
      return result;
    }
    const download = async (button) => {
      await button.waitFor();
      await page.waitForTimeout(300 * cpu);
      await page.evaluate(() => (window.bench.long = []));
      const started = performance.now();
      const event = page.waitForEvent('download');
      await button.click();
      await event;
      const elapsed = performance.now() - started;
      await page.waitForTimeout(200);
      return [elapsed, await page.evaluate(() => Math.max(0, ...window.bench.long))];
    };
    await page.goto(`${origin}/vocabulary`);
    await page.locator('tbody tr').first().waitFor();
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    const [xlsx, xlsxLong] = await download(
      page.getByRole('dialog').getByRole('button', { name: /XLSX/ }).first(),
    );
    result.xlsx = [xlsx];
    result.xlsxLong = [xlsxLong];
    await page.goto(`${origin}/settings?section=data`);
    const [backup, backupLong] = await download(
      page.getByRole('button', { name: 'Download backup', exact: true }),
    );
    result.backup = [backup];
    result.backupLong = [backupLong];
  } catch (error) {
    console.error(page.url(), (await page.locator('body').innerText()).slice(-800));
    throw error;
  } finally {
    await context.close();
  }
  return result;
}

const servers = builds.map((build) =>
  spawn('node', ['scripts/serve.mjs'], {
    cwd: build.dir,
    env: { ...process.env, KOTOBA_TEST_PORT: String(build.port) },
    stdio: 'ignore',
  }),
);
// A failure must not leave a server behind: the next run would silently measure its build.
process.on('exit', () => servers.forEach((server) => server.kill()));
for (const server of servers)
  server.on('exit', (code) => {
    if (code) throw new Error('A benchmark server could not start (port in use?).');
  });
await new Promise((resolve) => setTimeout(resolve, 1000));
const browser = await chromium.launch({
  args: ['--mute-audio'],
  executablePath: process.env.KOTOBA_TEST_CHROMIUM,
});
const report = { browser: browser.version(), runs, samples, questions, load: [], results: [] };
try {
  for (const size of fixtures)
    for (const cpu of cpus) {
      const collected = new Map(builds.map(({ label }) => [label, []]));
      for (let run = 0; run < runs; run++)
        for (const build of run % 2 ? [...builds].reverse() : builds) {
          report.load.push(round(loadavg()[0]));
          collected.get(build.label).push(await measure(browser, build, size, cpu));
        }
      for (const [label, rows] of collected) {
        const row = { fixture: size, cpu, label };
        for (const key of Object.keys(rows[0]))
          row[key] = Array.isArray(rows[0][key])
            ? round(median(rows.flatMap((r) => r[key])))
            : rows.at(-1)[key];
        if (audit) row.raw = rows;
        report.results.push(row);
        console.log(JSON.stringify({ ...row, raw: undefined }));
      }
    }
} finally {
  await browser.close();
  for (const server of servers) server.kill();
}
await mkdir('artifacts', { recursive: true });
await writeFile(
  `artifacts/interactions${option('out', '') ? `-${option('out', '')}` : ''}.json`,
  JSON.stringify(report, null, 2),
);
console.log(`load average (1 min) before runs: ${report.load.join(', ')}`);
