import { test, expect, type Page, addStarterContent } from './fixtures';

async function checkNavigation(page: Page, safeBottom: number) {
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  // One row since v0.17.0: four destinations and More for Statistics and Settings.
  const links = nav.locator(':scope > a, :scope > button');
  await expect(links).toHaveText(['Home', 'Practice', 'Vocabulary', 'Packs', 'More']);
  const tops = await links.evaluateAll((items) =>
    items.map((item) => item.getBoundingClientRect().top),
  );
  expect(new Set(tops).size).toBe(1);
  const height = await page.evaluate(() => innerHeight);
  for (const link of await links.all()) {
    const box = (await link.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.y + box.height).toBeLessThanOrEqual(height - safeBottom + 1);
  }
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
  ).toBeLessThanOrEqual(1);
}
for (const width of [360, 390, 412, 430])
  test(`Android ${width}px navigation, dialogs and notifications clear simulated system controls`, async ({
    page,
  }) => {
    await page.route('https://*.supabase.co/**', (r) => r.abort());
    await page.setViewportSize({ width, height: 844 });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { bottom: 24 } });
    await page.goto('/');
    await checkNavigation(page, 24);
    await page.getByRole('link', { name: 'Packs', exact: true }).click();
    await page.getByRole('button', { name: 'Import', exact: true }).click();
    await page.getByLabel('Or paste words').fill('A long input '.repeat(100));
    await page.setViewportSize({ width, height: 430 });
    const dialog = (await page.getByRole('dialog').boundingBox())!;
    expect(dialog.y).toBeGreaterThanOrEqual(15);
    expect(dialog.y + dialog.height).toBeLessThanOrEqual(430 - 24 - 15);
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width, height: 844 });
    await addStarterContent(page, 'starter');
    const toast = page.getByRole('status').filter({ hasText: 'Starter collection added.' });
    await expect(toast).toBeVisible();
    const toastBox = (await toast.boundingBox())!,
      navBox = (await page.locator('.sidebar').boundingBox())!;
    expect(toastBox.y + toastBox.height).toBeLessThan(navBox.y);
    await checkNavigation(page, 24);
  });
test('desktop sidebar survives responsive transitions', async ({ page }) => {
  await page.goto('/');
  expect((await page.locator('.sidebar').boundingBox())!.width).toBe(284);
  await page.setViewportSize({ width: 390, height: 844 });
  await checkNavigation(page, 0);
  await page.setViewportSize({ width: 1440, height: 1000 });
  expect((await page.locator('.sidebar').boundingBox())!.width).toBe(284);
});
