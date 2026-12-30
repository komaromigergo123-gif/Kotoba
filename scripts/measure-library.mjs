// Page benchmark by library size (issue #27, phase 4): start-up and every main page, search, the
// word editor, starting practice, the first answer, results and statistics, for several builds.
// Usage: node scripts/measure-library.mjs <label>=<checkout> [...] [--fixture=small,medium,...]
//   [--rounds=2] [--cpu=4] [--out=library] [--profile=<step>] writes the hottest functions.
import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { awaitSavedHistory, instrument, seed, sizes } from './bench-fixture.mjs';

const args = process.argv.slice(2);
const option = (name, fallback) =>
  args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? fallback;
const basePort = Number(option('port', '4330'));
const builds = args
  .filter((a) => !a.startsWith('--'))
  .map((a, i) => {
    const [label, dir] = a.split('=');
    return { label, dir: path.resolve(dir), port: basePort + i };
  });
const fixtures = option('fixture', 'small,medium,history,stress').split(',');
const rounds = Number(option('rounds', '2'));
const cpu = Number(option('cpu', '4'));
const profiled = option('profile', '');

async function open(browser, build, fixture) {
  const context = await browser.newContext({
    hasTouch: true,
    viewport: { width: 390, height: 844 },
  });
  await context.addInitScript(instrument);
  const page = await context.newPage();
  page.setDefaultTimeout(180_000);
  const origin = `http://127.0.0.1:${build.port}`;
  await page.goto(origin);
  await page.getByRole('button', { name: 'Add starter collection', exact: true }).waitFor();
  await page.evaluate(seed, sizes[fixture]);
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
  const start = performance.now();
  await page.goto(origin);
  await page.locator('.learning-hero').waitFor();
  const firstOpen = performance.now() - start;
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  await awaitSavedHistory(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
  return { context, page, origin, cdp, firstOpen };
}
/** The functions with the most own time in a CPU profile. */
function hottest({ nodes, samples, timeDeltas }) {
  const own = new Map();
  const byId = new Map(nodes.map((node) => [node.id, node]));
  samples.forEach((id, i) => {
    const { functionName, url, lineNumber, columnNumber } = byId.get(id).callFrame;
    const key = `${functionName || '(anonymous)'} ${url.split('/').at(-1)}:${lineNumber}:${columnNumber}`;
    own.set(key, (own.get(key) ?? 0) + timeDeltas[i] / 1000);
  });
  return [...own].sort((a, b) => b[1] - a[1]).slice(0, 25);
}
async function round({ page, origin, cdp }, words) {
  const result = {};
  const long = {};
  const step = async (name, work) => {
    await page.waitForTimeout(700);
    await page.evaluate(() => void (window.bench.long = [])).catch(() => undefined);
    if (profiled === name) {
      await cdp.send('Profiler.enable');
      await cdp.send('Profiler.start');
    }
    const start = performance.now();
    await work();
    result[name] = Math.round(performance.now() - start);
    if (profiled === name) {
      const { profile } = await cdp.send('Profiler.stop');
      for (const [key, ms] of hottest(profile)) console.log(ms.toFixed(1).padStart(8), key);
    }
    long[name] = Math.round(await page.evaluate(() => Math.max(0, ...window.bench.long)));
  };
  const go = (label) => page.getByRole('link', { name: label, exact: true }).first();
  await step('reopen', async () => {
    await page.goto(origin);
    await page.locator('.learning-hero').waitFor();
  });
  await step('packs', async () => {
    await go('Packs').click();
    await page.locator('.pack-card').first().waitFor();
  });
  await step('home', async () => {
    await go('Home').click();
    await page.locator('.learning-hero').waitFor();
  });
  await step('vocabulary', async () => {
    await go('Vocabulary').click();
    await page
      .getByRole('button', { name: /^Edit / })
      .first()
      .waitFor();
  });
  await step('search', async () => {
    const field = page
      .getByRole('searchbox')
      .or(page.getByPlaceholder(/Search/))
      .first();
    await field.fill(`meaning ${words - 3}`);
    await page
      .getByText(`meaning ${words - 3}`, { exact: false })
      .first()
      .waitFor();
    await page.waitForFunction(
      () => [...document.querySelectorAll('button[aria-label^="Edit "]')].length < 25,
    );
  });
  await step('editor', async () => {
    await page
      .getByRole('button', { name: /^Edit / })
      .first()
      .click();
    await page.getByRole('dialog', { name: 'Edit word' }).waitFor();
  });
  await page.keyboard.press('Escape');
  await step('overview', async () => {
    await page.goto(`${origin}/packs/bench-pack-0/overview`);
    await page.locator('.preparation-list').first().waitFor();
  });
  await step('statistics', async () => {
    await page.goto(`${origin}/statistics`);
    await page
      .locator('.recharts-surface, .statistics-summary, [data-statistics]')
      .first()
      .waitFor();
  });
  await page.goto(`${origin}/practice?activity=custom`);
  const setup = page.getByRole('dialog', { name: 'Custom practice' });
  const details = setup.locator('.setup-exercises-details');
  await details.waitFor();
  if (!(await details.evaluate((node) => node.open))) await details.locator('summary').click();
  await setup.locator('.setup-exercises input').first().waitFor();
  const checked = setup.locator('.setup-exercises input:checked');
  while (await checked.count()) await checked.first().uncheck();
  await setup.getByLabel('Type the meaning', { exact: true }).check();
  await setup.getByLabel('Choose exercises adaptively').uncheck();
  await setup.getByLabel('Question count').fill('10');
  const answer = page.locator('[data-practice-answer]');
  await step('start', async () => {
    await setup.getByRole('button', { name: 'Start practice' }).click();
    await answer.waitFor();
  });
  const act = (find, ready) => page.evaluate(([f, r]) => window.benchAct(f, r), [find, ready]);
  for (const name of ['firstAnswer', 'answer']) {
    await answer.fill('synthetic response');
    await step(name, () => act('button[type=submit][data-practice-primary]', 'feedback'));
    await step(`${name}Continue`, () => act('button[data-practice-primary]:enabled', 'question'));
  }
  await page.getByRole('button', { name: 'Finish session', exact: true }).click();
  const confirm = page.locator('.confirm-dialog .dialog-actions > .btn').last();
  await confirm.waitFor();
  await step('results', async () => {
    await confirm.click();
    await page.locator('.session-results').waitFor();
  });
  return { result, long };
}

const servers = builds.map((build) =>
  spawn('node', ['scripts/serve.mjs'], {
    cwd: build.dir,
    env: { ...process.env, KOTOBA_TEST_PORT: String(build.port) },
    stdio: 'ignore',
  }),
);
const browser = await chromium.launch({ executablePath: process.env.KOTOBA_TEST_CHROMIUM });
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
try {
  await new Promise((r) => setTimeout(r, 800));
  const rows = [];
  for (const fixture of fixtures) {
    const pages = [];
    for (const build of builds) pages.push(await open(browser, build, fixture));
    const runs = builds.map(() => []);
    for (let n = 0; n < rounds; n++)
      for (const i of n % 2 ? [...builds.keys()].reverse() : builds.keys())
        runs[i].push(await round(pages[i], sizes[fixture].words));
    for (const [i, build] of builds.entries()) {
      const steps = Object.keys(runs[i][0].result);
      const row = {
        fixture,
        build: build.label,
        firstOpen: Math.round(pages[i].firstOpen),
        ms: Object.fromEntries(steps.map((s) => [s, median(runs[i].map((r) => r.result[s]))])),
        longest: Object.fromEntries(steps.map((s) => [s, median(runs[i].map((r) => r.long[s]))])),
      };
      await pages[i].cdp.send('HeapProfiler.collectGarbage');
      row.heapMiB = Math.round(
        (await pages[i].cdp.send('Runtime.getHeapUsage')).usedSize / 2 ** 20,
      );
      rows.push(row);
      console.log(JSON.stringify(row));
      await pages[i].context.close();
    }
  }
  await mkdir('artifacts', { recursive: true });
  await writeFile(`artifacts/${option('out', 'library')}.json`, JSON.stringify(rows, null, 2));
} finally {
  await browser.close();
  servers.forEach((server) => server.kill());
}
