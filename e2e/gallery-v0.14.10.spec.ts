import { test, addStarter, confirmDialog, customPractice, expect, type Page } from './fixtures';

// The v0.14.10 review gallery (docs/v0.14.10): opt-in captures of the desktop header, the phone
// layout without the top bar, Settings → Audio and Statistics' Today in both themes.
//   KOTOBA_GALLERY=1 npx playwright test e2e/gallery-v0.14.10.spec.ts
const out = 'docs/v0.14.10';
const layouts = [
  { width: 1440, height: 1000, touch: false },
  { width: 820, height: 1180, touch: true },
  { width: 390, height: 844, touch: true },
] as const;

async function capture(page: Page, name: string, width: number) {
  await page.mouse.move(0, 0);
  for (const theme of ['light', 'dark'] as const) {
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
    await page.screenshot({ path: `${out}/${name}-${width}-${theme}.png`, animations: 'disabled' });
  }
}

for (const { width, height, touch } of layouts)
  test.describe(`gallery ${width}`, () => {
    test.skip(!process.env.KOTOBA_GALLERY, 'Opt-in review gallery capture');
    test.use({ viewport: { width, height }, hasTouch: touch, deviceScaleFactor: 2 });

    test('statistics, settings and practice', async ({ page }) => {
      await addStarter(page);
      // One completed session today, so Today shows time, words and a session.
      const setup = await customPractice(page, ['Type the meaning'], { count: 3 });
      await setup.getByRole('button', { name: 'Start practice', exact: true }).click();
      await page.getByLabel('Your answer').fill('not the meaning');
      await page.getByRole('button', { name: 'Check answer', exact: true }).click();
      await expect(page.locator('.feedback')).toBeVisible();
      await page.getByRole('button', { name: 'Finish session', exact: true }).first().click();
      await confirmDialog(page, 'Finish session');
      await expect(page.getByRole('heading', { name: 'Session results' })).toBeVisible();

      await page.goto('/statistics');
      await expect(page.locator('.today-statistics')).toBeVisible();
      await expect(page.locator('.study-statistics')).toBeVisible();
      await capture(page, 'statistics', width);
      await page.goto('/');
      await expect(page.locator('.today-panel')).toBeVisible();
      await capture(page, 'home', width);
      await page.goto('/settings?section=audio');
      await expect(page.getByRole('slider', { name: /^Voice audio volume/ })).toBeVisible();
      await capture(page, 'settings-audio', width);
      const practice = await customPractice(page, ['Type the meaning'], { count: 2 });
      await practice.getByRole('button', { name: 'Start practice', exact: true }).click();
      await expect(page.locator('.practice-active')).toBeVisible();
      await capture(page, 'practice', width);
    });
  });
