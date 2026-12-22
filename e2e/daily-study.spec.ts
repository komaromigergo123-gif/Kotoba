import { test, addStarter, customPractice, expect, type Page } from './fixtures';
import { examReadyFixture, rows, seedPack } from './exam-fixture';
import type { StudyTime } from '../src/study/ledger';

// v0.14.7: the daily study indicator reads today's ledger total in the shared top bar of every
// page including introductions, practice and exams, and its optional goal is a
// synchronized setting that never changes recorded time. v0.14.10: phones (up to 600px) show
// neither the indicator nor Voice audio, and Statistics' Today section also opens the goal.

const indicator = (page: Page) => page.locator('.study-indicator');
const minute = 60_000;

/**
 * Writes a ledger row for the browser's local day (or `offsetDays` from it), then reloads: a raw
 * IndexedDB write is not a Dexie change, so open pages only see it after loading again.
 */
async function addStudyTime(page: Page, minutes: number, offsetDays = 0, extraMs = 12_000) {
  await page.evaluate(
    ({ durationMs, offsetDays }) =>
      new Promise<void>((resolve, reject) => {
        const date = new Date();
        date.setDate(date.getDate() + offsetDays);
        const pad = (n: number) => String(n).padStart(2, '0');
        const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
        const open = indexedDB.open('kotoba');
        open.onsuccess = () => {
          const tx = open.result.transaction('studyTime', 'readwrite');
          tx.objectStore('studyTime').put({
            id: crypto.randomUUID(),
            day,
            exercise: 'matching',
            durationMs,
          });
          tx.oncomplete = () => {
            open.result.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    { durationMs: minutes * minute + extraMs, offsetDays },
  );
  await page.reload();
}

async function setGoal(page: Page, dailyGoal: { enabled: boolean; minutes: number }) {
  await page.evaluate(
    (dailyGoal) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('kotoba');
        open.onsuccess = () => {
          const tx = open.result.transaction('settings', 'readwrite');
          const store = tx.objectStore('settings');
          const get = store.get('user');
          get.onsuccess = () => store.put({ ...get.result, dailyGoal });
          tx.oncomplete = () => {
            open.result.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    dailyGoal,
  );
  await page.reload();
}

/** Records whether the indicator was ever missing from a learning screen. */
async function watchForMissing(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { missingDuringLearning: boolean };
    w.missingDuringLearning = false;
    const check = () => {
      const learning = document.querySelector('.practice-active');
      const shown = document.querySelector('.study-topbar') as HTMLElement | null;
      if (learning && !shown?.getClientRects().length) w.missingDuringLearning = true;
      requestAnimationFrame(check);
    };
    requestAnimationFrame(check);
  });
}
const missingDuringLearning = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { missingDuringLearning: boolean }).missingDuringLearning,
  );

const ordinaryRoutes = [
  ['/', 'Home'],
  ['/practice', 'Practice'],
  ['/vocabulary', 'Vocabulary'],
  ['/packs', 'Packs'],
  ['/statistics', 'Statistics'],
  ['/settings', 'Settings'],
] as const;

test('shows today’s time at the same top-right place on every ordinary page', async ({
  page,
}, info) => {
  await addStarter(page);
  await addStudyTime(page, 14);
  await addStudyTime(page, 40, -1);
  for (const viewport of [
    { width: 1440, height: 1000 },
    { width: 820, height: 1180 },
  ]) {
    await page.setViewportSize(viewport);
    let position: { x: number; y: number } | undefined;
    for (const [route, heading] of ordinaryRoutes) {
      await page.goto(route);
      await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
      await expect(indicator(page)).toHaveCount(1);
      // The time is one line, vertically centered beside the ring, with no 'Today' label (v0.14.10).
      await expect(indicator(page)).not.toContainText('Today');
      const centers = await indicator(page).evaluate((button) => {
        const middle = (element: Element) => {
          const box = element.getBoundingClientRect();
          return box.top + box.height / 2;
        };
        return [
          button,
          button.querySelector('.study-ring')!,
          button.querySelector('.study-indicator-time')!,
        ].map(middle);
      });
      expect(Math.abs(centers[1] - centers[0])).toBeLessThanOrEqual(1);
      expect(Math.abs(centers[2] - centers[0])).toBeLessThanOrEqual(1);
      await expect(indicator(page)).toContainText('14m 12s / 20 min');
      const box = (await indicator(page).boundingBox())!;
      expect(box.x + box.width).toBeGreaterThan(viewport.width - 60);
      expect(box.y).toBeLessThan(24);
      if (position) {
        expect(Math.abs(box.x - position.x)).toBeLessThan(1);
        expect(Math.abs(box.y - position.y)).toBeLessThan(1);
      }
      position = { x: box.x, y: box.y };
    }
    await page.goto('/packs/folders');
    await expect(indicator(page)).toBeVisible();
    await page.screenshot({ path: info.outputPath(`routes-${viewport.width}.png`) });
  }
  // Phones show no indicator and keep no space for it: each page starts at the top padding.
  await page.setViewportSize({ width: 390, height: 844 });
  for (const [route, heading] of ordinaryRoutes) {
    await page.goto(route);
    await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
    await expect(page.locator('.study-topbar')).toHaveCount(1);
    await expect(page.locator('.study-topbar')).toBeHidden();
    const gap = await page.locator('.main').evaluate((main) => {
      const first = [...main.children].find((child) => child.getClientRects().length)!;
      return (
        first.getBoundingClientRect().top -
        main.getBoundingClientRect().top -
        parseFloat(getComputedStyle(main).paddingTop)
      );
    });
    expect(Math.abs(gap)).toBeLessThanOrEqual(1);
  }
  await page.screenshot({ path: info.outputPath('routes-390.png') });
  // The indicator agrees with Statistics' Today value (including seconds).
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/statistics');
  await expect(page.locator('.today-statistics-time')).toContainText('14m 12s');
  await expect(indicator(page)).toHaveAccessibleName("Today's study time: 14 min 12s of 20 min");
});

test('represents no time, progress, a reached and exceeded goal, and no goal', async ({
  page,
}, info) => {
  await addStarter(page);
  await page.goto('/');
  await expect(indicator(page)).toHaveAttribute('data-state', 'empty');
  await expect(indicator(page)).toContainText('0m 00s / 20 min');
  await page.screenshot({ path: info.outputPath('state-empty.png') });
  await addStudyTime(page, 14);
  await expect(indicator(page)).toHaveAttribute('data-state', 'progress');
  await expect(indicator(page)).toContainText('14m 12s / 20 min');
  await addStudyTime(page, 6, 0, 0);
  await expect(indicator(page)).toHaveAttribute('data-state', 'reached');
  await expect(indicator(page)).toContainText('20m 12s / 20 min');
  await expect(indicator(page)).toHaveAccessibleName(
    "Today's study time: 20 min 12s of 20 min, goal reached",
  );
  await addStudyTime(page, 14, 0, 0);
  await expect(indicator(page)).toContainText('34m 12s / 20 min');
  await expect(indicator(page).locator('.study-ring')).toHaveAttribute('data-state', 'reached');
  await page.screenshot({ path: info.outputPath('state-exceeded.png') });
  await addStudyTime(page, 60, 0, 0);
  await expect(indicator(page)).toContainText('1h 34m 12s / 20 min');
  await setGoal(page, { enabled: false, minutes: 20 });
  await expect(indicator(page)).toHaveAttribute('data-state', 'open');
  await expect(indicator(page)).toContainText('1h 34m');
  await expect(indicator(page)).not.toContainText('/');
  await expect(indicator(page).locator('.study-ring-value')).toHaveCount(0);
});

test('the goal can be changed, disabled and kept without touching recorded time', async ({
  page,
}, info) => {
  await addStarter(page);
  await addStudyTime(page, 14);
  await addStudyTime(page, 25, -3);
  const before = await rows<StudyTime>(page, 'studyTime');
  await page.goto('/vocabulary');
  const url = page.url();
  await indicator(page).click();
  const dialog = page.getByRole('dialog', { name: "Today's study time" });
  await expect(dialog).toContainText('14 min');
  await expect(dialog).toContainText('of 20 min today');
  await expect(
    dialog.getByRole('progressbar', { name: 'Progress toward the daily goal' }),
  ).toBeVisible();
  await expect(dialog.getByRole('button', { name: '20 min' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.screenshot({ path: info.outputPath('dialog-desktop.png') });

  await dialog.getByRole('button', { name: '30 min' }).click();
  await expect(indicator(page)).toContainText('14m 12s / 30 min');
  const minutes = dialog.getByLabel('Minutes per day');
  await expect(minutes).toHaveValue('30');
  await minutes.fill('0');
  await expect(dialog.getByText('Enter whole minutes from 1 to 1440.')).toBeVisible();
  await expect(indicator(page)).toContainText('14m 12s / 30 min');
  await minutes.fill('12');
  await expect(indicator(page)).toContainText('14m 12s / 12 min');
  await expect(indicator(page)).toHaveAttribute('data-state', 'reached');

  // Closing returns focus to the indicator and changes nothing else.
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(indicator(page)).toBeFocused();
  expect(page.url()).toBe(url);

  await page.reload();
  await expect(indicator(page)).toContainText('14m 12s / 12 min');
  await indicator(page).click();
  await dialog.getByLabel('Daily goal', { exact: true }).click();
  await expect(dialog.getByLabel('Daily goal', { exact: true })).not.toBeChecked();
  await expect(indicator(page)).toContainText('14m 12s');
  await expect(dialog.getByLabel('Minutes per day')).toHaveCount(0);
  await expect(dialog.getByRole('progressbar')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('dialog-disabled.png') });
  await page.reload();
  await expect(indicator(page)).toHaveAttribute('data-state', 'open');
  await indicator(page).click();
  await dialog.getByLabel('Daily goal', { exact: true }).click();
  await expect(dialog.getByLabel('Daily goal', { exact: true })).toBeChecked();
  // Re-enabling keeps the chosen target.
  await expect(indicator(page)).toContainText('14m 12s / 12 min');

  const settings = await rows<{ dailyGoal?: unknown }>(page, 'settings');
  expect(settings[0].dailyGoal).toEqual({ enabled: true, minutes: 12 });
  expect(await rows<StudyTime>(page, 'studyTime')).toEqual(expect.arrayContaining(before));
  expect(await rows<StudyTime>(page, 'studyTime')).toHaveLength(before.length);
});

test('updates live from another tab’s study time and goal change', async ({ page, context }) => {
  await addStarter(page);
  await page.goto('/packs');
  await expect(indicator(page)).toContainText('0m 00s / 20 min');
  // A second tab practices; its tracker checkpoints through the shared database.
  const other = await context.newPage();
  await other.addInitScript(() => {
    document.hasFocus = () => true;
  });
  await other.clock.install();
  await customPractice(other, ['Type the meaning'], { count: 5 }).then((setup) =>
    setup.getByRole('button', { name: 'Start practice', exact: true }).click(),
  );
  await expect(other.locator('.practice-active')).toBeVisible();
  await expect(indicator(other)).toBeVisible();
  await expect
    .poll(() =>
      other.evaluate(async () =>
        (await navigator.locks.query()).held?.some((l) => l.name === 'kotoba-study-time'),
      ),
    )
    .toBe(true);
  await other.clock.runFor(1000);
  await expect(indicator(other)).toContainText('0m 01s');
  const width = (await indicator(other).boundingBox())!.width;
  await other.clock.runFor(1000);
  await expect(indicator(other)).toContainText('0m 02s');
  expect((await indicator(other).boundingBox())!.width).toBe(width);
  await expect(indicator(page)).toContainText('0m 00s');
  await other.clock.runFor('02:03');
  await expect(indicator(other)).toContainText('2m 05s');
  await expect(indicator(page)).toContainText('2m 00s / 20 min');
  await other.evaluate(() => window.dispatchEvent(new Event('blur')));
  await expect(indicator(page)).toContainText('2m 05s / 20 min');
  await other.clock.runFor(3000);
  await expect(indicator(other)).toContainText('2m 05s');
  await other.close();
  // The goal changed in another tab reaches this one.
  const third = await context.newPage();
  await third.goto('/statistics');
  await indicator(third).click();
  await third.getByRole('dialog').getByRole('button', { name: '10 min' }).click();
  await expect(indicator(page)).toContainText('2m 05s / 10 min');
  await expect(indicator(third)).toContainText('2m 05s / 10 min');
  // The rows the tracker wrote count once.
  const ledger = await rows<StudyTime>(page, 'studyTime');
  const total = ledger.reduce((sum, row) => sum + row.durationMs, 0);
  expect(total).toBeGreaterThanOrEqual(2 * minute);
  expect(total).toBeLessThan(2.2 * minute);
  await third.close();
});

test.describe('local midnight', () => {
  test.use({ timezoneId: 'Europe/Budapest' });

  test('rolls over to the new day while Kotoba stays open', async ({ page }) => {
    await page.clock.install({ time: new Date('2026-12-10T23:58:30+01:00') });
    await addStarter(page);
    await addStudyTime(page, 25);
    await expect(indicator(page)).toContainText('25m 12s / 20 min');
    await page.clock.fastForward('02:00');
    await expect(indicator(page)).toContainText('0m 00s / 20 min');
    await expect(indicator(page)).toHaveAttribute('data-state', 'empty');
    // Yesterday's time is still recorded and visible in Statistics.
    await page.goto('/statistics');
    await expect(page.locator('.study-statistics')).toContainText('25m 12s');
    await expect(indicator(page)).toContainText('0m 00s / 20 min');
  });

  // A60: pages left open across midnight renew their daily totals with the indicator, without
  // navigating or reloading.
  const homeTime = (page: Page) =>
    page.locator('.home-overview').getByText('Study time', { exact: true }).locator('..');
  // Statistics' Today section (the Study time panel no longer repeats it, PA-16).
  const statisticsToday = (page: Page) => page.locator('.today-statistics-time');

  test('Home renews its Today study time at midnight while it stays open (A60)', async ({
    page,
  }) => {
    await page.clock.install({ time: new Date('2026-12-10T23:58:30+01:00') });
    await addStarter(page);
    await addStudyTime(page, 25);
    await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
    await expect(homeTime(page)).toContainText('25m');
    await expect(indicator(page)).toContainText('25m 12s / 20 min');
    const url = page.url();
    await page.clock.fastForward('02:00');
    await expect(indicator(page)).toContainText('0m 00s / 20 min');
    await expect(homeTime(page)).not.toContainText('25m');
    // A day without recorded time reads 0m (PA-23).
    await expect(homeTime(page)).toContainText('0m');
    expect(page.url()).toBe(url);
    // Both keep agreeing as today's time is recorded.
    await page.clock.fastForward('01:00');
    await expect(indicator(page)).toContainText('0m 00s / 20 min');
  });

  test('Statistics renews Today and its date range at midnight while it stays open (A60)', async ({
    page,
  }) => {
    await page.clock.install({ time: new Date('2026-12-10T23:58:30+01:00') });
    await addStarter(page);
    await addStudyTime(page, 25);
    await addStudyTime(page, 7, -6);
    await page.goto('/statistics');
    await expect(statisticsToday(page)).toContainText('25m 12s');
    await page.getByLabel('Date range').selectOption('7');
    await expect(indicator(page)).toContainText('25m 12s / 20 min');
    const url = page.url();
    await page.clock.fastForward('02:00');
    await expect(indicator(page)).toContainText('0m 00s / 20 min');
    await expect(statisticsToday(page)).not.toContainText('25m');
    // Yesterday stays in the totals: the ledger is unchanged.
    // The last-7-days summary keeps yesterday's time; the day six days before has left the range.
    await expect(page.locator('.statistics-summary')).toContainText('Study time25m 12s');
    // The breakdowns follow the same range (v0.17.0, 25A).
    await expect(page.locator('.study-breakdowns')).toContainText('25m 12s');
    // The last bar of the daily chart is the new day.
    await expect(
      page.locator('.study-statistics .recharts-cartesian-axis-tick-value').last(),
    ).toHaveText('Fri');
    // Nothing left the ledger.
    await page.getByLabel('Date range').selectOption('all');
    await expect(page.locator('.study-breakdowns')).toContainText('32m 24s');
    expect(page.url()).toBe(url);
  });
});

for (const viewport of [
  { width: 1440, height: 1000 },
  { width: 390, height: 844 },
])
  test(`${viewport.width < 600 ? 'stays hidden' : 'stays visible'} during introductions and practice (${viewport.width}px)`, async ({
    page,
  }) => {
    // Phones show neither the indicator nor Voice audio anywhere, learning included (v0.14.10).
    const phone = viewport.width < 600;
    const bar = async () =>
      phone
        ? await expect(page.locator('.study-topbar')).toBeHidden()
        : await expect(page.locator('.study-topbar')).toBeVisible();
    if (!phone) await watchForMissing(page);
    await page.setViewportSize(viewport);
    await addStarter(page);
    await addStudyTime(page, 5);
    // Introduction.
    await page.goto('/packs/folders');
    await page
      .locator('.pack-card')
      .first()
      .getByRole('button', { name: 'Start learning', exact: true })
      .click();
    await expect(page.locator('.practice-active')).toBeVisible();
    await bar();
    await page.reload();
    await expect(page.locator('.practice-active')).toBeVisible();
    await bar();
    await page.getByRole('button', { name: 'Save & exit' }).click();
    await bar();

    // Ordinary practice.
    const setup = await customPractice(page, ['Type the meaning'], { count: 2 });
    await setup.getByRole('button', { name: 'Start practice', exact: true }).click();
    await expect(page.locator('.practice-active')).toBeVisible();
    await bar();
    // The session header starts at the page's own top spacing, with no empty bar above it.
    const header = (await page.locator('.practice-active > *').first().boundingBox())!;
    // On desktop Voice audio (v0.14.8, 31px with a mouse) and a 12px gap (v0.14.10) sit between.
    expect(header.y).toBeLessThan(phone ? 24 : 75 + 31 + 12);
    await page.reload();
    await expect(page.locator('.practice-active')).toBeVisible();
    await bar();
    await page.getByRole('button', { name: 'Save & exit' }).click();
    await bar();
    if (!phone) expect(await missingDuringLearning(page)).toBe(false);
  });

test('stays visible during an official final exam on desktop and hidden on phones', async ({
  page,
}) => {
  await watchForMissing(page);
  await seedPack(page, examReadyFixture(8));
  await page.goto('/packs/synthetic-pack/exam');
  await expect(page.getByRole('button', { name: 'Begin exam' })).toBeVisible();
  await page.getByRole('button', { name: 'Begin exam' }).click();
  await expect(page.locator('.exam-session')).toBeVisible();
  await expect(page.locator('.study-topbar')).toBeVisible();
  expect(await missingDuringLearning(page)).toBe(false);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(page.locator('.exam-session')).toBeVisible();
  await expect(page.locator('.study-topbar')).toBeHidden();
  await page.getByRole('button', { name: 'Save & exit' }).click();
  await expect(page.locator('.study-topbar')).toBeHidden();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await expect(indicator(page)).toBeVisible();
});

test('the indicator itself records no study time', async ({ page }) => {
  await page.clock.install();
  await addStarter(page);
  await addStudyTime(page, 3);
  const before = await rows<StudyTime>(page, 'studyTime');
  for (const [route] of ordinaryRoutes) await page.goto(route);
  await indicator(page).click();
  await page.clock.fastForward('05:00');
  await page.keyboard.press('Escape');
  await page.clock.fastForward('05:00');
  expect(await rows<StudyTime>(page, 'studyTime')).toEqual(before);
});

test('works from the keyboard without taking over other keys', async ({ page }) => {
  await addStarter(page);
  await page.goto('/');
  await indicator(page).focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: "Today's study time" });
  await expect(dialog).toBeVisible();
  const minutes = dialog.getByLabel('Minutes per day');
  await minutes.focus();
  await minutes.press('Control+a');
  await page.keyboard.type('25');
  await expect(indicator(page)).toContainText('0m 00s / 25 min');
  // Space and Enter in the field neither close the dialog nor start anything.
  await minutes.press('Enter');
  await minutes.press(' ');
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(indicator(page)).toBeFocused();
  await page.keyboard.press(' ');
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  expect(page.url()).toMatch(/\/$/);
});

test('phones keep no indicator space and edit the goal from Statistics (v0.14.10)', async ({
  page,
}, info) => {
  await addStarter(page);
  await addStudyTime(page, 75);
  await setGoal(page, { enabled: true, minutes: 90 });
  for (const theme of ['dark', 'light'] as const)
    for (const viewport of [
      { width: 320, height: 568 },
      { width: 360, height: 640 },
      { width: 390, height: 844 },
    ]) {
      await page.emulateMedia({ colorScheme: theme });
      await page.setViewportSize(viewport);
      for (const [route, heading] of ordinaryRoutes) {
        await page.goto(route);
        await page.evaluate((theme) => (document.documentElement.dataset.theme = theme), theme);
        await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
        await expect(page.locator('.study-topbar')).toBeHidden();
        await expect(page.locator('.voice-volume')).toBeHidden();
        const report = await page.evaluate(() => {
          const main = document.querySelector('.main')!;
          const heading = document.querySelector('.main h1')!.getBoundingClientRect();
          return {
            overflow: document.documentElement.scrollWidth > innerWidth,
            headingOffset:
              heading.top -
              main.getBoundingClientRect().top -
              parseFloat(getComputedStyle(main).paddingTop),
          };
        });
        expect(report.overflow).toBe(false);
        expect(report.headingOffset).toBeLessThan(12);
      }
      // Statistics' Today section opens the same goal dialog the indicator opens elsewhere.
      await page.goto('/statistics');
      await page.evaluate((theme) => (document.documentElement.dataset.theme = theme), theme);
      const today = page.locator('.today-statistics');
      await expect(today).toContainText('1h 15m');
      await expect(today).toContainText('Daily goal 1h 30m');
      const edit = today.getByRole('button', { name: 'Edit goal' });
      expect((await edit.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await page.screenshot({
        path: info.outputPath(`phone-${theme}-${viewport.width}x${viewport.height}-statistics.png`),
      });
      await edit.click();
      const dialog = page.getByRole('dialog', { name: "Today's study time" });
      await expect(dialog).toBeVisible();
      const fits = await dialog.evaluate(
        (el) => el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1,
      );
      expect(fits).toBe(true);
      await page.screenshot({
        path: info.outputPath(`phone-${theme}-${viewport.width}x${viewport.height}-dialog.png`),
      });
      await page.keyboard.press('Escape');
      await expect(edit).toBeFocused();
    }
  // The goal changed from Statistics is the same setting the indicator shows.
  await page.goto('/statistics');
  await page.locator('.today-statistics').getByRole('button', { name: 'Edit goal' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '45 min' }).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('.today-statistics')).toContainText('Daily goal 45 min · reached');
  await page.setViewportSize({ width: 1440, height: 1000 });
  await expect(indicator(page)).toContainText('1h 15m 12s / 45 min');
});
