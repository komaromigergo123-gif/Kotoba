import { mkdirSync, readFileSync } from 'node:fs';
import type { Browser } from '@playwright/test';
import {
  confirmDialog,
  expect,
  mockAudio,
  readTable,
  test,
  type BrowserContext,
  type Page,
} from './fixtures';
import { fakeCloud, syncUnavailable, type Cloud } from './cloud-fixture';

// v0.17.0 (issue #22, decisions 39–47 and 82). Synthetic data and an in-memory account only.
const shots = 'artifacts/v0170-sync';
mkdirSync(shots, { recursive: true });
const phoneSize = { width: 390, height: 844 };

/** Writes rows directly, as a stand-in for edits made before; the app sees them as committed. */
const write = (page: Page, table: string, rows: object[], remove: string[] = []) =>
  page.evaluate(
    ({ table, rows, remove }) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('kotoba');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const tx = open.result.transaction(table, 'readwrite');
          for (const row of rows) tx.objectStore(table).put(row);
          for (const id of remove) tx.objectStore(table).delete(id);
          tx.oncomplete = () => {
            open.result.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    { table, rows, remove },
  );
type WordRow = { id: string; notes: string; tags: string[]; source: string };
const word = (id: string, japanese: string, meaning: string) => ({
  id,
  japanese,
  reading: japanese,
  readings: [],
  meanings: [meaning],
  acceptedJapanese: [],
  notes: '',
  source: '',
  tags: [],
  packIds: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  archived: false,
});
const library = [word('w1', 'みず', 'water'), word('w2', 'ひ', 'fire'), word('w3', 'き', 'tree')];
const edit = async (page: Page, id: string, change: Partial<WordRow>) => {
  const row = (await readTable<WordRow>(page, 'words')).find((w) => w.id === id)!;
  await write(page, 'words', [{ ...row, ...change, updatedAt: new Date().toISOString() }]);
};
const field = async (page: Page, id: string, name: keyof WordRow) =>
  (await readTable<WordRow>(page, 'words')).find((w) => w.id === id)?.[name];
const status = (page: Page) => page.locator('.account-status [data-sync-phase]');
const account = async (page: Page) => {
  await page.goto('/settings?section=account');
  await expect(page.getByRole('heading', { name: 'Account', exact: true }).first()).toBeVisible();
};
const syncNow = async (page: Page) => {
  await page.getByRole('button', { name: 'Sync now', exact: true }).click();
};
const shoot = async (page: Page, name: string) => {
  for (const theme of ['dark', 'light']) {
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
    await page.screenshot({
      path: `${shots}/${name}-${theme}.png`,
      fullPage: true,
      animations: 'disabled',
    });
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThan(
    1,
  );
};
/** A desktop and a phone connected to one account that holds the synthetic library. */
async function devices(browser: Browser) {
  const cloud: Cloud = { remote: null };
  const contexts: BrowserContext[] = [
    await browser.newContext(),
    await browser.newContext({ viewport: phoneSize, isMobile: true, hasTouch: true }),
  ];
  for (const context of contexts) {
    await mockAudio(context);
    await fakeCloud(context, cloud);
  }
  const [pc, phone] = await Promise.all(contexts.map((context) => context.newPage()));
  await pc.goto('/');
  await expect(pc.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
  await write(pc, 'words', library);
  await account(pc);
  const unavailable = await syncUnavailable(pc);
  if (!unavailable) {
    await pc.getByRole('button', { name: 'Upload this device’s library', exact: true }).click();
    await confirmDialog(pc);
    await expect.poll(() => cloud.remote?.revision).toBe(1);
    await account(phone);
    await phone.getByRole('button', { name: 'Connect this device', exact: true }).click();
    await expect(status(phone)).toHaveText('Up to date');
  }
  return {
    cloud,
    contexts,
    pc,
    phone,
    unavailable,
    close: () => Promise.all(contexts.map((c) => c.close())),
  };
}

test('unrelated work on two devices combines without a conflict, and theme stays on each device (39, 40)', async ({
  browser,
}) => {
  const { cloud, contexts, pc, phone, unavailable, close } = await devices(browser);
  try {
    test.skip(unavailable, 'Requires the documented synthetic Supabase build configuration.');
    await phone.goto('/settings?section=appearance');
    await phone.getByLabel('Theme', { exact: true }).selectOption('light');
    await account(phone);
    await syncNow(phone);
    await expect(status(phone)).toHaveText('Up to date');
    expect(cloud.remote!.revision).toBe(1);

    await contexts[1].setOffline(true);
    await edit(phone, 'w1', { tags: ['phone'] });
    await edit(phone, 'w2', { notes: 'From the phone' });
    await edit(pc, 'w1', { notes: 'From the desktop' });
    await syncNow(pc);
    await expect.poll(() => cloud.remote!.revision).toBe(2);
    await contexts[1].setOffline(false);
    await phone.reload();
    await expect.poll(() => cloud.remote!.revision).toBe(3);
    await expect(status(phone)).toHaveText('Up to date');
    await expect(phone.locator('.sync-attention')).toHaveCount(0);
    await syncNow(pc);
    for (const page of [pc, phone]) {
      await expect.poll(() => field(page, 'w1', 'notes')).toBe('From the desktop');
      await expect.poll(() => field(page, 'w1', 'tags')).toEqual(['phone']);
      await expect.poll(() => field(page, 'w2', 'notes')).toBe('From the phone');
    }
    await expect(pc.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(phone.locator('html')).toHaveAttribute('data-theme', 'light');
  } finally {
    await close();
  }
});

test('a field changed on both devices shows both values and combines after a choice (41)', async ({
  browser,
}) => {
  const { cloud, pc, phone, unavailable, close } = await devices(browser);
  try {
    test.skip(unavailable, 'Requires the documented synthetic Supabase build configuration.');
    await edit(pc, 'w1', { notes: 'Desktop note', source: 'Book' });
    await write(pc, 'words', [], ['w3']);
    await syncNow(pc);
    await expect.poll(() => cloud.remote!.revision).toBe(2);
    await edit(phone, 'w1', { notes: 'Phone note', tags: ['phone'] });
    await edit(phone, 'w3', { notes: 'Edited on the phone' });
    await syncNow(phone);
    await expect(status(phone)).toHaveAttribute('data-sync-phase', 'conflict');
    const differences = phone.locator('.sync-differences > li');
    await expect(differences).toHaveCount(2);
    const note = differences.filter({ hasText: 'Desktop note' });
    await expect(note).toContainText('Phone note');
    await expect(differences.filter({ hasText: 'Deleted' })).toContainText('Your account');
    const combine = phone.getByRole('button', { name: 'Combine changes', exact: true });
    // Nothing is preselected, and nothing changed yet.
    await expect(phone.locator('.sync-differences input:checked')).toHaveCount(0);
    await expect(combine).toBeDisabled();
    expect(await field(phone, 'w1', 'notes')).toBe('Phone note');
    for (const label of await differences.locator('label').all())
      expect((await label.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await shoot(phone, 'conflict-phone');
    await note.getByText('Your account').click();
    await expect(combine).toBeDisabled();
    await differences.filter({ hasText: 'Deleted' }).getByText('This device').click();
    await combine.click();
    await expect(status(phone)).toHaveText('Up to date');
    await syncNow(pc);
    for (const page of [pc, phone]) {
      await expect.poll(() => field(page, 'w1', 'notes')).toBe('Desktop note');
      await expect.poll(() => field(page, 'w1', 'tags')).toEqual(['phone']);
      await expect.poll(() => field(page, 'w1', 'source')).toBe('Book');
      await expect.poll(() => field(page, 'w3', 'notes')).toBe('Edited on the phone');
    }
  } finally {
    await close();
  }
});

test('Reset everywhere is separate from removing this device and needs its own words (44–46)', async ({
  browser,
}) => {
  const { cloud, contexts, pc, phone, unavailable, close } = await devices(browser);
  try {
    test.skip(unavailable, 'Requires the documented synthetic Supabase build configuration.');
    await expect(phone.getByText('opens offline here')).toBeVisible();
    // An answer that only exists here blocks signing out while offline.
    await edit(phone, 'w1', { notes: 'Not uploaded' });
    await contexts[1].setOffline(true);
    await phone.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(phone.getByText('signing out would lose them')).toBeVisible();
    expect(await field(phone, 'w1', 'notes')).toBe('Not uploaded');
    await contexts[1].setOffline(false);

    await phone.goto('/settings?section=data');
    await expect(phone.locator('.reset-row strong')).toHaveText([
      'Remove from this device',
      'Reset everywhere',
    ]);
    await shoot(phone, 'reset-rows-phone');
    await phone.evaluate(() => {
      sessionStorage.setItem('kotoba.practiceOrigin.x', '/');
      localStorage.setItem('kotoba.voiceVolume', '40');
    });
    await phone.getByRole('button', { name: 'Remove from this device', exact: true }).click();
    const dialog = phone.getByRole('dialog', { name: 'Remove Kotoba’s data from this device?' });
    await expect(dialog).toContainText('stay in your account');
    await shoot(phone, 'remove-device-phone');
    // Removing the library reloads the page on purpose: read it once the new page has loaded.
    const reloaded = phone.waitForEvent('load');
    await confirmDialog(phone, 'Remove from this device');
    await reloaded;
    await expect.poll(async () => (await readTable(phone, 'words')).length).toBe(0);
    expect(cloud.remote!.snapshot.words).toHaveLength(3);
    expect(cloud.remote!.snapshot.words.find((w) => w.id === 'w1')!.notes).toBe('Not uploaded');
    // Signing back into the same account recovers everything.
    await account(phone);
    await phone.getByRole('button', { name: 'Connect this device', exact: true }).click();
    await expect.poll(() => field(phone, 'w1', 'notes')).toBe('Not uploaded');
    expect(await phone.evaluate(() => localStorage.getItem('kotoba.voiceVolume'))).toBe('40');
    expect(
      await phone.evaluate(() => sessionStorage.getItem('kotoba.practiceOrigin.x')),
    ).toBeNull();

    await pc.goto('/settings?section=data');
    await pc.getByRole('button', { name: 'Reset everywhere', exact: true }).click();
    const reset = pc.getByRole('dialog', { name: 'Reset Kotoba everywhere?' });
    const confirm = reset.getByRole('button', { name: 'Reset everywhere' });
    await reset.getByLabel('Reset confirmation').fill('RESET');
    await expect(confirm).toBeDisabled();
    await shoot(pc, 'reset-everywhere-desktop');
    await reset.getByLabel('Reset confirmation').fill('RESET EVERYWHERE');
    await confirm.click();
    await expect(pc.getByText('Kotoba was reset everywhere.')).toBeVisible();
    expect(cloud.remote!.snapshot.words).toHaveLength(0);
    await syncNow(phone);
    await expect.poll(async () => (await readTable(phone, 'words')).length).toBe(0);
  } finally {
    await close();
  }
});

test('a restore shows its changes, keeps a copy and can be taken back (43)', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
  await write(page, 'words', library.slice(0, 1));
  await page.goto('/settings?section=data');
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download backup', exact: true }).first().click();
  const file = readFileSync((await (await downloading).path())!);
  await write(page, 'words', library);
  await page
    .getByLabel('Restore backup file')
    .setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: file });
  const dialog = page.getByRole('dialog', { name: 'Restore this backup?' });
  await expect(dialog.locator('tbody tr').first()).toHaveText('Words31');
  await expect(dialog).toContainText('2 words on this device are not in this backup.');
  await expect(dialog).toContainText('Only this device changes.');
  await shoot(page, 'restore-desktop');
  await page.setViewportSize({ width: 320, height: 568 });
  await shoot(page, 'restore-320');
  await page.setViewportSize({ width: 1440, height: 1000 });
  await confirmDialog(page, 'Replace data & restore');
  await expect.poll(async () => (await readTable(page, 'words')).length).toBe(1);
  await page.getByRole('button', { name: /Manage saved backups/ }).click();
  const saved = page.getByRole('dialog', { name: 'Saved backups' });
  await expect(saved).toContainText('Before the last restore');
  await expect(saved).toContainText('3 words');
  await shoot(page, 'saved-rollback-desktop');
  await saved.getByRole('button', { name: 'Go back to this library' }).click();
  await confirmDialog(page, 'Replace data & restore');
  await expect.poll(async () => (await readTable(page, 'words')).length).toBe(3);
});

test('an outdated tab refuses to save and explains how to continue (47)', async ({ page }) => {
  await page.goto('/settings?section=appearance');
  await expect(page.getByLabel('Theme', { exact: true })).toBeVisible();
  await expect(page.locator('.outdated-tab')).toHaveCount(0);
  // Another tab opens the same library with a later version of Kotoba.
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const probe = indexedDB.open('kotoba');
        probe.onsuccess = () => {
          const version = probe.result.version;
          probe.result.close();
          const upgrade = indexedDB.open('kotoba', version + 10);
          upgrade.onsuccess = () => {
            upgrade.result.close();
            resolve();
          };
          upgrade.onerror = () => reject(upgrade.error);
        };
      }),
  );
  const notice = page.getByRole('alert').filter({ hasText: 'updated in another tab' });
  await expect(notice).toBeVisible();
  await page.getByLabel('Theme', { exact: true }).selectOption('light');
  await expect(page.locator('.toast')).toContainText('Nothing was changed');
  expect((await readTable<{ theme: string }>(page, 'settings'))[0].theme).toBe('dark');
  await page.setViewportSize({ width: 360, height: 640 });
  await shoot(page, 'outdated-360');
  await expect(notice.getByRole('button', { name: 'Reload this tab' })).toBeVisible();
});

test('a failure after launch is reported inside the open page, never over it (47)', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
  await page.evaluate(() => {
    window.dispatchEvent(
      new ErrorEvent('error', { message: 'ResizeObserver loop completed with undelivered' }),
    );
  });
  await expect(page.locator('.toast')).toHaveCount(0);
  await page.evaluate(() => {
    void Promise.reject(new TypeError('Synthetic failure'));
  });
  await expect(page.locator('.toast[data-tone=error]')).toContainText(
    'already submitted are saved',
  );
  await expect(page.locator('#startup-recovery')).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
});

test('Report a problem shows and saves only counts, states and versions (82)', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
  await write(page, 'words', [
    { ...library[0], notes: 'canary-note', meanings: ['canary-meaning'] },
  ]);
  await page.goto('/settings?section=app');
  await page.getByRole('button', { name: 'Report a problem', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Report a problem' });
  await expect(dialog).toContainText('sends it nowhere');
  const requests: string[] = [];
  page.on('request', (request) => requests.push(request.url()));
  const downloading = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Download report' }).click();
  const text = readFileSync((await (await downloading).path())!, 'utf8');
  expect(text).not.toMatch(/canary|みず|@|https?:/);
  expect(JSON.parse(text)).toMatchObject({
    report: 'kotoba-diagnostics-1',
    library: { words: 1 },
    app: { page: 'settings' },
  });
  expect(requests.filter((url) => !url.startsWith('blob:'))).toEqual([]);
  await shoot(page, 'report-desktop');
  await page.setViewportSize(phoneSize);
  await shoot(page, 'report-phone');
});

test('speed is measured only on request, across a reload, and reports times without content (v0.17.6)', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
  await write(page, 'words', library);
  const report = async () => {
    await page.goto('/settings?section=app');
    await page.getByRole('button', { name: 'Report a problem', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Report a problem' });
    return { dialog, text: (await dialog.getByLabel('Report contents').textContent())! };
  };
  const first = await report();
  expect(JSON.parse(first.text).speed).toMatchObject({ measured: false });
  await page.keyboard.press('Escape');
  const panel = page.getByRole('region', { name: 'Performance diagnostics' });
  await panel.getByRole('button', { name: 'Start measuring' }).click();
  await expect(panel).toContainText('Measuring. Practice as usual');
  await shoot(page, 'speed-desktop');
  await page.setViewportSize(phoneSize);
  await shoot(page, 'speed-phone');
  // The measurement continues after Kotoba is closed and opened again.
  await page.goto('/practice?activity=custom');
  const setup = page.getByRole('dialog', { name: 'Custom practice' });
  const details = setup.locator('.setup-exercises-details');
  if (!(await details.evaluate((node: HTMLDetailsElement) => node.open)))
    await details.locator('summary').click();
  const checked = setup.locator('.setup-exercises input:checked');
  while (await checked.count()) await checked.first().uncheck();
  await setup.getByLabel('Type the meaning', { exact: true }).check();
  await setup.getByRole('button', { name: 'Start practice' }).click();
  // New words are introduced first; those steps are measured as well.
  const answer = page.locator('[data-practice-answer]');
  const familiar = page.getByRole('button', { name: /^Already familiar/ });
  const primary = page.locator('[data-practice-primary]').first();
  for (let i = 0; i < 6 && !(await answer.isVisible()); i++) {
    await primary.click();
    await familiar.click();
    await expect(familiar).toHaveCount(0);
  }
  await answer.fill('canary-answer');
  await page.getByRole('button', { name: /^Check answer/ }).click();
  await page.getByRole('button', { name: /^Continue/ }).click();
  await expect(page.locator('.feedback')).toHaveCount(0);
  const second = await report();
  const { speed } = JSON.parse(second.text);
  expect(speed).toMatchObject({ measured: true, all: { over500: expect.any(Number) } });
  expect(speed.steps.map((step: { action: string }) => step.action).sort()).toEqual([
    'check',
    'continue',
    'rate',
    'show-answer',
  ]);
  expect(second.text).not.toMatch(/canary|みず|@|https?:/);
  await page.keyboard.press('Escape');
  await panel.getByRole('button', { name: 'Stop measuring' }).click();
  await expect(panel.getByRole('button', { name: 'Start measuring' })).toBeVisible();
  const file = page.waitForEvent('download');
  await panel.getByRole('button', { name: 'Download report' }).click();
  expect((await file).suggestedFilename()).toBe('kotoba-speed.json');
  await panel.getByRole('button', { name: 'Clear measurements' }).click();
  await expect(panel).toContainText('No measurements saved');
  expect(await page.evaluate(() => localStorage.getItem('kotoba-speed'))).toBeNull();
});

test('automatic backups show the folder’s real access after it is revoked and after a restore (43)', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const access = () => localStorage.getItem('synthetic-access') ?? 'granted';
    Object.assign(FileSystemDirectoryHandle.prototype, {
      queryPermission: async () => access(),
      requestPermission: async () => {
        localStorage.setItem('synthetic-access', 'granted');
        return 'granted';
      },
    });
    Object.defineProperty(window, 'showDirectoryPicker', {
      configurable: true,
      value: async () =>
        (await navigator.storage.getDirectory()).getDirectoryHandle('synthetic', { create: true }),
    });
  });
  await page.goto('/settings?section=data');
  await write(page, 'words', library.slice(0, 1));
  const panel = page.locator('[data-automatic-backups]');
  await panel.getByRole('button', { name: 'Set up automatic backups' }).click();
  await expect(panel).toHaveAttribute('data-automatic-backups', 'on');
  const allow = panel.getByRole('button', { name: 'Allow folder access' });
  await expect(allow).toHaveCount(0);
  // The browser forgets the permission; no backup has run since.
  await page.evaluate(() => localStorage.setItem('synthetic-access', 'prompt'));
  await page.reload();
  await expect(allow).toBeVisible();
  await allow.click();
  await expect(allow).toHaveCount(0);
  // Restoring a file keeps this device's folder and schedule.
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download backup', exact: true }).first().click();
  const file = readFileSync((await (await downloading).path())!);
  await page
    .getByLabel('Restore backup file')
    .setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: file });
  await confirmDialog(page, 'Replace data & restore');
  await expect(page.getByText('Backup restored.')).toBeVisible();
  await expect(panel).toHaveAttribute('data-automatic-backups', 'on');
  await expect(panel.locator('.backup-facts')).toContainText('synthetic');
});

test('Account warns early about the size limit, and the library opens offline (45, 65)', async ({
  browser,
}) => {
  const { contexts, phone, unavailable, close } = await devices(browser);
  try {
    test.skip(unavailable, 'Requires the documented synthetic Supabase build configuration.');
    await expect(phone.locator('.notice')).toHaveCount(0);
    const rows = await readTable<{ key: string; value: object }>(phone, 'deviceState');
    const state = rows.find((row) => row.key === 'sync-state')!;
    await write(phone, 'deviceState', [
      { ...state, value: { ...state.value, bytes: 40 * 2 ** 20 } },
    ]);
    await account(phone);
    await expect(phone.locator('.notice')).toContainText('40 of the 48 MB');
    await shoot(phone, 'size-warning-phone');
    await phone.evaluate(() => navigator.serviceWorker.ready.then(() => true));
    await phone.reload();
    await contexts[1].setOffline(true);
    await phone.goto('/vocabulary');
    await expect(phone.getByText('みず').first()).toBeVisible();
  } finally {
    await close();
  }
});
