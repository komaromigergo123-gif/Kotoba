import {
  test,
  addStarter,
  confirmDialog,
  customPractice,
  expect,
  readTable,
  type Page,
} from './fixtures';

// v0.14.9: Home's Today summary counts sessions completed today from the saved records.
const completed = (page: Page) =>
  page
    .locator('.today-panel')
    .getByText('Sessions completed', { exact: true })
    .locator('..')
    .locator('strong');

async function answerOne(page: Page) {
  await page.getByLabel('Your answer').fill('not the meaning');
  await page.getByRole('button', { name: 'Check answer', exact: true }).click();
  await expect(page.locator('.feedback')).toBeVisible();
}

test.describe('sessions completed today', () => {
  test.use({ timezoneId: 'Europe/Budapest' });

  test('counts a session finished early with results once, never an active one, and renews at midnight', async ({
    page,
    context,
  }) => {
    // Actions under the installed clock wait long for stability: about 50 s on v0.16.0, over
    // the 60 s default once the v0.16.1 setup has nine exercises to clear (V139).
    test.setTimeout(120000);
    await page.clock.install({ time: new Date('2026-12-10T23:40:00+01:00') });
    await addStarter(page);
    await expect(completed(page)).toHaveText('0');

    // A Home tab left open updates live as sessions end in another tab.
    const home = await context.newPage();
    await home.goto('/');
    await expect(completed(home)).toHaveText('0');

    await customPractice(page, ['Type the meaning'], { count: 3 });
    await page.getByRole('button', { name: 'Start practice', exact: true }).click();
    await answerOne(page);
    // Started, answered and still active: not completed.
    await expect(completed(home)).toHaveText('0');
    await page.getByRole('button', { name: 'Finish session', exact: true }).click();
    await confirmDialog(page, 'Finish session');
    await expect(page.getByRole('heading', { name: 'Session results' })).toBeVisible();
    await expect(completed(home)).toHaveText('1');

    // Viewing results again or reloading does not count it twice.
    await home.reload();
    await expect(completed(home)).toHaveText('1');

    // A session finished without any saved answer has no results to count.
    await customPractice(page, ['Type the meaning'], { count: 3 });
    await page.getByRole('button', { name: 'Start practice', exact: true }).click();
    await page.locator('.question-area').waitFor();
    await page.getByRole('button', { name: 'Finish session', exact: true }).click();
    await confirmDialog(page, 'Finish session');
    await expect(completed(home)).toHaveText('1');

    // Local midnight renews the count without navigation or reload.
    const url = home.url();
    await home.clock.fastForward('25:00');
    await expect(completed(home)).toHaveText('0');
    expect(home.url()).toBe(url);
  });

  test('a session started before midnight and completed after it counts on the new day', async ({
    page,
  }) => {
    await page.clock.install({ time: new Date('2026-12-10T23:58:00+01:00') });
    await addStarter(page);
    await customPractice(page, ['Type the meaning'], { count: 3 });
    await page.getByRole('button', { name: 'Start practice', exact: true }).click();
    await answerOne(page);
    await page.clock.fastForward('03:00');
    await page.getByRole('button', { name: 'Finish session', exact: true }).click();
    await confirmDialog(page, 'Finish session');
    await page.goto('/');
    await expect(completed(page)).toHaveText('1');
  });

  // v0.16.0 (PD-01): Home's Today is the prominent Statistics Today: the study time with the
  // goal, then Words practiced and Sessions completed side by side.
  test('Today keeps large values without overlap on every width', async ({ page }) => {
    await addStarter(page);
    const panel = page.locator('.today-panel');
    for (const [width, duration] of [
      [1440, 24 * 60 + 38],
      [820, 24 * 60 + 38],
      [390, 24 * 60 + 38],
      [320, 24 * 60 + 38],
      [320, 123 * 3600 + 17 * 60 + 24],
    ]) {
      await page.evaluate(
        (durationMs) =>
          new Promise<void>((resolve, reject) => {
            const open = indexedDB.open('kotoba');
            open.onsuccess = () => {
              const tx = open.result.transaction('studyTime', 'readwrite');
              const date = new Date();
              const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
              tx.objectStore('studyTime').put({
                id: '6a0f3c1e-1d0b-4c39-9b6a-2f1d7d1e0001',
                day,
                exercise: 'ja-en-type',
                durationMs,
              });
              tx.oncomplete = () => {
                open.result.close();
                resolve();
              };
              tx.onerror = () => reject(tx.error);
            };
          }),
        duration * 1000,
      );
      await page.reload();
      await expect(panel.locator('.today-statistics-time strong')).toContainText(
        duration > 3600 ? '123h' : '24m',
      );
      await page.setViewportSize({ width, height: 900 });
      // Labels wrap only between their words: at most two lines each.
      for (const label of await panel.locator('.summary-metric > span').all()) {
        const lines = await label.evaluate(
          (node) =>
            node.getBoundingClientRect().height / parseFloat(getComputedStyle(node).lineHeight),
        );
        expect(lines).toBeLessThan(2.5);
      }
      const metrics = panel.locator('.summary-metric');
      await expect(metrics).toHaveCount(2);
      const [time, ...boxes] = await Promise.all([
        panel.locator('.today-statistics-time strong').boundingBox(),
        ...[0, 1].map((i) => metrics.nth(i).locator('strong').boundingBox()),
      ]);
      // The two metrics share a row below the time and never overlap; the time fits its panel.
      expect(Math.abs(boxes[0]!.y - boxes[1]!.y)).toBeLessThan(2);
      expect(boxes[1]!.x).toBeGreaterThan(boxes[0]!.x + boxes[0]!.width);
      expect(boxes[0]!.y).toBeGreaterThan(time!.y + time!.height);
      const panelBox = (await panel.boundingBox())!;
      expect(time!.x + time!.width).toBeLessThanOrEqual(panelBox.x + panelBox.width);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
    }
  });

  test('an introduction across midnight counts once, on the day it ended, in Home and Statistics', async ({
    page,
  }) => {
    test.setTimeout(90000);
    await page.clock.install({ time: new Date('2026-12-10T23:59:40+01:00') });
    await addStarter(page);
    await page.goto('/packs/folders');
    await page.locator('.pack-card .pack-main-actions .btn-primary').first().click();
    const ratings = page.locator('.recall-ratings');
    for (let word = 0; word < 20; word++) {
      await page
        .getByRole('button', { name: /^Continue/ })
        .first()
        .click();
      await ratings.waitFor();
      // Midnight passes in real time during the introduction (a clock jump would be discarded
      // as a suspended gap): time on both days.
      if (word === 2)
        await expect
          .poll(() => page.evaluate(() => new Date().getDate()), { timeout: 40_000 })
          .toBe(11);
      const last = await page.locator('.final-introduction-note').isVisible();
      await ratings.getByRole('button', { name: 'Partially familiar' }).click();
      if (last) break;
    }
    await expect(page.locator('.discovery-question')).toHaveCount(0);
    // The introduction's time after midnight is saved when practice takes over.
    await expect
      .poll(async () =>
        (await readTable<{ day: string; exercise?: string }>(page, 'studyTime'))
          .filter((row) => row.exercise === 'introduction')
          .map((row) => row.day)
          .sort(),
      )
      .toEqual(expect.arrayContaining(['2026-12-10', '2026-12-11']));
    await page.goto('/');
    await expect(completed(page)).toHaveText('1');
    // Statistics shows the same metric: one session in all time, completed today.
    await page.goto('/statistics');
    const metric = page
      .locator('.statistics-summary .summary-metric')
      .filter({ hasText: 'Sessions completed' });
    await expect(metric.locator('strong')).toHaveText('1');
    await expect(metric.locator('small')).toHaveText('1 today');
  });

  test('Statistics counts completed sessions by date range and pack', async ({ page }) => {
    await page.clock.install({ time: new Date('2026-12-10T12:00:00+01:00') });
    await addStarter(page);
    await customPractice(page, ['Type the meaning'], { count: 3 });
    await page.getByRole('button', { name: 'Start practice', exact: true }).click();
    await answerOne(page);
    await page.getByRole('button', { name: 'Finish session', exact: true }).click();
    await confirmDialog(page, 'Finish session');
    await expect(page.getByRole('heading', { name: 'Session results' })).toBeVisible();
    // Eight days later the session is outside the last 7 days but within all time.
    await page.clock.fastForward(8 * 24 * 3600 * 1000);
    await page.goto('/statistics');
    const metric = page
      .locator('.statistics-summary .summary-metric')
      .filter({ hasText: 'Sessions completed' });
    await expect(metric.locator('strong')).toHaveText('1');
    await expect(metric.locator('small')).toHaveText('0 today');
    await page.getByLabel('Date range').selectOption('7');
    await expect(metric.locator('strong')).toHaveText('0');
    await page.getByLabel('Date range').selectOption('all');
    // Practice over the whole library belongs to no pack, like its study time.
    const pack = page.getByLabel('Pack');
    const first = await pack.locator('option').nth(1).getAttribute('value');
    await pack.selectOption(first!);
    await expect(metric.locator('strong')).toHaveText('0');
  });

  // v0.14.10: Statistics' Today section comes first, is global and agrees with Home and the
  // study indicator; the history filters below it never change it.
  test('Statistics Today is first, ignores the history filters and agrees with Home', async ({
    page,
  }, info) => {
    await page.clock.install({ time: new Date('2026-12-10T23:30:00+01:00') });
    await addStarter(page);
    await customPractice(page, ['Type the meaning'], { count: 3 });
    await page.getByRole('button', { name: 'Start practice', exact: true }).click();
    await answerOne(page);
    await page.clock.runFor(4000);
    await page.getByRole('button', { name: 'Finish session', exact: true }).click();
    await confirmDialog(page, 'Finish session');
    await expect(page.getByRole('heading', { name: 'Session results' })).toBeVisible();
    await page.goto('/');
    const homeMetric = (label: string) =>
      page.locator('.today-panel .summary-metric').filter({ hasText: label }).locator('strong');
    await expect(homeMetric('Sessions completed')).toHaveText('1');
    const homeWords = await homeMetric('Words practiced').textContent();
    expect(Number(homeWords)).toBeGreaterThan(0);
    const time = (await page.locator('.study-indicator-time').textContent())!.split(' / ')[0];

    await page.goto('/statistics');
    const today = page.locator('.today-statistics');
    const metric = (label: string) =>
      today.locator('.summary-metric').filter({ hasText: label }).locator('strong');
    // First section, above the filters and the history.
    await expect(page.locator('.study-statistics')).toBeVisible();
    const order = await page.evaluate(() =>
      ['.today-statistics', '.statistics-filters', '.statistics-summary', '.study-statistics'].map(
        (selector) => document.querySelector(selector)!.getBoundingClientRect().top,
      ),
    );
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    await expect(today.locator('.today-statistics-time strong')).toHaveText(time);
    await expect(today).toContainText('Daily goal 20 min');
    await expect(
      today.getByRole('progressbar', { name: 'Progress toward the daily goal' }),
    ).toBeVisible();
    await expect(metric('Sessions completed')).toHaveText('1');
    await expect(metric('Words practiced')).toHaveText(homeWords!);

    // The pack and date range filters change the history only.
    const pack = page.getByLabel('Pack');
    await pack.selectOption((await pack.locator('option').nth(1).getAttribute('value'))!);
    await page.getByLabel('Date range').selectOption('7');
    await expect(
      page
        .locator('.statistics-summary .summary-metric')
        .filter({ hasText: 'Sessions completed' })
        .locator('strong'),
    ).toHaveText('0');
    await expect(metric('Sessions completed')).toHaveText('1');
    await expect(metric('Words practiced')).toHaveText(homeWords!);
    await expect(today.locator('.today-statistics-time strong')).toHaveText(time);

    // Layout: two secondary metrics side by side without overlap or overflow, in both themes.
    for (const theme of ['dark', 'light'] as const)
      for (const width of [1440, 820, 390, 320]) {
        await page.setViewportSize({ width, height: 900 });
        await page.evaluate((theme) => (document.documentElement.dataset.theme = theme), theme);
        const [a, b] = await Promise.all(
          [0, 1].map((i) => today.locator('.summary-metric').nth(i).boundingBox()),
        );
        expect(Math.abs(a!.y - b!.y)).toBeLessThan(1);
        expect(b!.x).toBeGreaterThanOrEqual(a!.x + a!.width);
        // Today's study time is the most prominent value on the page.
        const sizes = await page.evaluate(() =>
          [...document.querySelectorAll('.main strong')].map((node) =>
            parseFloat(getComputedStyle(node).fontSize),
          ),
        );
        const big = await today
          .locator('.today-statistics-time strong')
          .evaluate((node) => parseFloat(getComputedStyle(node).fontSize));
        expect(big).toBe(Math.max(...sizes));
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
          width,
        );
        await page.screenshot({ path: info.outputPath(`today-${theme}-${width}.png`) });
      }

    // Local midnight renews Today without reload; the history keeps the session.
    await page.clock.fastForward('31:00');
    await expect(metric('Sessions completed')).toHaveText('0');
    await expect(metric('Words practiced')).toHaveText('0');
    await expect(today.locator('.today-statistics-time strong')).toHaveText(/^0m\s*$/);
  });
});
