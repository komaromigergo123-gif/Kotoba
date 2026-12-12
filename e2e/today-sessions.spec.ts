import { test, addStarter, confirmDialog, customPractice, expect, type Page } from './fixtures';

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
    await page.clock.install({ time: new Date('2026-12-10T23:40:00+01:00') });
    await addStarter(page);
    await expect(completed(page)).toHaveText('0');

    // A Home tab left open updates live as sessions end in another tab.
    const home = await context.newPage();
    await home.goto('/');
    await expect(completed(home)).toHaveText('0');

    await customPractice(page, ['Meaning recall'], { count: 3 });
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
    await customPractice(page, ['Meaning recall'], { count: 3 });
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
    await customPractice(page, ['Meaning recall'], { count: 3 });
    await page.getByRole('button', { name: 'Start practice', exact: true }).click();
    await answerOne(page);
    await page.clock.fastForward('03:00');
    await page.getByRole('button', { name: 'Finish session', exact: true }).click();
    await confirmDialog(page, 'Finish session');
    await page.goto('/');
    await expect(completed(page)).toHaveText('1');
  });

  test('three metrics stay on one row with large values on every width', async ({ page }) => {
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
      await expect(panel.locator('.summary-metric strong').first()).toContainText(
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
      await expect(metrics).toHaveCount(3);
      const boxes = await Promise.all(
        [0, 1, 2].map((i) => metrics.nth(i).locator('strong').boundingBox()),
      );
      // The values share a baseline row and never overlap.
      expect(Math.abs(boxes[0]!.y - boxes[2]!.y)).toBeLessThan(2);
      expect(boxes[1]!.x).toBeGreaterThan(boxes[0]!.x + boxes[0]!.width);
      expect(boxes[2]!.x).toBeGreaterThan(boxes[1]!.x + boxes[1]!.width);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
    }
  });
});
