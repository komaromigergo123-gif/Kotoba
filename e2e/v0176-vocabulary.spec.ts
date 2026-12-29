import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

test('Vocabulary keeps its actions in one row and never enlarges a source line (v0.17.6)', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Add starter collection', exact: true }).click();
  await page.getByRole('link', { name: 'Vocabulary', exact: true }).click();
  const box = async (name: string) =>
    (await page.getByRole('button', { name, exact: true }).boundingBox())!;
  await expect(page.getByRole('button', { name: 'Manage tags', exact: true })).toBeVisible();
  expect((await box('Manage tags')).y).toBeCloseTo((await box('Show archived')).y, 0);

  // ゲーム has no separate reading, so its source is the first paragraph of the window.
  await page.getByPlaceholder('Search vocabulary…').fill('ゲーム');
  await page.locator('.word-link').first().click();
  const source = page.getByRole('dialog').getByText(/^Source · /);
  await expect(source).toBeVisible();
  expect(
    await source.evaluate((element) => parseFloat(getComputedStyle(element).fontSize)),
  ).toBeLessThan(18);
  await page.keyboard.press('Escape');

  await page.getByPlaceholder('Search vocabulary…').fill('zzzz');
  const text = (await page.getByText('No matching words', { exact: true }).boundingBox())!;
  expect((await box('Show all words')).y - text.y - text.height).toBeGreaterThanOrEqual(8);
});
