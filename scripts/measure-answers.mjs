// Answer benchmark by session length (issue #27, phase 3): latency of feedback, Continue and Undo,
// bytes written per answer and the page's longest task, for several production builds in turn.
// Usage: node scripts/measure-answers.mjs <label>=<checkout> [...] [--count=10,50,100,200,500]
//   [--samples=10] [--fixture=large] [--cpu=4] [--out=answers]
// A label such as paper@paper measures that checkout with the design after the @.
import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { awaitSavedHistory, instrument, seed, sizes } from './bench-fixture.mjs';

const args = process.argv.slice(2);
const option = (name, fallback) =>
  args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? fallback;
const basePort = Number(option('port', '4310'));
const builds = args
  .filter((a) => !a.startsWith('--'))
  .map((a, i) => {
    const [label, dir] = a.split('=');
    return { label, dir: path.resolve(dir), port: basePort + i };
  });
const counts = option('count', '10,50,100,200,500').split(',').map(Number);
const samples = Number(option('samples', '10'));
const fixture = option('fixture', 'large');
const cpu = Number(option('cpu', '4'));
// A phone, or with --wide a desktop (where Playback also shows its log).
const wide = args.includes('--wide');

/** Counts everything written to IndexedDB by this page while `counting`. */
function countWrites() {
  window.written = { bytes: 0, stores: {} };
  for (const op of ['add', 'put']) {
    const write = IDBObjectStore.prototype[op];
    IDBObjectStore.prototype[op] = function (...values) {
      if (window.written.counting) {
        const size = JSON.stringify(values[0]).length;
        window.written.bytes += size;
        window.written.stores[this.name] = (window.written.stores[this.name] ?? 0) + size;
      }
      return write.apply(this, values);
    };
  }
}
const at = (values, share) => {
  const sorted = [...values].sort((a, b) => a - b);
  return Math.round(sorted[Math.max(0, Math.ceil(sorted.length * share) - 1)]);
};
async function open(browser, build) {
  const design = build.label.split('@')[1];
  const context = await browser.newContext({
    hasTouch: !wide,
    viewport: wide ? { width: 1440, height: 900 } : { width: 390, height: 844 },
  });
  if (design)
    await context.addInitScript(
      (value) => localStorage.setItem('kotoba.appearance', value),
      JSON.stringify({ design, changes: {} }),
    );
  await context.addInitScript(instrument);
  await context.addInitScript(countWrites);
  const page = await context.newPage();
  page.setDefaultTimeout(120_000);
  const origin = `http://127.0.0.1:${build.port}`;
  await page.goto(origin);
  await page.getByRole('button', { name: 'Add starter collection', exact: true }).waitFor();
  await page.evaluate(seed, sizes[fixture]);
  await page.goto(origin);
  await page.locator('.dashboard .btn-primary').first().waitFor();
  await awaitSavedHistory(page);
  return { context, page, origin };
}
async function measure({ page, context, origin }, count) {
  const cdp = await context.newCDPSession(page);
  await page.goto(`${origin}/practice?activity=custom`);
  const setup = page.getByRole('dialog', { name: 'Custom practice' });
  const details = setup.locator('.setup-exercises-details');
  await details.waitFor();
  if (!(await details.evaluate((node) => node.open))) await details.locator('summary').click();
  const checked = setup.locator('.setup-exercises input:checked');
  await setup.locator('.setup-exercises input').first().waitFor();
  while (await checked.count()) await checked.first().uncheck();
  await setup.getByLabel('Type the meaning', { exact: true }).check();
  await setup.getByLabel('Choose exercises adaptively').uncheck();
  await setup.getByLabel('Question count').fill(String(count));
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
  await setup.getByRole('button', { name: 'Start practice' }).click();
  const answer = page.locator('[data-practice-answer]');
  await answer.waitFor();
  // About as soon as a learner can read the first word and type.
  await page.waitForTimeout(1000);
  const result = { first: 0, feedback: [], next: [], undo: [], long: 0 };
  const act = (find, ready) => page.evaluate(([f, r]) => window.benchAct(f, r), [find, ready]);
  const submit = async () => {
    await answer.fill('synthetic response');
    await page.waitForTimeout(150);
    return act('button[type=submit][data-practice-primary]', 'feedback');
  };
  const proceed = () => act('button[data-practice-primary]:enabled', 'question');
  const longest = () => {
    const value = Math.round(Math.max(0, ...window.bench.long));
    window.bench.long = [];
    return value;
  };
  await page.evaluate(longest);
  // Up to two questions are kept for the write count, so a short session does not end.
  const timed = Math.min(samples, Math.max(3, count - 4));
  for (let i = 0; i < timed; i++) {
    const feedback = await submit();
    if (i) result.feedback.push(feedback);
    else result.first = Math.round(feedback);
    await page.waitForTimeout(350);
    result.next.push(await proceed());
    await page.waitForTimeout(250);
  }
  result.long = await page.evaluate(longest);
  for (let i = 0; i < 3; i++) {
    await submit();
    await page.waitForTimeout(600);
    result.undo.push(
      await page.evaluate(
        () =>
          new Promise((resolve, reject) => {
            const button = [...document.querySelectorAll('button')].find(
              (item) => /^Undo/.test(item.textContent ?? '') && !item.disabled,
            );
            if (!button) return reject(new Error('no Undo'));
            const start = performance.now();
            const observer = new MutationObserver(() => {
              if (document.querySelector('.feedback')) return;
              observer.disconnect();
              requestAnimationFrame(() => setTimeout(() => resolve(performance.now() - start), 0));
            });
            observer.observe(document.body, { childList: true, subtree: true });
            button.click();
          }),
      ),
    );
    await page.waitForTimeout(600);
  }
  result.longUndo = await page.evaluate(longest);
  // Writes are counted separately: measuring their size takes time itself.
  await page.evaluate(() =>
    Object.assign(window.written, { counting: true, bytes: 0, stores: {} }),
  );
  await submit();
  await page.waitForTimeout(500);
  await proceed();
  await page.waitForTimeout(500);
  const written = await page.evaluate(() => {
    window.written.counting = false;
    return window.written;
  });
  await cdp.send('HeapProfiler.collectGarbage');
  const heap = (await cdp.send('Runtime.getHeapUsage')).usedSize / 2 ** 20;
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  await page.getByRole('button', { name: 'Finish session', exact: true }).click();
  await page.locator('.confirm-dialog .dialog-actions > .btn').last().click();
  await page.locator('.session-results').waitFor();
  return { ...result, kib: written.bytes / 1024, stores: written.stores, heap };
}

const servers = builds.map((build) =>
  spawn('node', ['scripts/serve.mjs'], {
    cwd: build.dir,
    env: { ...process.env, KOTOBA_TEST_PORT: String(build.port) },
    stdio: 'ignore',
  }),
);
const browser = await chromium.launch({ executablePath: process.env.KOTOBA_TEST_CHROMIUM });
try {
  await new Promise((r) => setTimeout(r, 800));
  const pages = [];
  for (const build of builds) pages.push(await open(browser, build));
  const rows = [];
  for (const [round, count] of counts.entries()) {
    // The order alternates, so a busy moment of the machine never always meets the same build.
    const order = builds.map((_, i) => i);
    if (round % 2) order.reverse();
    for (const i of order) {
      const r = await measure(pages[i], count);
      const row = {
        build: builds[i].label,
        count,
        first: r.first,
        feedback: `${at(r.feedback, 0.5)} / ${at(r.feedback, 0.95)}`,
        next: `${at(r.next, 0.5)} / ${at(r.next, 0.95)}`,
        undo: at(r.undo, 0.5),
        long: r.long,
        longUndo: r.longUndo,
        writtenKiB: Math.round(r.kib * 10) / 10,
        heapMiB: Math.round(r.heap),
      };
      rows.push({ ...row, stores: r.stores, raw: r });
      console.log(JSON.stringify(row));
    }
  }
  await mkdir('artifacts', { recursive: true });
  await writeFile(`artifacts/${option('out', 'answers')}.json`, JSON.stringify(rows, null, 2));
} finally {
  await browser.close();
  servers.forEach((server) => server.kill());
}
