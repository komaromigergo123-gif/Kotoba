import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { readPackJSON } from '../src/transfer/packFormat';
import { expect, confirmDialog, readTable, test } from './fixtures';

const text = readFileSync('examples/multiple-meanings.kotoba.json', 'utf8');

test.describe('Phone import', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  test('phone file picker and pasted JSON share validation, correction and duplicate preview', async ({
    page,
  }) => {
    await page.goto('/packs');
    await page.getByRole('link', { name: 'Unfiled packs', exact: true }).tap();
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

test('folder navigation, default and explicit destinations, and transfers', async ({
  page,
}, info) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/packs');

  for (const name of ['Study', 'Review queue']) {
    await page.getByRole('button', { name: 'New folder' }).click();
    await page.getByLabel('Folder name').fill(name);
    await page.getByRole('button', { name: 'Save folder' }).click();
    await expect(page.getByRole('link', { name, exact: true })).toBeVisible();
  }
  const study = page
    .locator('.folder-card')
    .filter({ has: page.getByRole('link', { name: 'Study', exact: true }) });
  const unfiled = page.getByRole('link', { name: 'Unfiled packs', exact: true });
  const rename = study.getByRole('button', { name: 'Rename folder Study', exact: true });
  await rename.hover();
  const tip = page.getByRole('tooltip', { name: 'Rename folder' });
  await expect(tip).toBeVisible();
  const anchor = (await rename.boundingBox())!;
  const bubble = (await tip.boundingBox())!;
  expect(bubble.y + bubble.height).toBeLessThan(anchor.y);
  expect(bubble.x).toBeGreaterThanOrEqual(8);
  expect(bubble.x + bubble.width).toBeLessThan(1440);
  await page.screenshot({ path: info.outputPath('folder-tooltip.png') });
  await page.mouse.move(0, 0);
  await expect(tip).toBeHidden();
  await page.keyboard.press('Tab');
  await rename.focus();
  await expect(tip).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(tip).toBeHidden();
  await rename.click();
  await expect(page.getByRole('dialog', { name: 'Rename folder' })).toBeVisible();
  await expect(page).toHaveURL(/\/packs$/);
  await page.getByLabel('Folder name').fill('Study library');
  await page.getByRole('button', { name: 'Save folder' }).click();
  const studyLink = page.getByRole('link', { name: 'Study library', exact: true });
  // The modal keeps focus until the asynchronous save closes it (R10).
  await expect(page.getByRole('dialog', { name: 'Rename folder' })).toHaveCount(0);
  await expect(studyLink).toBeVisible();
  await page.getByLabel('Search folders').fill('掛ける');
  await expect(page.getByText('No matching folders')).toBeVisible();
  await page.getByLabel('Search folders').fill('');
  await expect(studyLink).toBeVisible();

  const studyCard = page.locator('.folder-card').filter({ has: studyLink });
  const review = page
    .locator('.folder-card')
    .filter({ has: page.getByRole('link', { name: 'Review queue' }) });
  expect((await studyCard.boundingBox())!.y).toBe((await review.boundingBox())!.y);
  expect((await studyCard.boundingBox())!.width).toBeGreaterThan(500);
  await page.screenshot({ path: info.outputPath('folder-overview-desktop.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  expect((await studyCard.boundingBox())!.x).toBe((await review.boundingBox())!.x);
  expect((await studyCard.boundingBox())!.width).toBeGreaterThan(330);
  await page.screenshot({ path: info.outputPath('folder-overview-mobile.png') });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await studyLink.click();
  const folderUrl = page.url();
  // The breadcrumb root is Packs, like the navigation (PA-15).
  const folders = page
    .getByRole('navigation', { name: 'Breadcrumb' })
    .getByRole('link', { name: 'Packs', exact: true });
  await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toContainText('Study library');
  await expect(page.getByLabel('Search packs')).toBeVisible();

  await page.getByRole('button', { name: 'Import pack', exact: true }).click();
  const dataTransfer = await page.evaluateHandle((contents) => {
    const data = new DataTransfer();
    data.items.add(new File([contents], 'drop.kotoba.json', { type: 'application/json' }));
    return data;
  }, text);
  await page.locator('.upload-zone').dispatchEvent('drop', { dataTransfer });
  const destination = page.getByLabel('Destination folder');
  await expect(destination.locator('option:checked')).toHaveText('Study library');
  await page.getByRole('button', { name: 'Confirm import' }).click();
  const pack = page
    .locator('.pack-card')
    .filter({ has: page.getByRole('heading', { name: 'Uses of 掛ける' }) });
  await expect(pack).toBeVisible();
  await expect(pack.getByText('Not started', { exact: true })).toBeVisible();
  await expect(pack.getByRole('button', { name: 'Start learning', exact: true })).toBeEnabled();

  await page.getByRole('button', { name: 'New pack' }).click();
  await expect(page.getByLabel('Pack folder').locator('option:checked')).toHaveText(
    'Study library',
  );
  await page.getByLabel('Pack name').fill('Weekend practice');
  await page.getByRole('button', { name: 'Save pack' }).click();
  const emptyPack = page
    .locator('.pack-card')
    .filter({ has: page.getByRole('heading', { name: 'Weekend practice' }) });
  await expect(emptyPack).toBeVisible();
  await expect(
    emptyPack.getByRole('button', { name: 'Practice difficult words (0)', exact: true }),
  ).toBeDisabled();
  await expect(emptyPack.getByRole('button', { name: 'Add word', exact: true })).toBeEnabled();

  await page.getByRole('button', { name: 'Import pack', exact: true }).click();
  await page
    .getByLabel('Paste pack JSON')
    .fill(JSON.stringify({ ...JSON.parse(text), name: 'Linked copy' }));
  await page.getByRole('button', { name: 'Preview JSON' }).click();
  await page.getByRole('button', { name: 'Link all exact matches' }).click();
  await destination.selectOption({ label: 'Unfiled packs' });
  await page.getByRole('button', { name: 'Confirm import' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByLabel('Search packs').fill('Linked');
  await expect(page.getByText('No matching packs')).toBeVisible();
  await page.getByLabel('Search packs').fill('掛ける');
  await expect(pack).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Weekend practice' })).toBeHidden();
  await page.getByLabel('Search packs').fill('');
  const download = page.waitForEvent('download');
  await pack.getByRole('button', { name: 'More actions for Uses of 掛ける' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Export pack', exact: true }).click();
  // A20: the Japanese name and the extension survive, and the file imports again.
  const exported = await download;
  expect(exported.suggestedFilename()).toBe('Uses-of-掛ける.kotoba.json');
  const reimported = readPackJSON(await readFile((await exported.path())!, 'utf8'));
  expect(reimported.name).toBe('Uses of 掛ける');
  await page.screenshot({ path: info.outputPath('folder-contents-desktop.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  expect((await page.getByLabel('Search packs').boundingBox())!.width).toBeGreaterThan(330);
  expect((await pack.boundingBox())!.y).toBeLessThan(390);
  await page.screenshot({ path: info.outputPath('folder-contents-mobile.png') });
  await page.setViewportSize({ width: 1440, height: 1000 });

  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  await nav.getByRole('link', { name: 'Vocabulary' }).click();
  await page.reload();
  await nav.getByRole('link', { name: 'Packs' }).click();
  await expect(page).toHaveURL(folderUrl);
  const reopened = await page.context().newPage();
  await reopened.goto('/');
  await reopened.getByRole('link', { name: 'Packs', exact: true }).click();
  await expect(reopened).toHaveURL(folderUrl);
  await reopened.close();

  await folders.click();
  await expect(page).toHaveURL(/\/packs$/);
  await page.goBack();
  await expect(page).toHaveURL(folderUrl);
  await page.goForward();
  await unfiled.click();
  const linked = page
    .locator('.pack-card')
    .filter({ has: page.getByRole('heading', { name: 'Linked copy' }) });
  const more = linked.getByRole('button', { name: 'More actions for Linked copy' });
  await more.hover();
  await expect(page.getByRole('tooltip', { name: 'More actions' })).toBeVisible();
  await more.click();
  await page.getByRole('dialog').getByRole('button', { name: 'Move to folder' }).click();
  await expect(page.getByRole('dialog')).toContainText('Linked copy · Unfiled packs');
  await destination.selectOption({ label: 'Study library' });
  await page.getByRole('button', { name: 'Move pack' }).click();
  await expect(linked).toBeHidden();
  await folders.click();
  await expect(studyCard).toContainText('3 packs · 1 word');
  await page.getByRole('button', { name: 'Delete folder Study library' }).click();
  await confirmDialog(page);
  await expect(studyLink).toBeHidden();
  // PA-21: the word list for pack authors moved to Vocabulary → Export.
  await page.goto('/vocabulary');
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const exclusion = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export word list', exact: true }).click();
  expect((await exclusion).suggestedFilename()).toMatch(/exclusion/);
  await page.goto(folderUrl);
  await expect(page).toHaveURL(/\/packs$/);
  await nav.getByRole('link', { name: 'Home' }).click();
  await nav.getByRole('link', { name: 'Packs' }).click();
  await expect(page).toHaveURL(/\/packs$/);
  await unfiled.click();
  await expect(pack).toBeVisible();
  await expect(linked).toBeVisible();
});

test('A35: an exact repeat import keeps the existing pack and shows what linking adds', async ({
  page,
}) => {
  await page.goto('/packs');
  await page.getByRole('link', { name: 'Unfiled packs', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Import pack' });
  const importSample = async (link: boolean) => {
    await page.getByRole('button', { name: 'Import pack', exact: true }).click();
    await dialog.getByLabel('Pack import file').setInputFiles({
      name: 'sample.kotoba.json',
      mimeType: 'application/json',
      buffer: Buffer.from(text),
    });
    if (link) {
      await expect(dialog.getByText('1 Existing vocabulary', { exact: true })).toBeVisible();
      await dialog.getByRole('button', { name: 'Link all exact matches' }).click();
      await expect(dialog.getByText('No content changes.', { exact: true })).toBeVisible();
    }
    await dialog.getByRole('button', { name: 'Confirm import' }).click();
    await expect(dialog).toHaveCount(0);
  };
  await importSample(false);
  await importSample(true);
  await expect(
    page.getByText('This file was already imported here. The existing pack was kept.'),
  ).toBeVisible();
  expect(await readTable(page, 'packs')).toHaveLength(1);
});
