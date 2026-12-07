import { test, expect, type Page } from './fixtures';
async function starter(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Add starter collection', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Quick practice', exact: true })).toBeEnabled();
}
async function typing(page: Page, count = 1) {
  await page.getByRole('link', { name: 'Practice', exact: true }).click();
  await page.locator('details.exercise-options > summary').click();
  await page.locator('details.advanced-options > summary').click();
  for (const label of await page.locator('.config-exercise').all()) {
    const name = await label.locator('h3').textContent();
    await label.getByRole('checkbox').setChecked(name === 'Meaning recall');
  }
  await page.getByLabel('Question count').fill(String(count));
}
test.beforeEach(async ({ page }) => page.on('dialog', (d) => d.accept()));
test('legacy hint usage survives upgrade without hint UI and manual acceptance remains assisted', async ({
  page,
}) => {
  await starter(page);
  await typing(page);
  await page.getByRole('button', { name: 'Start practice', exact: true }).click();
  // Model an interrupted v0.6.1 session in this fresh test profile.
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('kotoba');
        open.onsuccess = () => {
          const database = open.result;
          const tx = database.transaction('sessions', 'readwrite');
          const store = tx.objectStore('sessions');
          const get = store.getAll();
          get.onsuccess = () => {
            const session = get.result.find((s) => s.status === 'active');
            session.hintedQuestionIds = [session.questions[session.index].id];
            store.put(session);
          };
          tx.oncomplete = () => {
            database.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
        open.onerror = () => reject(open.error);
      }),
  );
  await page.reload();
  await expect(page.locator('.hint')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Hint', exact: true })).toHaveCount(0);
  await page.getByRole('textbox', { name: 'Your answer' }).fill('a legitimate alternative');
  await page.getByRole('button', { name: 'Check answer', exact: true }).click();
  expect(
    await page.evaluate(
      () =>
        new Promise<boolean>((resolve) => {
          const open = indexedDB.open('kotoba');
          open.onsuccess = () => {
            const database = open.result;
            const get = database.transaction('attempts').objectStore('attempts').getAll();
            get.onsuccess = () => {
              resolve(get.result.some((a) => a.hint));
              database.close();
            };
          };
        }),
    ),
  ).toBe(true);
  await page.getByRole('button', { name: 'Accept manually', exact: true }).click();
  await expect(page.getByText('Accepted manually with assistance', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByText('No eligible initial checked answers')).toBeVisible();
  await expect(page.getByText('Accepted manually', { exact: true })).toBeVisible();
});
test('unlimited practice can be finished voluntarily and navigation preserves interrupted progress', async ({
  page,
}) => {
  await starter(page);
  await typing(page);
  await page.getByLabel('Unlimited · finish whenever you like').check();
  await page.getByRole('button', { name: 'Start practice', exact: true }).click();
  await page.getByRole('button', { name: 'Skip', exact: true }).click();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByRole('button', { name: 'Session options', exact: true }).click();
  await page.getByRole('button', { name: 'Finish session', exact: true }).click();
  await expect(page.getByText('No eligible initial checked answers')).toBeVisible();
  await page.getByRole('link', { name: 'Practice', exact: true }).click();
  await page.getByRole('button', { name: 'Start practice', exact: true }).click();
  await page.getByRole('link', { name: 'Vocabulary', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Vocabulary', exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Home', exact: true }).click();
  await page.getByRole('link', { name: 'Resume practice', exact: true }).click();
  await expect(page.locator('.question-area')).toBeVisible();
});
test('packs can be created, edited, assigned, and deleted without deleting words', async ({
  page,
}) => {
  await starter(page);
  await page.getByRole('link', { name: 'Packs', exact: true }).click();
  await page.getByRole('link', { name: 'Unfiled packs', exact: true }).click();
  await page.getByRole('button', { name: 'New pack', exact: true }).click();
  await page.getByLabel('Pack name').fill('My collection');
  await page
    .getByLabel('Description', { exact: true })
    .fill('Testing my own vocabulary collection');
  await page.getByRole('button', { name: 'Save pack', exact: true }).click();
  await page.getByRole('button', { name: 'More actions for My collection', exact: true }).click();
  await page.getByRole('button', { name: 'Edit pack', exact: true }).click();
  await page.getByLabel('Pack name').fill('Renamed collection');
  await page.getByRole('button', { name: 'Save pack', exact: true }).click();
  await page.getByRole('link', { name: 'Vocabulary', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Select 水', exact: true }).check();
  await page.getByLabel('Bulk pack').selectOption({ label: 'Renamed collection' });
  await page.getByRole('button', { name: 'Assign', exact: true }).click();
  await page.getByRole('link', { name: 'Packs', exact: true }).click();
  const card = page
    .locator('.pack-card')
    .filter({ has: page.getByRole('heading', { name: 'Renamed collection', exact: true }) });
  await expect(card.getByText('1 word', { exact: true })).toBeVisible();
  await page
    .getByRole('button', { name: 'More actions for Renamed collection', exact: true })
    .click();
  await page.getByRole('button', { name: 'Delete pack', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Renamed collection', exact: true })).toHaveCount(
    0,
  );
  await page.getByRole('link', { name: 'Vocabulary', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Edit 水', exact: true })).toBeVisible();
});
test('small collections keep mixed practice usable and CSV import resolves duplicates explicitly', async ({
  page,
}) => {
  await page.goto('/vocabulary');
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  const csv = 'japanese,reading,meanings\nねこ,ねこ,"[""cat""]"';
  await page
    .getByLabel('Vocabulary import file')
    .setInputFiles({ name: 'one.csv', mimeType: 'text/csv', buffer: Buffer.from(csv, 'utf8') });
  await page.getByRole('button', { name: 'Confirm import', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Edit ねこ', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await page
    .getByLabel('Vocabulary import file')
    .setInputFiles({ name: 'one.csv', mimeType: 'text/csv', buffer: Buffer.from(csv, 'utf8') });
  await expect(page.getByText('1 duplicate', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Import action row 2')).toHaveValue('skip');
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('link', { name: 'Practice', exact: true }).click();
  await page.getByRole('button', { name: 'Start practice', exact: true }).click();
  await expect(page.locator('.question-area')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Study this word', exact: true })).toBeVisible();
});
test('light theme and mobile navigation retain usable layout', async ({ page }) => {
  await starter(page);
  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  await page.getByLabel('Theme', { exact: true }).selectOption('light');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('link', { name: 'Vocabulary', exact: true }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Add word', exact: true }).click();
  await expect(page.getByLabel('Japanese written form *')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
