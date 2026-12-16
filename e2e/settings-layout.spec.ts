import {
  test,
  expect,
  addStarter,
  openPackSettings,
  readTable,
  wordsPerGroup,
  type Page,
} from './fixtures';

/** Applies a settings change and waits until it is stored before the caller reloads. */
async function persist(page: Page, change: () => Promise<unknown>, table = 'settings') {
  const stored = async () => JSON.stringify(await readTable(page, table));
  const before = await stored();
  await change();
  await expect.poll(stored).not.toBe(before);
}

const sections = [
  'Appearance',
  'Study preferences',
  'Audio',
  'Keyboard',
  'Data & backups',
  'Account',
  'About Kotoba',
];
async function contained(page: Page) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
  ).toBeLessThanOrEqual(1);
  // v0.16.0 (D32), v0.16.1: only the owner-requested full-width section disclosures.
  await expect(page.locator('details:not(.section-disclosure)')).toHaveCount(0);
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
        await expect(page.getByText(/^Version \d+\.\d+\.\d+$/)).toHaveCount(0);
      }
      if (name === 'About Kotoba') {
        await expect(page.getByText(/^Version \d+\.\d+\.\d+$/)).toBeVisible();
        await expect(page.getByRole('button', { name: 'Check for updates' })).toBeVisible();
        await expect(page.getByRole('button', { name: 'Apply available update' })).toHaveCount(0);
        await expect(page.getByLabel('Theme', { exact: true })).toHaveCount(0);
      }
      if (
        width === 1920 ||
        (width === 1280 && name === 'Data & backups') ||
        (width === 2560 && name === 'Study preferences') ||
        (width === 390 && ['Appearance', 'About Kotoba'].includes(name))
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
  await nav.getByRole('button', { name: 'Study preferences', exact: true }).click();
  await persist(page, () =>
    page.getByLabel('Word readings', { exact: true }).selectOption('hidden'),
  );
  await page.reload();
  await expect(page.getByLabel('Word readings', { exact: true })).toHaveValue('hidden');
  // Pack settings open from the pack's Manage pack (PD-07, v0.16.1).
  const packId = (await page.evaluate(
    () =>
      new Promise((resolve) => {
        const request = indexedDB.open('kotoba');
        request.onsuccess = () => {
          const all = request.result.transaction('packs').objectStore('packs').getAll();
          all.onsuccess = () => resolve(all.result[0].id);
        };
      }),
  )) as string;
  const dialog = await openPackSettings(page, packId);
  await persist(page, () => wordsPerGroup(dialog, 15).click(), 'packLearning');
  await page.reload();
  await page.getByRole('button', { name: /^Manage / }).click();
  await page.getByRole('button', { name: 'Pack settings', exact: true }).click();
  await expect(
    wordsPerGroup(page.getByRole('dialog', { name: 'Pack settings' }), 15),
  ).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await page.goto('/settings?section=learning');
  await page.screenshot({ path: info.outputPath('learning-mobile-light.png'), fullPage: true });
  await nav.getByRole('button', { name: 'Audio', exact: true }).click();
  await persist(page, () =>
    page.getByLabel('Japanese voice', { exact: true }).selectOption('ja-JP-KeitaNeural'),
  );
  await page.reload();
  await expect(page.getByLabel('Japanese voice', { exact: true })).toHaveValue('ja-JP-KeitaNeural');
  await nav.getByRole('button', { name: 'Data & backups', exact: true }).click();
  await page.getByRole('button', { name: 'Reset all application data', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Reset all data', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download backup', exact: true }).click();
  expect((await download).suggestedFilename()).toMatch(/^kotoba-backup.*json$/);
  expect(errors).toEqual([]);
});

test('Overview holds one Word readiness list with a group filter (PD-11)', async ({
  page,
}, info) => {
  await addStarter(page);
  // v0.16.0 (PD-11): one Word readiness list in Overview with a group filter replaces the
  // separate pack and group dialogs.
  await page.getByRole('button', { name: 'Start learning', exact: true }).first().click();
  await page.getByRole('button', { name: 'Save & exit', exact: true }).click();
  await page.getByRole('link', { name: 'Overview', exact: true }).first().click();
  await expect(page.getByRole('heading', { name: 'Word readiness' })).toBeVisible();
  await expect(page.locator('.preparation-list > li').first()).toContainText(/水\s*water\s*0%/);
  await page.locator('.group-row').first().click();
  await expect(page.locator('.preparation-list > li')).toHaveCount(10);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await contained(page);
  void info;
  // The Statistics "Other evidence" dialog was retired by owner decision (A22 in STABILIZATION.md).
});
