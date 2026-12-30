// Verifies an update with one real library, in isolation (issue #27, D57). The backup is restored
// into a fresh browser profile with the released build, upgraded by this checkout, packed, backed
// up, restored again and practiced. Everything runs on this computer, no request leaves it, the
// profile is deleted, and only counts, times and same/different are printed: never vocabulary.
// Usage: node scripts/verify-library.mjs <released checkout with dist> <backup.json> [--cpu=1]
//   [--times] only measures both versions, one after the other. Run it alone.
//   [--unfinished=<file>] also saves the released copy with a session left unfinished; run the
//   script again with that file to check that such a session survives.
import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import { copyFileSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import path from 'node:path';

const [released, file] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
if (!released || !file) throw new Error('Give the released checkout and a backup file.');
const cpu = Number(process.argv.find((a) => a.startsWith('--cpu='))?.split('=')[1] ?? 1);
const unfinished = process.argv.find((a) => a.startsWith('--unfinished='))?.slice(13);
const origin = 'http://127.0.0.1:4295';
const servers = [released, '.'].map((cwd, i) =>
  spawn('node', ['scripts/serve.mjs'], {
    cwd,
    env: { ...process.env, KOTOBA_TEST_PORT: String(4294 + i) },
    stdio: 'ignore',
  }),
);
let failed = false;
const report = (name, ok, detail = '') => {
  failed ||= !ok;
  console.log(`${ok ? 'SAME     ' : 'DIFFERENT'} ${name}${detail && ` · ${detail}`}`);
};
const read = (name) => {
  const bytes = readFileSync(name);
  return JSON.parse((bytes[0] === 0x1f ? gunzipSync(bytes) : bytes).toString('utf8'));
};
const sorted = (value) =>
  Array.isArray(value)
    ? value.map(sorted)
    : value && typeof value === 'object'
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .filter((key) => value[key] !== undefined)
            .map((key) => [key, sorted(value[key])]),
        )
      : value;
/** Every table as sorted canonical rows. A restore gives the study ledger a new generation. */
function tables(library) {
  const result = {};
  for (const [name, rows] of Object.entries(library)) {
    if (!Array.isArray(rows)) continue;
    result[name] = rows
      .filter((row) => name !== 'metadata' || row.key !== 'study-time-generation')
      .map((row) => JSON.stringify(sorted(row)))
      .sort();
  }
  return result;
}
function summary(library) {
  const active = library.sessions.filter((s) => s.status === 'active');
  return {
    words: library.words.length,
    packs: library.packs.length,
    folders: library.folders?.length ?? 0,
    sentences: library.examples.length,
    sessions: library.sessions.length,
    answers: library.attempts.length,
    'final exams': library.sessions.filter((s) => s.officialExam).length,
    'difficult marks': library.words.filter(
      (w) => w.manuallyDifficult !== undefined || w.difficultyRecovery,
    ).length,
    'study time records': library.studyTime?.length ?? 0,
    'unfinished sessions': active.length,
    'answered in them': active.reduce((sum, s) => sum + (s.index ?? 0), 0),
    'Undo records': library.undoCheckpoints?.length ?? 0,
  };
}
function compare(title, before, after, ignored = []) {
  const [a, b] = [tables(before), tables(after)];
  for (const name of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const [x, y] = [a[name] ?? [], b[name] ?? []];
    const other = new Set(y);
    const missing = x.filter((row) => !other.has(row)).length;
    report(
      `${title}: ${name}`,
      ignored.includes(name) || (!missing && x.length === y.length),
      `${x.length} → ${y.length}${missing ? `, ${missing} rows changed` : ''}`,
    );
  }
}
const profile = await mkdtemp(path.join(tmpdir(), 'kotoba-verify-'));
const outside = [];
/** A device of its own: `legacy` decides which build answers on the one origin. */
async function device(name) {
  const context = await chromium.launchPersistentContext(path.join(profile, name), {
    executablePath: process.env.KOTOBA_TEST_CHROMIUM,
    acceptDownloads: true,
    serviceWorkers: 'block',
    viewport: { width: 1280, height: 900 },
  });
  const page = context.pages()[0] ?? (await context.newPage());
  page.setDefaultTimeout(300_000);
  const it = { context, page, legacy: true, times: {}, restarts: 0 };
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.name));
  it.errors = errors;
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) {
      outside.push(url.host);
      return route.abort();
    }
    if (!it.legacy) return route.continue();
    url.port = '4294';
    return route.fulfill({ response: await route.fetch({ url: url.href }) });
  });
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
  return it;
}
async function timed(it, name, work) {
  const start = performance.now();
  const value = await work();
  it.times[name] = Math.round(performance.now() - start);
  return value;
}
async function restore({ page }, name) {
  await page.goto(`${origin}/settings?section=data`);
  await page.getByLabel('Restore backup file').setInputFiles(name);
  const confirm = page.getByRole('button', { name: 'Replace data & restore', exact: true });
  const refused = page.locator('.toast, .error, [role="alert"]').filter({ hasText: /./ }).first();
  await Promise.race([
    confirm.waitFor(),
    refused.waitFor().then(async () => {
      if (!(await confirm.isVisible())) throw new Error('This build refused the backup.');
    }),
  ]);
  await confirm.click();
  await page
    .getByText(/^Backup restored/)
    .first()
    .waitFor();
}
async function download({ page }, name) {
  await page.goto(`${origin}/settings?section=data`);
  const button = page.getByRole('button', { name: 'Download backup', exact: true }).first();
  await button.waitFor();
  const waiting = page.waitForEvent('download');
  await button.click();
  const target = path.join(profile, name);
  await (await waiting).saveAs(target);
  return target;
}
/** What the learner sees of progress, as lines. Clock times and the running study time move. */
async function shown({ page }, packs) {
  const lines = {};
  const take = async (name, address, ready) => {
    await page.goto(origin + address);
    await page.locator(ready).first().waitFor();
    await page.waitForTimeout(1500);
    lines[name] = (await page.locator('.page-workspace').innerText())
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line && !/\d+:\d\d|\d+ ?s\b/.test(line));
  };
  await take('Statistics', '/statistics', '.statistics-summary, .today-statistics');
  for (const [i, id] of packs.entries())
    for (const tab of ['progress', 'difficult', 'exams'])
      await take(
        `pack ${i + 1} ${tab}`,
        `/packs/${encodeURIComponent(id)}/overview?tab=${tab}`,
        '.overview-page h1, .main h1',
      );
  return lines;
}
async function pages(it, times = 'pages') {
  const { page } = it;
  await timed(it, `${times}: open Home`, async () => {
    await page.goto(origin);
    await page.locator('.dashboard .btn-primary').first().waitFor();
  });
  const menu = page.getByRole('navigation', { name: 'Main navigation' });
  for (const [name, ready] of [
    ['Packs', '.pack-card'],
    ['Vocabulary', '.vocabulary-table td'],
    ['Statistics', '.today-statistics'],
  ])
    await timed(it, `${times}: ${name}`, async () => {
      await menu.getByRole('link', { name, exact: true }).click();
      await page.locator(ready).first().waitFor();
    });
}
/** Ten answers, then Undo, in the unfinished session when there is one and otherwise in a new
 *  session. Only on a copy that is thrown away. */
async function practice(it, resume) {
  const { page } = it;
  const answer = page.locator('[data-practice-answer]');
  if (resume) {
    await page.goto(origin);
    const link = page.locator('.dashboard [data-session-id]');
    await link.waitFor();
    await timed(it, 'resume the unfinished session', async () => {
      await link.click();
      await answer.waitFor();
    });
    it.resumedAt = await page.locator('.exercise-count').innerText();
    it.prompt = await page.locator('.question-prompt').innerText();
  } else {
    await page.goto(`${origin}/practice?activity=custom`);
    const setup = page.getByRole('dialog', { name: 'Custom practice' });
    const details = setup.locator('.setup-exercises-details');
    await details.waitFor();
    if (!(await details.evaluate((node) => node.open))) await details.locator('summary').click();
    const checked = setup.locator('.setup-exercises input:checked');
    while (await checked.count()) await checked.first().uncheck();
    await setup.getByLabel('Type the meaning', { exact: true }).check();
    await setup.getByLabel('Question count').fill('24');
    await timed(it, 'start practice', async () => {
      await setup.getByRole('button', { name: 'Start practice' }).click();
      await answer.waitFor();
    });
  }
  await page.waitForTimeout(1500);
  const feedback = [];
  const next = [];
  for (let i = 0; i < 10; i++) {
    await answer.fill('zzz');
    let start = performance.now();
    await page.locator('button[type=submit][data-practice-primary]').click();
    await page.locator('.feedback').waitFor();
    feedback.push(performance.now() - start);
    await page.waitForTimeout(300);
    start = performance.now();
    await page.locator('button[data-practice-primary]:enabled').click();
    await page.locator('.feedback').waitFor({ state: 'detached' });
    next.push(performance.now() - start);
    await page.waitForTimeout(300);
  }
  const median = (list) => Math.round([...list].sort((a, b) => a - b)[list.length >> 1]);
  Object.assign(it.times, {
    'first answer': Math.round(feedback[0]),
    'answer to feedback, median': median(feedback),
    'answer to feedback, slowest': Math.round(Math.max(...feedback)),
    'Continue, median': median(next),
  });
  await answer.fill('zzz');
  await page.locator('button[type=submit][data-practice-primary]').click();
  await page.locator('.feedback').waitFor();
  await page.waitForTimeout(500);
  await timed(it, 'Undo', async () => {
    await page.getByRole('button', { name: /^Undo/ }).first().click();
    await page.locator('.feedback').waitFor({ state: 'detached' });
  });
  return true;
}
try {
  await new Promise((resolve) => setTimeout(resolve, 1200));
  const original = read(file);
  console.log('The library:', JSON.stringify(summary(original)));
  const resume = summary(original)['unfinished sessions'] > 0;
  const packs = original.packs.map(({ id }) => id).slice(0, 40);
  // One device is upgraded; the other shows how fast the released version is with this library.
  const [upgraded, before] = [await device('upgraded'), await device('released')];
  const released_ = async () => {
    await restore(before, file);
    await pages(before, 'first');
    await before.page.waitForTimeout(8000);
    await pages(before);
    before.practiced = await practice(before, resume);
    if (unfinished) copyFileSync(await download(before, 'unfinished.json'), unfinished);
  };
  const upgrade = async () => {
    await timed(upgraded, 'v0.17.7 restore', () => restore(upgraded, file));
    const old = read(await download(upgraded, 'released.json'));
    compare('restored in the released version', original, old, ['settings', 'metadata']);
    const seen = await shown(upgraded, packs);
    upgraded.legacy = false;
    await pages(upgraded, 'first');
    const now = read(await download(upgraded, 'upgraded.json.gz'));
    report(
      'unfinished sessions and counts',
      JSON.stringify(summary(old)) === JSON.stringify(summary(now)),
    );
    compare('after the update', old, now);
    const later = await shown(upgraded, packs);
    for (const [name, lines] of Object.entries(seen)) {
      const other = new Set(later[name]);
      const lost = lines.filter((line) => !other.has(line)).length;
      report(`shown: ${name}`, !lost, lost ? `${lost} of ${lines.length} lines` : '');
    }
    // Finished sessions are packed 30 seconds after a start.
    await upgraded.page.waitForTimeout(45_000);
    await pages(upgraded);
    const target = await timed(upgraded, 'write backup', () =>
      download(upgraded, 'packed.json.gz'),
    );
    const packed = read(target);
    compare('after packing', old, packed);
    console.log(
      `Backup: ${(readFileSync(path.join(profile, 'released.json')).length / 2 ** 20).toFixed(1)} → ${(readFileSync(target).length / 2 ** 20).toFixed(1)} MiB`,
    );
    await timed(upgraded, 'restore new backup', () => restore(upgraded, target));
    compare(
      'restored from the new backup',
      packed,
      read(await download(upgraded, 'again.json.gz')),
    );
    await timed(upgraded, 'restore the v0.17.7 backup', () =>
      restore(upgraded, path.join(profile, 'released.json')),
    );
    compare('restored from the v0.17.7 backup', old, read(await download(upgraded, 'old.json.gz')));
    await upgraded.page.waitForTimeout(3000);
    upgraded.practiced = await practice(upgraded, resume);
  };
  const measured = async () => {
    upgraded.legacy = false;
    await restore(upgraded, file);
    await pages(upgraded, 'first');
    // Finished sessions are packed 30 seconds after a start.
    await upgraded.page.waitForTimeout(40_000);
    await pages(upgraded);
    upgraded.practiced = await practice(upgraded, resume);
  };
  if (process.argv.includes('--times')) {
    await released_();
    await measured();
  } else await Promise.all([released_(), upgrade()]);
  console.log('\nTimes in ms, released → this version');
  for (const name of new Set([...Object.keys(before.times), ...Object.keys(upgraded.times)]))
    console.log(`${name}: ${before.times[name] ?? '–'} → ${upgraded.times[name] ?? '–'}`);
  report(
    'page errors',
    !before.errors.length && !upgraded.errors.length,
    [...before.errors, ...upgraded.errors].join(', '),
  );
  report('practice on the copy', !!before.practiced && !!upgraded.practiced);
  if (resume) {
    report('resumed at the same question', before.prompt === upgraded.prompt);
    report(
      'resumed at the same count',
      before.resumedAt === upgraded.resumedAt,
      upgraded.resumedAt,
    );
  }
  console.log(`Requests that wanted to leave this computer: ${outside.length}`);
  await Promise.all([before.context.close(), upgraded.context.close()]);
  console.log(failed ? '\nSomething differs. See the lines above.' : '\nEverything is the same.');
} finally {
  await rm(profile, { recursive: true, force: true });
  servers.forEach((server) => server.kill());
}
process.exit(failed ? 1 : 0);
