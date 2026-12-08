import { test, expect, addStarter, captureDialog, readTable, type Page } from './fixtures';

/** Applies a settings change and waits until it is stored before the caller reloads. */
async function persist(page: Page, change: () => Promise<unknown>, table = 'settings') {
  const stored = async () => JSON.stringify(await readTable(page, table));
  const before = await stored();
  await change();
  await expect.poll(stored).not.toBe(before);
}

const sections = [
  'Appearance',
  'Learning',
  'Audio',
  'Keyboard',
  'Data & backups',
  'Account',
  'Application',
];
async function contained(page: Page) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
  ).toBeLessThanOrEqual(1);
  await expect(page.locator('details, summary')).toHaveCount(0);
}

test('settings categories stay readable on desktop and mobile and preserve preferences', async ({
  page,
}, info) => {
  test.setTimeout(120000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await addStarter(page);
  await page.goto('/settings');
  const nav = page.getByRole('navigation', { name: 'Settings sections' });
  for (const width of [1280, 1920, 2560, 390]) {
    await page.setViewportSize({
      width,
      height: width === 1280 ? 720 : width === 2560 ? 1440 : width === 390 ? 844 : 1080,
    });
    for (const name of sections) {
      await nav.getByRole('button', { name, exact: true }).click();
      await expect(nav.getByRole('button', { name, exact: true })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await contained(page);
      if (name === 'Appearance') {
        await expect(page.getByRole('button', { name: 'Check for updates' })).toHaveCount(0);
        await expect(page.getByText(/^Kotoba v\d+\.\d+\.\d+$/)).toHaveCount(0);
      }
      if (name === 'Application') {
        await expect(page.getByText(/^Kotoba v\d+\.\d+\.\d+$/)).toBeVisible();
        await expect(page.getByRole('button', { name: 'Check for updates' })).toBeVisible();
        await expect(page.getByRole('button', { name: 'Apply available update' })).toHaveCount(0);
        await expect(page.getByLabel('Theme', { exact: true })).toHaveCount(0);
      }
      if (
        width === 1920 ||
        (width === 1280 && name === 'Data & backups') ||
        (width === 2560 && name === 'Learning') ||
        (width === 390 && ['Appearance', 'Application'].includes(name))
      ) {
        await page.screenshot({
          path: info.outputPath(`${name.replaceAll(/[^a-z]/gi, '')}-${width}.png`),
          fullPage: true,
        });
      }
    }
  }
  await nav.getByRole('button', { name: 'Appearance', exact: true }).click();
  await persist(page, () => page.getByLabel('Theme', { exact: true }).selectOption('light'));
  await page.reload();
  await expect(page.getByLabel('Theme', { exact: true })).toHaveValue('light');
  await nav.getByRole('button', { name: 'Learning', exact: true }).click();
  await persist(page, () => page.getByLabel('Session length', { exact: true }).fill('13'));
  await persist(page, () =>
    page.getByLabel('Practice objective', { exact: true }).selectOption('production'),
  );
  await persist(
    page,
    () => page.getByLabel('Words per group', { exact: true }).selectOption('15'),
    'packLearning',
  );
  await persist(page, () =>
    page.getByLabel('Reading display', { exact: true }).selectOption('hidden'),
  );
  await page.reload();
  await expect(page.getByLabel('Session length', { exact: true })).toHaveValue('13');
  await expect(page.getByLabel('Words per group', { exact: true })).toHaveValue('15');
  await expect(page.getByLabel('Practice objective', { exact: true })).toHaveValue('production');
  await page.screenshot({ path: info.outputPath('learning-mobile-light.png'), fullPage: true });
  await nav.getByRole('button', { name: 'Audio', exact: true }).click();
  await persist(page, () =>
    page.getByLabel('Neural Japanese voice', { exact: true }).selectOption('ja-JP-KeitaNeural'),
  );
  await page.reload();
  await expect(page.getByLabel('Neural Japanese voice', { exact: true })).toHaveValue(
    'ja-JP-KeitaNeural',
  );
  await nav.getByRole('button', { name: 'Data & backups', exact: true }).click();
  await page.getByRole('button', { name: 'Import format', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('Required: japanese, reading, meanings');
  await contained(page);
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'Reset all application data', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Delete everything', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download full backup', exact: true }).click();
  expect((await download).suggestedFilename()).toMatch(/^kotoba-backup.*json$/);
  expect(errors).toEqual([]);
});

test('pack preparation and evidence dialogs replace disclosures without changing learning', async ({
  page,
}, info) => {
  await addStarter(page);
  await page.goto('/packs/folders');
  await page
    .locator('.pack-card')
    .first()
    .getByRole('button', { name: /More actions for/ })
    .click();
  await page.getByRole('button', { name: 'Word preparation', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Word preparation' })).toContainText(
    /水\s*water\s*0%/,
  );
  await contained(page);
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'Start learning', exact: true }).first().click();
  await page.getByRole('button', { name: 'Save & exit', exact: true }).click();
  await page.getByRole('link', { name: 'Overview', exact: true }).first().click();
  await expect(page.getByRole('heading', { name: 'Vocabulary groups' })).toBeVisible();
  // Group vocabulary renders only inside its dialog.
  await expect(page.locator('main li')).toHaveCount(0);
  await page.getByRole('button', { name: 'View words', exact: true }).click();
  await expect(page.getByRole('dialog').locator('li')).toHaveCount(10);
  await captureDialog(page, 'Group 1 vocabulary', 'group-vocabulary', info);
  const lastWord = page.getByRole('dialog').locator('li').last();
  await lastWord.scrollIntoViewIfNeeded();
  await expect(lastWord).toBeInViewport();
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();
  // The Statistics "Other evidence" dialog was retired by owner decision (A22 in STABILIZATION.md).
});
