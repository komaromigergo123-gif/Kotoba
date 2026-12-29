import { test, expect, customPractice, confirmDialog } from './fixtures';
import { writeFile } from 'node:fs/promises';
import { seedLargeCollection } from './largeFixture';
test('5,000-word / 50,000-attempt fixture remains paginated and searchable', async ({
  page,
}, testInfo) => {
  await seedLargeCollection(page);
  const start = Date.now();
  // Raw IndexedDB fixture writes deliberately bypass Dexie's live-query notifications.
  await page.goto('/vocabulary');
  await expect(page.locator('tbody tr')).toHaveCount(50);
  await expect(page.getByText('5000 words', { exact: false })).toBeVisible();
  const tableReadyMs = Date.now() - start;
  const searchStart = Date.now();
  await page.getByLabel('Search vocabulary', { exact: true }).fill('検証語4999');
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Edit 検証語4999', exact: true })).toBeVisible();
  const searchMs = Date.now() - searchStart;
  await page.getByRole('link', { name: 'Statistics', exact: true }).click();
  await expect(page.getByText(/^50000 checked answers/)).toBeVisible();
  await expect(page.locator('main').getByText('75%', { exact: true }).first()).toBeVisible();
  const accuracy = page.locator('.summary-metric').filter({ hasText: 'Accuracy' });
  await page.getByLabel('Date range').selectOption('7');
  await expect(accuracy).toContainText('No checked answers');
  await page.getByLabel('Date range').selectOption('all');
  await expect(accuracy).toContainText('50000 checked answers');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await writeFile(
    testInfo.outputPath('large-collection-timing.json'),
    JSON.stringify(
      {
        fixture: 'Synthetic words and attempts, isolated Chrome context',
        words: 5000,
        attempts: 50000,
        tableReadyMs,
        searchMs,
      },
      null,
      2,
    ),
  );
});

interface BenchmarkReads {
  attempts: number;
  largeAttemptReads: number;
  sessions: number;
  studyTime: number;
  studyTimeQueries: number;
  longTasksMs: number[];
}

declare global {
  interface Window {
    kotobaBenchmarkReads: BenchmarkReads;
  }
}

for (const cpu of [1, 4]) {
  test(`A12 production analytics benchmark (${cpu}x CPU)`, async ({ page }, info) => {
    test.skip(!process.env.KOTOBA_BROWSER_BENCHMARK, 'Opt-in synthetic performance measurement');
    test.setTimeout(180_000);
    page.setDefaultTimeout(15_000);
    await page.addInitScript(() => {
      const reads = (window.kotobaBenchmarkReads = {
        attempts: 0,
        largeAttemptReads: 0,
        sessions: 0,
        studyTime: 0,
        studyTimeQueries: 0,
        longTasksMs: [] as number[],
      });
      new PerformanceObserver((entries) => {
        reads.longTasksMs.push(...entries.getEntries().map(({ duration }) => duration));
      }).observe({ type: 'longtask', buffered: true });
      for (const prototype of [IDBObjectStore.prototype, IDBIndex.prototype]) {
        for (const method of ['get', 'getAll'] as const) {
          const original = prototype[method];
          prototype[method] = function (this: IDBObjectStore | IDBIndex, ...args: unknown[]) {
            const request = Reflect.apply(original, this, args) as IDBRequest;
            const table = this instanceof IDBIndex ? this.objectStore.name : this.name;
            if (table === 'attempts' || table === 'sessions' || table === 'studyTime') {
              if (table === 'studyTime') reads.studyTimeQueries++;
              request.addEventListener('success', () => {
                reads[table] += method === 'getAll' ? request.result.length : +!!request.result;
                if (table === 'attempts' && method === 'getAll' && request.result.length >= 50_000)
                  reads.largeAttemptReads++;
              });
            }
            return request;
          } as typeof original;
        }
      }
    });
    await seedLargeCollection(page);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
    const snapshot = () =>
      page.evaluate(() => ({
        reads: window.kotobaBenchmarkReads,
        stages: performance
          .getEntriesByType('measure')
          .map(({ name, duration }) => [name, duration]),
        assets: performance.getEntriesByType('resource').map((entry) => {
          const resource = entry as PerformanceResourceTiming;
          return { path: new URL(resource.name).pathname, bytes: resource.decodedBodySize };
        }),
      }));
    const clear = () =>
      page.evaluate(() => {
        Object.assign(window.kotobaBenchmarkReads, {
          attempts: 0,
          largeAttemptReads: 0,
          sessions: 0,
          studyTime: 0,
          studyTimeQueries: 0,
          longTasksMs: [],
        });
      });
    const samples = [];
    await page.goto('/');
    await page.getByRole('heading', { name: 'Home', exact: true }).waitFor();
    samples.push({ stage: 'cold document', ...(await snapshot()) });
    await page.reload();
    await page.getByRole('heading', { name: 'Home', exact: true }).waitFor();
    samples.push({ stage: 'warm document', ...(await snapshot()) });
    const setup = await customPractice(page, ['Type the meaning'], { count: 6 });
    await setup.getByRole('button', { name: 'Start practice' }).click();
    await page.getByLabel('Your answer').waitFor();
    const sessionUrl = page.url();
    const feedback = page.locator('.feedback');
    for (let i = 0; i < 3; i++) {
      await page.getByLabel('Your answer').fill('synthetic response');
      await clear();
      const start = performance.now();
      await page.getByRole('button', { name: 'Check answer', exact: true }).click();
      await feedback.waitFor();
      const elapsedMs = performance.now() - start;
      // Allow the committed mutation to propagate independently of the feedback paint.
      await page.waitForTimeout(1000);
      samples.push({ stage: 'submit', elapsedMs, ...(await snapshot()) });
      await clear();
      const undoStart = performance.now();
      await page.getByRole('button', { name: 'Undo', exact: true }).click();
      await expect(feedback).toHaveCount(0);
      const undoMs = performance.now() - undoStart;
      await page.waitForTimeout(1000);
      samples.push({ stage: 'undo', elapsedMs: undoMs, ...(await snapshot()) });
    }
    await page.getByRole('button', { name: 'Save & exit' }).click();
    // Save & exit returns to Practice with a link back to the exact interrupted session.
    const resume = page.getByRole('link', { name: 'Resume practice', exact: true });
    await expect(resume).toHaveAttribute(
      'href',
      new URL(sessionUrl).pathname + new URL(sessionUrl).search,
    );
    await clear();
    const statsStart = performance.now();
    await page.getByRole('link', { name: 'Statistics' }).click();
    await expect(page.getByText(/^50000 checked answers/)).toBeVisible();
    samples.push({
      stage: 'statistics',
      elapsedMs: performance.now() - statsStart,
      ...(await snapshot()),
    });
    const peer = await page.context().newPage();
    const peerCdp = await page.context().newCDPSession(peer);
    await peerCdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
    await peer.goto(sessionUrl);
    await peer.getByLabel('Your answer').fill('synthetic response');
    await clear();
    const crossTabStart = performance.now();
    await peer.getByRole('button', { name: 'Check answer', exact: true }).click();
    await expect(page.getByText(/^50001 checked answers/)).toBeVisible();
    samples.push({
      stage: 'cross-tab answer',
      elapsedMs: performance.now() - crossTabStart,
      ...(await snapshot()),
    });
    await peer.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(page.getByText(/^50000 checked answers/)).toBeVisible();
    await peer.goto('/settings?section=data');
    await peer.getByRole('button', { name: 'Reset Kotoba' }).click();
    await peer.getByLabel('Reset confirmation').fill('RESET');
    await clear();
    const replaceStart = performance.now();
    await confirmDialog(peer, 'Reset Kotoba');
    await expect(page.getByText(/^50000 checked answers/)).toHaveCount(0);
    samples.push({
      stage: 'cross-tab reset',
      elapsedMs: performance.now() - replaceStart,
      ...(await snapshot()),
    });
    await peer.close();
    const heap = await cdp.send('Runtime.getHeapUsage');
    await writeFile(
      info.outputPath('analytics-timing.json'),
      JSON.stringify({ cpu, heap, samples }, null, 2),
    );
  });
}
