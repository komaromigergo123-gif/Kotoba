import {
  expect,
  captureDialog,
  confirmDialog,
  test,
  type Page,
  openExercisePreferences,
} from './fixtures';
import Papa from 'papaparse';
import { readFile } from 'node:fs/promises';
import type { Word, Session, Attempt, Example } from '../src/domain/models';
import type { Backup } from '../src/backup/snapshot';
import { externalContextWorkbook, prefixedWorkbook } from '../src/transfer/workbook-fixtures';

async function readTable<T>(page: Page, store: string): Promise<T[]> {
  return page.evaluate(
    (name) =>
      new Promise<T[]>((resolve, reject) => {
        const request = indexedDB.open('kotoba');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const connection = request.result;
          const tx = connection.transaction(name);
          const get = tx.objectStore(name).getAll();
          get.onsuccess = () => resolve(get.result);
          get.onerror = () => reject(get.error);
          tx.oncomplete = () => connection.close();
        };
      }),
    store,
  );
}
const seedRow = (i: number, id = `existing-${i}`) => ({
  id,
  japanese: `試験語${i}`,
  reading: `しけんご${i}`,
  meanings: JSON.stringify([`original meaning ${i}`]),
  packs: '["Original pack"]',
});
async function openImport(page: Page, buffer: Buffer, name: string) {
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await page.getByLabel('Import file').setInputFiles({
    name,
    buffer,
    mimeType: name.endsWith('.xlsx')
      ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      : 'text/csv',
  });
}
async function importCsv(page: Page, rows: ReturnType<typeof seedRow>[]) {
  await openImport(page, Buffer.from(Papa.unparse(rows), 'utf8'), 'synthetic-seed.csv');
  await page.getByRole('button', { name: 'Confirm import', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}
test('220-row contextual workbook: bulk overwrite, archived restore, ambiguous resolution, individual override and history preservation', async ({
  page,
}, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await page.goto('/vocabulary');
  await importCsv(page, [seedRow(0)]);
  await page.getByRole('link', { name: 'Practice', exact: true }).click();
  await page.locator('.activity-card').filter({ hasText: 'Custom practice' }).click();
  const setup = page.getByRole('dialog', { name: 'Custom practice' });
  await openExercisePreferences(setup);
  // Adaptive choice sits beside the Exercises group since v0.16.0; this case uses fixed exercises.
  await setup.getByLabel('Choose exercises adaptively').uncheck();
  for (const option of await setup
    .getByRole('group', { name: 'Exercises' })
    .getByRole('checkbox')
    .all())
    if (await option.isChecked()) await option.uncheck();
  await setup.getByLabel('Type the meaning', { exact: true }).check();
  await setup.getByLabel('Question count').fill('1');
  await setup.getByRole('button', { name: 'Start practice', exact: true }).click();
  await page.getByRole('textbox', { name: 'Your answer' }).fill('original meaning 0');
  await page.getByRole('button', { name: 'Check answer', exact: true }).click();
  await page.getByRole('button', { name: 'Finish session', exact: true }).click();
  await confirmDialog(page);
  const history = await readTable<Attempt>(page, 'attempts');
  expect(history).toHaveLength(1);
  const session = (await readTable<Session>(page, 'sessions'))[0];
  await page.getByRole('link', { name: 'Vocabulary', exact: true }).click();
  await page.getByRole('button', { name: 'Archive 試験語0', exact: true }).click();
  await confirmDialog(page);
  const more = Array.from({ length: 9 }, (_, i) => seedRow(i + 1));
  more.push({ ...seedRow(1, 'existing-alternative'), meanings: '["separate sense"]' });
  await importCsv(page, more);
  const bytes = Buffer.from(await prefixedWorkbook(await externalContextWorkbook()));
  await openImport(page, bytes, 'synthetic-context-220-prefixed.xlsx');
  await expect(page.getByText('210 new', { exact: true })).toBeVisible();
  await expect(page.getByText('10 duplicate', { exact: true })).toBeVisible();
  await expect(page.getByText(/1 unresolved duplicates remaining/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Confirm import', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Overwrite all duplicates', exact: true }).click();
  await expect(
    page.getByText('Overwrite will restore this entry to active vocabulary.', { exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel('Resolve duplicate row 2').locator('option:checked')).toContainText(
    'Archived',
  );
  await page.getByLabel('Filter import rows').selectOption('unresolved');
  await expect(page.locator('.import-preview tbody tr')).toHaveCount(1);
  await expect(page.getByLabel('Resolve duplicate row 3')).toHaveValue('');
  await page.getByLabel('Resolve duplicate row 3').selectOption('existing-1');
  await expect(page.locator('.import-preview tbody tr')).toHaveCount(0);
  await page.getByLabel('Filter import rows').selectOption('duplicates');
  await expect(page.locator('.import-preview tbody tr')).toHaveCount(10);
  await page.getByLabel('Import action row 4').selectOption('skip');
  await expect(page.getByText(/Planned: 210 create · 9 overwrite · 1 skip/)).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('bulk-import-desktop.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('bulk-import-mobile.png'), fullPage: true });
  await page.getByRole('button', { name: 'Confirm import', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const words = await readTable<Word>(page, 'words');
  expect(words).toHaveLength(221);
  expect(words.find((w) => w.id === 'existing-0')).toMatchObject({
    archived: false,
    meanings: ['synthetic meaning 0'],
  });
  expect(words.find((w) => w.id === 'existing-0')!.packIds).toHaveLength(2);
  expect(words.find((w) => w.id === 'existing-2')!.meanings).toEqual(['original meaning 2']);
  expect(await readTable<Attempt>(page, 'attempts')).toEqual(history);
  expect((await readTable<Session>(page, 'sessions'))[0].questions).toEqual(session.questions);
  const examples = await readTable<Example>(page, 'examples');
  expect(examples).toHaveLength(220);
  for (let i = 0; i < 10; i++) {
    expect(examples.find((e) => e.id === `sentence-${i}`)!.targetVocabularyId).toBe(
      `existing-${i}`,
    );
    expect(examples.find((e) => e.id === `sentence-${i}`)!.vocabularyIds).toEqual([
      `existing-${i}`,
    ]);
  }
  await page.getByRole('link', { name: 'Packs', exact: true }).click();
  const card = page
    .locator('.pack-card')
    .filter({ has: page.getByRole('heading', { name: 'Synthetic contextual pack', exact: true }) });
  await expect(card.getByText('219 words', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Vocabulary', exact: true }).click();
  await page.getByLabel('Search vocabulary').fill('synthetic meaning 0');
  await page.getByRole('button', { name: 'Archive 試験語0', exact: true }).click();
  await confirmDialog(page);
  await page.getByRole('button', { name: 'Show archived', exact: true }).click();
  await page.getByRole('button', { name: 'Permanently delete 試験語0', exact: true }).click();
  await expect(page.locator('.confirm-dialog')).toContainText(
    'All recorded attempts and historical session/question snapshots',
  );
  await confirmDialog(page);
  await expect(page.locator('.word-link')).toHaveCount(0);
  expect(await readTable<Attempt>(page, 'attempts')).toEqual(history);
  expect((await readTable<Session>(page, 'sessions'))[0].deletedVocabularyIds).toContain(
    'existing-0',
  );
  expect(await readTable<Word>(page, 'words')).toHaveLength(220);
  expect(await readTable<Example>(page, 'examples')).toHaveLength(219);
  await page.goto('/settings?section=data');
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download backup', exact: true }).click();
  const backupBytes = await readFile((await (await downloadPromise).path())!);
  await page.getByLabel('Restore backup file').setInputFiles({
    name: 'synthetic-history.json',
    buffer: backupBytes,
    mimeType: 'application/json',
  });
  await captureDialog(page, 'Restore this backup?', 'restore-backup', testInfo);
  await page.getByRole('button', { name: 'Replace data & restore', exact: true }).click();
  await expect(page.getByText('Backup restored.', { exact: true })).toBeVisible();
  expect(await readTable<Attempt>(page, 'attempts')).toEqual(history);
  expect((await readTable<Session>(page, 'sessions'))[0].questions).toEqual(session.questions);
  // A32: downloads are compact; earlier indented backups still restore identically.
  expect(backupBytes.includes(0x0a)).toBe(false);
  await page.getByLabel('Restore backup file').setInputFiles({
    name: 'synthetic-history-indented.json',
    buffer: Buffer.from(JSON.stringify(JSON.parse(backupBytes.toString('utf8')), null, 2)),
    mimeType: 'application/json',
  });
  await page.getByRole('button', { name: 'Replace data & restore', exact: true }).click();
  await expect(page.getByText('Backup restored.', { exact: true })).toHaveCount(1);
  expect(await readTable<Attempt>(page, 'attempts')).toEqual(history);
  expect((await readTable<Session>(page, 'sessions'))[0].questions).toEqual(session.questions);
  expect(errors).toEqual([]);
});

test('bulk skip preserves archived vocabulary while importing mapped sentences; bulk restore and permanent deletion survive backup restore', async ({
  page,
}, testInfo) => {
  await page.goto('/vocabulary');
  await importCsv(page, [seedRow(0), seedRow(1)]);
  await page.getByLabel('Select all visible').check();
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('button', { name: 'Archive selected', exact: true }).click();
  await confirmDialog(page);
  const before = await readTable<Word>(page, 'words');
  await openImport(
    page,
    Buffer.from(await externalContextWorkbook()),
    'synthetic-context-220.xlsx',
  );
  await page.getByRole('button', { name: 'Skip all duplicates', exact: true }).click();
  await expect(page.getByText(/Entry stays archived/)).toHaveCount(2);
  await page.getByRole('button', { name: 'Confirm import', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const after = await readTable<Word>(page, 'words');
  for (const word of before) expect(after.find((w) => w.id === word.id)).toEqual(word);
  expect(await readTable<Example>(page, 'examples')).toHaveLength(220);
  await page.getByRole('button', { name: 'Show archived', exact: true }).click();
  await page.getByLabel('Select all visible').check();
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('button', { name: 'Restore selected', exact: true }).click();
  await page.getByRole('button', { name: 'Show archived', exact: true }).click();
  await page.getByLabel('Search vocabulary').fill('original meaning');
  await expect(page.locator('.word-link')).toHaveCount(2);
  await page.getByLabel('Select all visible').check();
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('button', { name: 'Permanently delete selected', exact: true }).click();
  await confirmDialog(page);
  await expect(page.locator('.word-link')).toHaveCount(0);
  expect(await readTable<Word>(page, 'words')).toHaveLength(218);
  expect(await readTable<Example>(page, 'examples')).toHaveLength(218);
  await page.goto('/settings?section=data');
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download backup', exact: true }).click();
  const download = await downloadPromise;
  const backupBytes = await readFile((await download.path())!);
  const backup = JSON.parse(backupBytes.toString('utf8')) as Backup;
  expect(backup.version).toBe(16);
  await page.getByLabel('Restore backup file').setInputFiles({
    name: 'synthetic-backup.json',
    mimeType: 'application/json',
    buffer: backupBytes,
  });
  await page.getByRole('button', { name: 'Replace data & restore', exact: true }).click();
  await expect(page.getByText('Backup restored.', { exact: true })).toBeVisible();
  expect(await readTable<Word>(page, 'words')).toHaveLength(218);
  await page.getByRole('link', { name: 'Vocabulary', exact: true }).click();
  await expect(
    page.locator('.library-summary').getByText('218 words', { exact: true }),
  ).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('deletion-statistics.png'), fullPage: true });
});

test('ambiguous duplicates can all become separate entries without choosing an existing candidate', async ({
  page,
}) => {
  await page.goto('/vocabulary');
  await importCsv(page, [
    seedRow(0),
    { ...seedRow(0, 'separate-sense'), meanings: '["another sense"]' },
  ]);
  await openImport(page, Buffer.from(await externalContextWorkbook(1)), 'synthetic-one.xlsx');
  await expect(page.getByText(/1 unresolved duplicates remaining/)).toBeVisible();
  await page
    .getByRole('button', { name: 'Create separate entries for all duplicates', exact: true })
    .click();
  await expect(page.getByText(/0 unresolved duplicates remaining/)).toBeVisible();
  await page.getByRole('button', { name: 'Confirm import', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await readTable<Word>(page, 'words')).toHaveLength(3);
  const target = (await readTable<Example>(page, 'examples'))[0].targetVocabularyId;
  expect(target).not.toBe('existing-0');
  expect(target).not.toBe('separate-sense');
  expect((await readTable<Word>(page, 'words')).some((w) => w.id === target)).toBe(true);
});

test('A34: a preview applied after a later edit is refreshed for confirmation instead of overwriting', async ({
  page,
}) => {
  await page.goto('/vocabulary');
  await importCsv(page, [seedRow(0)]);
  await openImport(
    page,
    Buffer.from(Papa.unparse([{ ...seedRow(0), notes: 'from file' }]), 'utf8'),
    'synthetic-overwrite.csv',
  );
  await expect(page.getByText(/1 overwrite/)).toBeVisible();
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('kotoba');
        request.onsuccess = () => {
          const tx = request.result.transaction('words', 'readwrite');
          const store = tx.objectStore('words');
          const get = store.get('existing-0');
          get.onsuccess = () =>
            store.put({
              ...get.result,
              notes: 'edited later',
              updatedAt: new Date().toISOString(),
            });
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        };
      }),
  );
  await page.getByRole('button', { name: 'Confirm import', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('The library changed after this preview');
  await expect(page.getByText('Changed since preview. Review this row.')).toBeVisible();
  expect((await readTable<Word>(page, 'words'))[0].notes).toBe('edited later');
  await page.getByRole('button', { name: 'Confirm import', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect((await readTable<Word>(page, 'words'))[0].notes).toBe('from file');
});
