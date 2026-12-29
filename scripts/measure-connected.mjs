// Study with a connected account (v0.17.6): answers and Continue at a natural pace while automatic
// synchronization runs against an in-memory synthetic service. Earlier benchmarks had no account,
// so they never saw synchronization compete with a tap. Builds are interleaved.
// Usage: node scripts/measure-connected.mjs <label>=<checkout> [<label>=<checkout> …]
// Options: --fixture=large --cpu=4 --samples=12 --runs=1 --offline (no account) --out=<name>
// Every checkout needs a dist/ built with the synthetic values in TESTING.md.
import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { loadavg } from 'node:os';
import path from 'node:path';
import { instrument, seed, sizes } from './bench-fixture.mjs';
import { syntheticCloud } from './synthetic-cloud.mjs';

const args = process.argv.slice(2);
const option = (name, fallback) =>
  args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? fallback;
const builds = args
  .filter((a) => !a.startsWith('--'))
  .map((a, i) => {
    const [label, dir] = a.split('=');
    return { label, dir: path.resolve(dir || '.'), port: Number(option('port', '4280')) + i };
  });
const size = option('fixture', 'large');
const cpu = Number(option('cpu', '4'));
const samples = Number(option('samples', '12'));
const runs = Number(option('runs', '1'));
const offline = args.includes('--offline');
// Reading times that place taps before, during and after the synchronization an answer schedules.
const pauses = [900, 2700, 3200, 1500, 3800, 2900, 3500, 600, 3000, 4200];
const percentile = (values, p) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length
    ? Math.round(sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)])
    : null;
};
const describe = (values) => ({
  n: values.length,
  p50: percentile(values, 0.5),
  p95: percentile(values, 0.95),
  p99: percentile(values, 0.99),
  max: percentile(values, 1),
  over200: values.filter((v) => v > 200).length,
});

async function measure(browser, build) {
  const context = await browser.newContext({
    hasTouch: true,
    viewport: { width: 390, height: 844 },
  });
  const cloud = offline ? undefined : await syntheticCloud(context);
  await context.addInitScript(instrument);
  const page = await context.newPage();
  page.setDefaultTimeout(90000);
  const origin = `http://127.0.0.1:${build.port}`;
  try {
    await page.goto(origin);
    await page.getByRole('button', { name: 'Add starter collection', exact: true }).waitFor();
    await page.evaluate(seed, { ...sizes[size], guided: true, introduction: false });
    if (cloud) {
      await page.goto(`${origin}/settings?section=account`);
      await page.getByRole('button', { name: 'Upload this device’s library' }).click();
      await page.locator('.confirm-dialog .dialog-actions > .btn').last().click();
      await page.getByText('Up to date').waitFor();
    }
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
    await page.goto(`${origin}/packs/bench-pack-0/learn`);
    const answer = page.locator('[data-practice-answer]');
    await answer.waitFor();
    await page.waitForTimeout(2000);
    await page.evaluate(() => Object.assign(window.bench, { long: [] }));
    const result = { feedback: [], next: [], key: [] };
    for (let i = 0; i < samples; i++) {
      await answer.click();
      await page.evaluate(() => (window.bench.keys = []));
      for (const key of 'wrong') {
        await page.keyboard.press(key);
        await page.waitForTimeout(120);
      }
      result.key.push(...(await page.evaluate(() => window.bench.keys)));
      await page.evaluate(() => (window.bench.keys = undefined));
      await page.waitForTimeout(pauses[(i * 3 + 1) % pauses.length] / 3);
      result.feedback.push(
        await page.evaluate(() =>
          window.benchAct('button[type=submit][data-practice-primary]', 'feedback'),
        ),
      );
      await page.waitForTimeout(pauses[i % pauses.length]);
      const last = await page.evaluate(() =>
        window.benchAct('button[data-practice-primary]:enabled', 'question').catch(() => -1),
      );
      if (last < 0) break;
      result.next.push(last);
      if (i + 2 > 9) break; // The guided group holds ten questions.
    }
    result.long = await page.evaluate(() => window.bench.long.filter((d) => d >= 50));
    result.saves = cloud?.saves ?? 0;
    return result;
  } catch (error) {
    console.error(build.label, page.url(), (await page.locator('body').innerText()).slice(-500));
    throw error;
  } finally {
    await context.close();
  }
}

const servers = builds.map((build) =>
  spawn('node', ['scripts/serve.mjs'], {
    cwd: build.dir,
    env: { ...process.env, KOTOBA_TEST_PORT: String(build.port) },
    stdio: 'ignore',
  }),
);
process.on('exit', () => servers.forEach((server) => server.kill()));
await new Promise((resolve) => setTimeout(resolve, 1000));
const browser = await chromium.launch({
  args: ['--mute-audio'],
  executablePath: process.env.KOTOBA_TEST_CHROMIUM,
});
const report = {
  browser: browser.version(),
  size,
  cpu,
  connected: !offline,
  load: [],
  results: {},
};
try {
  const rows = new Map(builds.map(({ label }) => [label, []]));
  for (let run = 0; run < runs; run++)
    for (const build of run % 2 ? [...builds].reverse() : builds) {
      report.load.push(Math.round(loadavg()[0] * 10) / 10);
      rows.get(build.label).push(await measure(browser, build));
    }
  for (const [label, list] of rows) {
    const pool = (key) => list.flatMap((row) => row[key]);
    report.results[label] = {
      feedback: describe(pool('feedback')),
      next: describe(pool('next')),
      key: describe(pool('key')),
      longTasks: {
        ...describe(pool('long')),
        total: Math.round(pool('long').reduce((a, b) => a + b, 0)),
      },
      saves: list.map((row) => row.saves),
      raw: list,
    };
    console.log(label, JSON.stringify({ ...report.results[label], raw: undefined }));
  }
} finally {
  await browser.close();
  for (const server of servers) server.kill();
}
await mkdir('artifacts', { recursive: true });
await writeFile(`artifacts/connected-${option('out', size)}.json`, JSON.stringify(report, null, 2));
