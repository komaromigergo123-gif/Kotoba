import { test, expect, addStarter, confirmDialog, readTable, type Page } from './fixtures';
import type { Example, Pack, Session, Word } from '../src/domain/models';
import { readFile } from 'node:fs/promises';
import type { Backup } from '../src/backup/snapshot';

/**
 * Themed confirmations (A10, D06, safeguard 4): cancellation, single activation, busy state,
 * focus, stale state, unmount and phone layout. Sync sign-out and its lock are covered in
 * mobile-sync.spec.ts.
 */

/** Counts IndexedDB deletes per object store, to prove an action ran once. */
async function countDeletes(page: Page) {
  await page.addInitScript(() => {
    const counts: Record<string, number> = {};
    (window as unknown as { deletes: Record<string, number> }).deletes = counts;
    const original = IDBObjectStore.prototype.delete;
    IDBObjectStore.prototype.delete = function (key) {
      counts[this.name] = (counts[this.name] ?? 0) + 1;
      return original.call(this, key);
    };
  });
}
const deletes = (page: Page, store: string) =>
  page.evaluate(
    (store) => (window as unknown as { deletes: Record<string, number> }).deletes[store] ?? 0,
    store,
  );

async function openPackDeletion(page: Page, name: string) {
  await page.getByRole('button', { name: `More actions for ${name}`, exact: true }).click();
  await page.getByRole('button', { name: 'Delete pack', exact: true }).click();
  const dialog = page.locator('.confirm-dialog');
  await expect(dialog).toBeVisible();
  return dialog;
}

test('a destructive confirmation cancels without changes and runs its action once', async ({
  page,
}) => {
  await countDeletes(page);
  await addStarter(page);
  await page.goto('/packs/folders');
  const name = (await page.locator('.pack-card h2').first().textContent())!.trim();
  const packs = async () => (await readTable<Pack>(page, 'packs')).map((pack) => pack.name);

  let dialog = await openPackDeletion(page, name);
  await expect(dialog.getByRole('heading')).toHaveText(`Delete pack “${name}”?`);
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  dialog = await openPackDeletion(page, name);
  // Radix starts listening for outside presses one task after the dialog mounts; a person
  // cannot click sooner, but a synthetic click under load can (V124).
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 0)));
  await page.mouse.click(4, 4);
  await expect(dialog).toHaveCount(0);
  dialog = await openPackDeletion(page, name);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  expect(await packs()).toContain(name);
  expect(await deletes(page, 'packs')).toBe(0);

  // Two activations in the same task, before React re-renders, still delete once.
  dialog = await openPackDeletion(page, name);
  await dialog
    .getByRole('button', { name: 'Delete pack' })
    .evaluate((button: HTMLButtonElement) => {
      button.click();
      button.click();
    });
  await expect(dialog).toHaveCount(0);
  await expect.poll(packs).not.toContain(name);
  expect(await deletes(page, 'packs')).toBe(1);
});

test('busy confirmations block closing and repeat until the action settles', async ({ page }) => {
  await addStarter(page);
  await page.goto('/settings?section=data');
  await page.getByRole('button', { name: 'Reset all application data', exact: true }).click();
  const dialog = page.locator('.confirm-dialog');
  const confirm = dialog.getByRole('button', { name: 'Delete everything' });
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel('Reset confirmation').fill('RESET');
  // Hold the backup lock that reset waits for, so the action stays in progress.
  await page.evaluate(() => {
    const control = window as unknown as { release?: () => void };
    void navigator.locks.request(
      'kotoba-backup',
      () => new Promise<void>((resolve) => (control.release = resolve)),
    );
  });
  await confirm.click();
  await expect(confirm).toBeDisabled();
  await expect(confirm).toHaveAttribute('aria-busy', 'true');
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  await expect(dialog.getByRole('button', { name: 'Close' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await page.mouse.click(4, 4);
  await expect(dialog).toBeVisible();
  expect((await readTable<Word>(page, 'words')).length).toBeGreaterThan(0);
  await page.evaluate(() => (window as unknown as { release: () => void }).release());
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText('Application data reset.')).toBeVisible();
  await expect.poll(async () => (await readTable<Word>(page, 'words')).length).toBe(0);
});

test('a restore in progress cannot dismiss or approve a second backup', async ({ page }) => {
  await addStarter(page);
  await page.goto('/settings?section=data');
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download full backup' }).click();
  const backup = JSON.parse(await readFile((await (await downloaded).path())!, 'utf8')) as Backup;
  const file = page.getByLabel('Restore backup file');
  const choose = (words: Word[]) =>
    file.setInputFiles({
      name: 'synthetic-restore.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ ...backup, words })),
    });
  await page.evaluate(
    () =>
      new Promise<void>((ready) => {
        void navigator.locks.request(
          'kotoba-backup',
          () =>
            new Promise<void>((release) => {
              Object.assign(window, { releaseBackup: release });
              ready();
            }),
        );
      }),
  );
  await choose(backup.words);
  const dialog = page.getByRole('dialog', { name: 'Restore this backup?' });
  const restore = dialog.getByRole('button', { name: 'Replace data & restore' });
  await restore.click();
  await expect(restore).toHaveAttribute('aria-busy', 'true');
  await choose(backup.words.slice(0, 1));
  await expect(dialog).toContainText('contains 1 words');
  await expect(restore).toBeDisabled();
  await page.evaluate(() => (window as unknown as { releaseBackup: () => void }).releaseBackup());
  await expect(restore).toBeEnabled();
  expect(await readTable(page, 'words')).toHaveLength(backup.words.length);
  await restore.click();
  await expect(dialog).toHaveCount(0);
  expect(await readTable(page, 'words')).toHaveLength(1);
});

test('non-destructive confirmations focus the action and return focus to the opener', async ({
  page,
}) => {
  await addStarter(page);
  await page.goto('/vocabulary');
  const archive = page.getByRole('button', { name: /^Archive / }).first();
  const label = (await archive.getAttribute('aria-label'))!;
  await archive.click();
  const dialog = page.locator('.confirm-dialog');
  await expect(dialog.getByRole('heading')).toHaveText(`${label}?`);
  await expect(dialog.getByRole('button', { name: 'Archive', exact: true })).toBeFocused();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: label, exact: true })).toBeFocused();
  expect((await readTable<Word>(page, 'words')).some((word) => word.archived)).toBe(false);
});

test('a stale action is re-validated and the dialog recovers from its error', async ({ page }) => {
  await addStarter(page);
  await page.goto('/vocabulary');
  await page.locator('.word-link').first().waitFor();
  const word = (await readTable<Word>(page, 'words'))[0];
  await page.evaluate(
    (example) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('kotoba');
        request.onsuccess = () => {
          const tx = request.result.transaction('examples', 'readwrite');
          tx.objectStore('examples').put(example);
          tx.oncomplete = () => {
            request.result.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    {
      id: 'synthetic-stale-example',
      japanese: '合成の例文です。',
      translation: 'A synthetic example.',
      vocabularyIds: [word.id],
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
  );
  await page.reload();
  await page.getByLabel('Search vocabulary').fill(word.japanese);
  await page.locator('.word-link').first().click();
  const details = page.getByRole('dialog', { name: 'Vocabulary details' });
  await details.getByRole('button', { name: 'Delete sentence' }).click();
  const dialog = page.locator('.confirm-dialog');
  await expect(dialog).toContainText('Historical snapshots are preserved.');
  // The sentence changes while the dialog is open.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const request = indexedDB.open('kotoba');
        request.onsuccess = () => {
          const tx = request.result.transaction('examples', 'readwrite');
          const store = tx.objectStore('examples');
          const get = store.get('synthetic-stale-example');
          get.onsuccess = () => store.put({ ...get.result, translation: 'Changed elsewhere.' });
          tx.oncomplete = () => {
            request.result.close();
            resolve();
          };
        };
      }),
  );
  await confirmDialog(page);
  await expect(page.getByText('Sentence changed. Review it again.')).toBeVisible();
  const kept = (await readTable<Example>(page, 'examples')).find(
    (example) => example.id === 'synthetic-stale-example',
  );
  expect(kept?.translation).toBe('Changed elsewhere.');
  await expect(details.getByRole('button', { name: 'Delete sentence' })).toBeEnabled();
});

test('a session finished in another tab while the dialog is open is left unchanged', async ({
  page,
  context,
}) => {
  await addStarter(page);
  await page.goto('/');
  await page
    .locator('.activity-card')
    .filter({ hasText: 'Quick practice' })
    .getByRole('button', { name: 'Start practice', exact: true })
    .click();
  await page.locator('.question-area').waitFor();
  const url = page.url();
  await page.getByRole('button', { name: 'Finish session', exact: true }).click();
  const dialog = page.locator('.confirm-dialog');
  await expect(dialog.getByRole('heading')).toHaveText('Finish this session?');
  await expect(dialog.getByRole('button', { name: 'Finish session' })).toBeFocused();

  const other = await context.newPage();
  await other.goto(url);
  await other.getByRole('button', { name: 'Finish session', exact: true }).click();
  await confirmDialog(other);
  await expect(other.getByRole('heading', { name: 'Session results' })).toBeVisible();
  const ended = (await readTable<Session>(page, 'sessions')).find((s) => s.status !== 'active')!;

  // The first tab follows the stored session: its dialog closes without running the action.
  await expect(page.getByRole('heading', { name: 'Session results' })).toBeVisible();
  await expect(dialog).toHaveCount(0);
  const after = (await readTable<Session>(page, 'sessions')).find((s) => s.id === ended.id)!;
  expect(after.status).toBe(ended.status);
  expect(after.endedAt).toBe(ended.endedAt);
});

test('leaving the page with a confirmation open discards it without running the action', async ({
  page,
}) => {
  await addStarter(page);
  await page.goto('/vocabulary');
  await page.goto('/packs/folders');
  const name = (await page.locator('.pack-card h2').first().textContent())!.trim();
  await openPackDeletion(page, name);
  await page.goBack();
  await expect(page).toHaveURL(/\/vocabulary$/);
  await expect(page.locator('.confirm-dialog')).toHaveCount(0);
  await page.goForward();
  await expect(page.locator('.pack-card').first()).toBeVisible();
  await expect(page.locator('.confirm-dialog')).toHaveCount(0);
  expect((await readTable<Pack>(page, 'packs')).map((pack) => pack.name)).toContain(name);
});

test.describe('phone', () => {
  test.use({ viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true });

  test('confirmation buttons stack full width with the action nearest the thumb (D06)', async ({
    page,
  }) => {
    await addStarter(page);
    await page.goto('/');
    await page
      .locator('.activity-card')
      .filter({ hasText: 'Quick practice' })
      .getByRole('button', { name: 'Start practice', exact: true })
      .tap();
    await page.locator('.question-area').waitFor();
    await page.getByRole('button', { name: 'Finish session', exact: true }).tap();
    const dialog = page.locator('.confirm-dialog');
    await expect(dialog).toBeVisible();
    const box = (await dialog.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(640);
    const cancel = (await dialog.getByRole('button', { name: 'Cancel' }).boundingBox())!;
    const action = (await dialog.getByRole('button', { name: 'Finish session' }).boundingBox())!;
    expect(action.y).toBeGreaterThan(cancel.y + cancel.height - 1);
    for (const button of [cancel, action]) {
      expect(button.height).toBeGreaterThanOrEqual(44);
      expect(button.width).toBeGreaterThan(box.width - 80);
    }
    await dialog.getByRole('button', { name: 'Cancel' }).tap();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('.question-area')).toBeVisible();
  });
});
