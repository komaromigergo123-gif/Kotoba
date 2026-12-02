import { readFileSync } from 'node:fs';
import { expect, test } from './fixtures';

const text = readFileSync('examples/multiple-meanings.kotoba.json', 'utf8');

test.describe('Phone import', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  test('phone file picker and pasted JSON share validation, correction and duplicate preview', async ({
    page,
  }) => {
    await page.goto('/packs');
    await page.getByRole('button', { name: 'Import pack', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Import pack' });
    await dialog.getByLabel('Pack import file').setInputFiles({
      name: 'sample.kotoba.json',
      mimeType: 'application/json',
      buffer: Buffer.from(text),
    });
    await expect(dialog.getByText('1 New vocabulary', { exact: true })).toBeVisible();
    expect(
      await dialog.evaluate((node) => node.scrollWidth - node.clientWidth),
    ).toBeLessThanOrEqual(1);
    await dialog.getByRole('button', { name: 'Confirm import' }).click();
    await expect(page.getByRole('heading', { name: 'Uses of 掛ける' })).toBeVisible();

    await page.getByRole('button', { name: 'Import pack', exact: true }).click();
    const parsed = JSON.parse(text);
    parsed.name = 'Linked vocabulary';
    parsed.vocabulary.push({ japanese: '空' });
    await dialog.getByLabel('Paste pack JSON').fill(JSON.stringify(parsed));
    await dialog.getByRole('button', { name: 'Preview JSON' }).click();
    await expect(dialog.getByText('1 Existing vocabulary', { exact: true })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Confirm import' })).toBeDisabled();
    await dialog.getByRole('button', { name: 'Edit entry' }).nth(1).click();
    await dialog.getByLabel('JSON for entry 2').fill(
      JSON.stringify({
        japanese: '空',
        reading: 'そら',
        meanings: [{ meaning: 'sky' }],
      }),
    );
    await dialog.getByRole('button', { name: 'Apply correction' }).click();
    await expect(dialog.getByText('1 New vocabulary', { exact: true })).toBeVisible();
    await dialog.getByRole('button', { name: 'Link all exact matches' }).click();
    await dialog.getByRole('button', { name: 'Confirm import' }).click();
    const linked = page
      .locator('.pack-card')
      .filter({ has: page.getByRole('heading', { name: 'Linked vocabulary' }) });
    await expect(linked.getByText('2 words', { exact: true })).toBeVisible();
  });
});

test('drag and drop, responsive folders, and export use the Packs page', async ({ page }, info) => {
  page.on('dialog', (dialog) => dialog.accept());
  await page.goto('/packs');
  await page.getByRole('button', { name: 'Import pack', exact: true }).click();
  const dataTransfer = await page.evaluateHandle((contents) => {
    const data = new DataTransfer();
    data.items.add(new File([contents], 'drop.kotoba.json', { type: 'application/json' }));
    return data;
  }, text);
  await page.locator('.upload-zone').dispatchEvent('drop', { dataTransfer });
  await page.getByRole('button', { name: 'Confirm import' }).click();
  const pack = page
    .locator('.pack-card')
    .filter({ has: page.getByRole('heading', { name: 'Uses of 掛ける' }) });
  await expect(pack).toBeVisible();

  await page.getByRole('button', { name: 'New folder' }).click();
  await page.getByLabel('Folder name').fill('Study');
  await page.getByRole('button', { name: 'Save folder' }).click();
  await pack.getByRole('button', { name: 'Edit Uses of 掛ける' }).click();
  await page.getByLabel('Pack folder').selectOption({ label: 'Study' });
  await page.getByRole('button', { name: 'Save pack' }).click();
  await page.getByLabel('Folder', { exact: true }).selectOption({ label: 'Unfiled packs' });
  await expect(pack).toHaveCount(0);
  await page.getByLabel('Search packs').fill('掛ける');
  await expect(
    pack.getByRole('progressbar', { name: 'Uses of 掛ける introduction coverage' }),
  ).toBeVisible();
  const download = page.waitForEvent('download');
  await pack.getByRole('button', { name: 'Export Uses of 掛ける as Kotoba pack' }).click();
  expect((await download).suggestedFilename()).toMatch(/\.kotoba\.json$/);
  await page.getByLabel('Folder', { exact: true }).selectOption({ label: 'Study' });
  const toast = page.getByRole('button', { name: 'Dismiss notification' });
  if (await toast.isVisible()) await toast.click();
  for (const width of [360, 390, 412, 430, 1440]) {
    const height = width < 600 ? 892 : 1000;
    await page.setViewportSize({ width, height });
    const search = (await page.getByLabel('Search packs').boundingBox())!;
    expect(search.width).toBeGreaterThan(width < 600 ? width - 48 : 240);
    for (const button of await page.locator('.pack-organization').getByRole('button').all()) {
      const box = (await button.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.height).toBeLessThan(56);
    }
    expect((await pack.boundingBox())!.y).toBeLessThan(height / 2);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
    await page.screenshot({ path: info.outputPath('packs-' + width + '.png') });
  }
  await page.getByRole('button', { name: 'Rename folder' }).click();
  await page.getByLabel('Folder name').fill('Review');
  await page.getByRole('button', { name: 'Save folder' }).click();
  await expect(pack.getByText('Review', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Delete folder' }).click();
  await expect(pack).toBeVisible();

  const exclusion = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export vocabulary exclusion list' }).click();
  expect((await exclusion).suggestedFilename()).toMatch(/exclusion/);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.context().setOffline(true);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Uses of 掛ける' })).toBeVisible();
});
