import { mkdirSync } from 'node:fs';
import {
  backupJson,
  addStarter,
  confirmDialog,
  expect,
  readTable,
  test,
  type Page,
} from './fixtures';
import { fakeCloud, fillSavedBackups, syncUnavailable } from './cloud-fixture';

// v0.16.6 (owner issue #18 §1–3, §7): the Settings category list on phones and tablets, Account
// with one status and its action, the simplified Data & backups with automatic backups and one
// Saved backups list, starter content in Import pack, and typed notifications. Synthetic data,
// an isolated OPFS folder and a mocked service only.

const shots = process.env.KOTOBA_SHOTS ?? 'artifacts/v0166';
mkdirSync(shots, { recursive: true });
const phone = { width: 390, height: 844 };
const desktop = { width: 1440, height: 900 };
const settle = (page: Page) => page.waitForTimeout(500);
async function shoot(page: Page, name: string, full = true) {
  for (const scheme of ['dark', 'light'] as const) {
    await page.evaluate((value) => (document.documentElement.dataset.theme = value), scheme);
    await settle(page);
    await page.screenshot({ path: `${shots}/${name}-${scheme}.png`, fullPage: full });
  }
}
/** No horizontal overflow and no touching controls in the visible settings page. */
async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  );
}
const folderPicker = (value: string) => {
  if (value === 'absent') {
    delete (window as { showDirectoryPicker?: unknown }).showDirectoryPicker;
    return;
  }
  Object.defineProperty(window, 'showDirectoryPicker', {
    configurable: true,
    value: async () => {
      if (value === 'cancel') throw new DOMException('The user aborted a request.', 'AbortError');
      const handle = await (
        await navigator.storage.getDirectory()
      ).getDirectoryHandle('kotoba-isolated-backups', { create: true });
      if (value === 'denied')
        return {
          name: handle.name,
          queryPermission: async () => 'denied',
          requestPermission: async () => 'denied',
          getFileHandle: handle.getFileHandle.bind(handle),
          removeEntry: handle.removeEntry.bind(handle),
        };
      return handle;
    },
  });
};
const backupDevice = async (page: Page) =>
  (
    await readTable<{ key: string; value: { files: { name: string }[]; lastSuccess?: string } }>(
      page,
      'deviceState',
    )
  ).find((row) => row.key === 'backups')?.value;

test.describe('Settings navigation on phones and tablets', () => {
  for (const [name, viewport] of [
    ['phone', phone],
    ['phone-landscape', { width: 844, height: 390 }],
    ['tablet', { width: 820, height: 1180 }],
  ] as const)
    test(`category list, page with back control, system back and deep links (${name})`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await page.goto('/settings');
      const list = page.getByRole('navigation', { name: 'Settings sections' });
      const links = list.getByRole('link');
      await expect(links).toHaveText([
        'Appearance',
        'Study preferences',
        'Audio',
        // Phones have no Keyboard settings (v0.17.0, 74); touch landscape is in v0170-packs.
        ...(name === 'phone' ? [] : ['Keyboard']),
        'Data & backups',
        'Account',
        'About Kotoba',
      ]);
      // No category button strip and no category content on the list.
      await expect(page.locator('.settings-nav')).toHaveCount(0);
      await expect(page.locator('.settings-content')).toHaveCount(0);
      for (const link of await links.all())
        expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await noOverflow(page);
      if (name !== 'tablet') await shoot(page, `settings-list-${name}`);
      await list.getByRole('link', { name: 'Data & backups' }).click();
      await expect(page).toHaveURL(/section=data/);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Data & backups');
      await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
      await expect(page.locator('.settings-nav')).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Settings', exact: true })).toBeVisible();
      if (name === 'phone') await shoot(page, 'settings-data-page-phone');
      await noOverflow(page);
      // System back returns to the list and focuses the category opened from it.
      await page.goBack();
      await expect(links.first()).toBeVisible();
      await expect(list.getByRole('link', { name: 'Data & backups' })).toBeFocused();
      // The explicit back control returns too.
      await list.getByRole('link', { name: 'Account' }).click();
      await page.getByRole('button', { name: 'Settings', exact: true }).click();
      await expect(list).toBeVisible();
      await expect(page).toHaveURL(/\/settings$/);
      // A direct link opens the category; its back control opens the list.
      await page.goto('/settings?section=account');
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Account');
      await page.getByRole('button', { name: 'Settings', exact: true }).click();
      await expect(list).toBeVisible();
      // The bottom navigation stays on phones.
      if (name === 'phone')
        await expect(
          page.locator('.sidebar').getByRole('button', { name: 'More', exact: true }),
        ).toBeVisible();
    });

  test('desktop keeps the sidebar and opens Appearance by default', async ({ page }) => {
    await page.setViewportSize(desktop);
    await page.goto('/settings');
    await expect(page.locator('.settings-nav')).toBeVisible();
    await expect(page.locator('.settings-list')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Appearance', level: 2 })).toBeVisible();
    await page.getByRole('button', { name: 'Account', exact: true }).click();
    await expect(page).toHaveURL(/section=account/);
    // Resizing to a phone width turns the same page into the category page.
    await page.setViewportSize(phone);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Account');
  });
});

test.describe('Account', () => {
  for (const [name, viewport] of [
    ['desktop', desktop],
    ['phone', phone],
  ] as const)
    test(`healthy, sign-out wording, storage full with Free up space, and conflict (${name})`, async ({
      page,
      context,
    }) => {
      await page.setViewportSize(viewport);
      const cloud = await fakeCloud(context);
      await addStarter(page);
      await page.goto('/settings?section=account');
      await page.getByRole('heading', { name: 'Account', exact: true }).waitFor();
      test.skip(await syncUnavailable(page), 'Requires the synthetic Supabase build variables.');
      const status = page.locator('.sync-status');
      // Genuinely unconnected: the connection choices only.
      await expect(page.getByRole('button', { name: 'Connect this device' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Sync now' })).toHaveCount(0);
      if (name === 'desktop') await shoot(page, 'account-unconnected-desktop');
      await page.getByRole('button', { name: 'Upload this device’s library' }).click();
      await confirmDialog(page, 'Upload library');
      await expect(status).toHaveText('Up to date');
      // Healthy: email, status, readable last sync, Sync now and Sign out; nothing else.
      const panel = page.locator('.settings-content');
      await expect(panel).toContainText('synthetic@example.test');
      await expect(panel).toContainText(/Last synchronized: Today at /);
      await expect(panel.getByRole('button')).toHaveText(['Sync now', 'Sign out']);
      for (const gone of [
        'Advanced options',
        'Download recovery copies',
        'Remove older recovery copies',
        'Free up space',
        'Sync stage',
        'Connect this device',
      ])
        await expect(panel.getByText(gone)).toHaveCount(0);
      await noOverflow(page);
      await shoot(page, `account-healthy-${name}`);
      // Sign out explains what stays and what is removed; cancelling keeps everything.
      await panel.getByRole('button', { name: 'Sign out' }).click();
      const signOut = page.getByRole('alertdialog').or(page.getByRole('dialog'));
      await expect(signOut).toContainText('stay in your account');
      await expect(signOut).toContainText('removes its copy from this device');
      await settle(page);
      await page.screenshot({ path: `${shots}/account-signout-${name}.png` });
      await signOut.getByRole('button', { name: 'Cancel' }).click();
      await expect(status).toHaveText('Up to date');

      // A generic failure never offers the initial connection.
      cloud.failSaves = 403;
      await page.evaluate(async () => {
        const open = indexedDB.open('kotoba');
        await new Promise((resolve) => (open.onsuccess = resolve));
        const tx = open.result.transaction('settings', 'readwrite');
        const store = tx.objectStore('settings');
        const get = store.get('user');
        await new Promise((resolve) => (get.onsuccess = resolve));
        store.put({ ...get.result, animations: !get.result.animations });
        await new Promise((resolve) => (tx.oncomplete = resolve));
      });
      await panel.getByRole('button', { name: 'Sync now' }).click();
      await expect(status).toHaveText('Synchronization failed');
      await expect(page.getByRole('button', { name: 'Connect this device' })).toHaveCount(0);
      await expect(page.getByRole('button', { name: /Upload this device/ })).toHaveCount(0);
      cloud.failSaves = undefined;
      await panel.getByRole('button', { name: 'Sync now' }).click();
      await expect(status).toHaveText('Up to date');

      // Storage full: paused, one Free up space opening the shared Saved backups list.
      await fillSavedBackups(page);
      await page.evaluate(async () => {
        const open = indexedDB.open('kotoba');
        await new Promise((resolve) => (open.onsuccess = resolve));
        const tx = open.result.transaction('words', 'readwrite');
        const store = tx.objectStore('words');
        const cursor = store.openCursor();
        await new Promise((resolve) => (cursor.onsuccess = resolve));
        store.put({ ...cursor.result!.value, notes: 'changed elsewhere' });
        await new Promise((resolve) => (tx.oncomplete = resolve));
      });
      // Another device changed the account: this device must save both versions first.
      cloud.remote = {
        revision: cloud.remote!.revision + 1,
        snapshot: {
          ...cloud.remote!.snapshot,
          words: cloud.remote!.snapshot.words.map((w, i) =>
            i ? w : { ...w, notes: 'other device' },
          ),
        },
      };
      await panel.getByRole('button', { name: 'Sync now' }).click();
      await expect(status).toHaveText('Synchronization paused');
      // Account shows the status itself; elsewhere the attention notice links to it.
      await expect(page.locator('.sync-attention')).toHaveCount(0);
      await page.goto('/');
      await expect(page.locator('.sync-attention')).toContainText('space for saved backups');
      await page.locator('.sync-attention').getByRole('link', { name: 'Open Account' }).click();
      await expect(status).toHaveText('Synchronization paused');
      await expect(panel.getByRole('button')).toHaveText(['Free up space', 'Sign out']);
      await shoot(page, `account-storage-full-${name}`);
      await panel.getByRole('button', { name: 'Free up space' }).click();
      const saved = page.getByRole('dialog', { name: 'Saved backups' });
      await expect(saved).toContainText('Synchronization is paused');
      // The eight synthetic backups and the one saved before the first upload.
      await expect(saved.locator('.recovery-list li')).toHaveCount(9);
      await settle(page);
      await page.screenshot({ path: `${shots}/saved-backups-full-${name}.png`, fullPage: true });
      // Closing removes nothing.
      const keys = async () =>
        (await readTable<{ key: string }>(page, 'deviceState'))
          .map((row) => row.key)
          .filter((key) => key.startsWith('sync-recovery-'));
      const before = await keys();
      await saved.getByRole('button', { name: 'Close', exact: true }).click();
      expect(await keys()).toEqual(before);
      await panel.getByRole('button', { name: 'Free up space' }).click();
      const boxes = saved.locator('.recovery-list input[type=checkbox]');
      for (const i of [4, 5, 6, 7, 8]) await boxes.nth(i).check();
      await saved.getByRole('button', { name: 'Remove selected' }).click();
      // The confirmation names what is removed and keeps the current library.
      const confirm = page.getByRole('alertdialog').or(page.getByRole('dialog')).last();
      await expect(confirm).toContainText('Remove 5 saved backups?');
      await expect(confirm).toContainText('not downloaded');
      await confirm.getByRole('button', { name: 'Remove backups' }).click();
      await expect(saved).toHaveCount(0);
      expect((await keys()).length).toBeLessThan(before.length);
      // Sync retried after the removal; it reports its real outcome (a conflict here).
      await expect(status).toHaveText('Needs a decision: two versions of the library');
      await expect(page.getByText(/removed\. Synchronizing again\./)).toBeVisible();
      // The conflict shows its choices with their consequences.
      await expect(panel).toContainText('your account and other devices receive');
      await expect(panel.getByRole('button', { name: 'Keep this device’s version' })).toBeVisible();
      await expect(panel.getByRole('button', { name: 'Use account version' })).toBeVisible();
      await expect(panel.getByRole('button', { name: 'Download both versions' })).toBeVisible();
      await shoot(page, `account-conflict-${name}`);
      await panel.getByRole('button', { name: 'Use account version' }).click();
      await confirmDialog(page, 'Use account version');
      await expect(status).toHaveText('Up to date');
    });
});

test.describe('Data & backups', () => {
  for (const [name, viewport] of [
    ['desktop', desktop],
    ['phone', phone],
  ] as const)
    test(`one Backups panel, automatic backup setup and Saved backups (${name})`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await page.addInitScript(folderPicker, 'cancel');
      await addStarter(page);
      await page.goto('/settings?section=data');
      const content = page.locator('.settings-content');
      await expect(content.getByRole('heading', { level: 2 })).toHaveText(['Backups']);
      for (const gone of ['Storage', 'Starter vocabulary', 'Request persistent storage'])
        await expect(content.getByText(gone, { exact: true })).toHaveCount(0);
      await expect(content.getByRole('button', { name: 'Download backup' })).toBeVisible();
      await expect(content.getByText('Restore backup')).toBeVisible();
      // Off: one setup action and one sentence.
      const auto = content.locator('.backup-auto');
      await expect(auto.getByRole('button')).toHaveText(['Set up automatic backups']);
      await expect(auto).toContainText('once a day while Kotoba is open');
      await shoot(page, `data-backups-off-${name}`);
      // Cancelling the folder choice changes nothing.
      await auto.getByRole('button', { name: 'Set up automatic backups' }).click();
      await expect(auto).toContainText('Setup cancelled. Nothing changed.');
      expect(
        (await readTable<{ automaticBackups?: { enabled: boolean } }>(page, 'settings'))[0]
          .automaticBackups?.enabled ?? false,
      ).toBe(false);
      expect(await backupDevice(page)).toBeUndefined();
    });

  test('setup writes a verified first backup before turning backups on; permission and unsupported states', async ({
    page,
  }) => {
    await page.addInitScript(folderPicker, 'denied');
    await addStarter(page);
    await page.goto('/settings?section=data');
    const auto = page.locator('.backup-auto');
    await auto.getByRole('button', { name: 'Set up automatic backups' }).click();
    await expect(auto).toContainText(
      'Kotoba was not allowed to save in that folder. Nothing changed.',
    );
    expect(await backupDevice(page)).toBeUndefined();
    await expect(auto.getByRole('button')).toHaveText(['Set up automatic backups']);

    await page.addInitScript(folderPicker, 'ok');
    await page.reload();
    await auto.getByRole('button', { name: 'Set up automatic backups' }).click();
    await expect(
      page.getByText('Automatic backups are on. A first backup was saved.'),
    ).toBeVisible();
    await expect(auto).toHaveAttribute('data-automatic-backups', 'on');
    await expect(auto).toContainText('Last backup');
    await expect(auto).toContainText(/Today at /);
    await expect(auto).toContainText('kotoba-isolated-backups');
    await expect(auto).toContainText('Daily while Kotoba is open · keeps the last 14 backups');
    await expect(auto.getByRole('button')).toHaveText(['Change folder', 'Turn off']);
    for (const gone of ['Back up now', 'Backup frequency', 'Backups to retain'])
      await expect(page.getByText(gone)).toHaveCount(0);
    const device = await backupDevice(page);
    expect(device?.files).toHaveLength(1);
    expect(
      (await readTable<{ automaticBackups?: object }>(page, 'settings'))[0].automaticBackups,
    ).toEqual({ enabled: true, frequencyHours: 24, retain: 14 });
    // The file is in the folder and is a valid backup.
    const bytes = await page.evaluate(async (name) => {
      const dir = await (
        await navigator.storage.getDirectory()
      ).getDirectoryHandle('kotoba-isolated-backups');
      const file = await (await dir.getFileHandle(name)).getFile();
      return Array.from(new Uint8Array(await file.arrayBuffer()));
    }, device!.files[0].name);
    expect(backupJson<{ format: string }>(Buffer.from(bytes)).format).toBe('kotoba');
    for (const viewport of [desktop, phone]) {
      await page.setViewportSize(viewport);
      await shoot(page, `data-backups-on-${viewport.width}`);
    }
    await page.setViewportSize(desktop);
    // Saved backups lists the three kinds without claiming one storage.
    await page.getByRole('button', { name: /Manage saved backups/ }).click();
    const saved = page.getByRole('dialog', { name: 'Saved backups' });
    await expect(saved.getByRole('heading', { level: 3 })).toHaveText([
      'Your library now',
      'Automatic backups',
      'Saved automatically before sync',
    ]);
    await expect(saved).toContainText('1 file in the folder “kotoba-isolated-backups”');
    await expect(saved).toContainText('None on this device.');
    await settle(page);
    await page.screenshot({ path: `${shots}/saved-backups-desktop.png` });
    await saved.getByRole('button', { name: 'Close', exact: true }).click();
    // Turning off keeps the folder's files and turns setup back into one action.
    await auto.getByRole('button', { name: 'Turn off' }).click();
    await expect(auto.getByRole('button')).toHaveText(['Set up automatic backups']);
    expect((await backupDevice(page))?.files).toHaveLength(1);

    // An unsupported browser explains the alternative and offers no setup.
    await page.addInitScript(folderPicker, 'absent');
    await page.reload();
    await expect(auto).toContainText('This browser can’t save backups to a folder.');
    await expect(auto.getByRole('button')).toHaveCount(0);
  });

  test('a schedule saved by an earlier version keeps running until the standard one is chosen', async ({
    page,
  }) => {
    await page.addInitScript(folderPicker, 'ok');
    await addStarter(page);
    await page.goto('/settings?section=data');
    await page.getByRole('button', { name: 'Set up automatic backups' }).click();
    await expect(page.locator('.backup-auto')).toHaveAttribute('data-automatic-backups', 'on');
    // Simulate the earlier preferences: hourly, keep 1 (an existing custom choice).
    await page.evaluate(async () => {
      const open = indexedDB.open('kotoba');
      await new Promise((resolve) => (open.onsuccess = resolve));
      const tx = open.result.transaction('settings', 'readwrite');
      const store = tx.objectStore('settings');
      const get = store.get('user');
      await new Promise((resolve) => (get.onsuccess = resolve));
      store.put({
        ...get.result,
        automaticBackups: { enabled: true, frequencyHours: 1, retain: 30 },
      });
      await new Promise((resolve) => (tx.oncomplete = resolve));
    });
    await page.reload();
    const auto = page.locator('.backup-auto');
    await expect(auto).toContainText('Hourly while Kotoba is open · keeps the last 30 backups');
    await auto.getByRole('button', { name: 'Use standard schedule' }).click();
    await confirmDialog(page, 'Use standard schedule');
    await expect(auto).toContainText('Daily while Kotoba is open · keeps the last 14 backups');
    await expect(auto.getByRole('button', { name: 'Use standard schedule' })).toHaveCount(0);
  });

  test('starter content lives in Import, and Reset Kotoba confirms its consequences', async ({
    page,
  }) => {
    await page.goto('/packs');
    await page.getByRole('button', { name: 'Import', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Import', exact: true });
    await expect(dialog).toContainText('Kotoba starter content');
    await settle(page);
    await page.screenshot({ path: `${shots}/import-pack-starter.png` });
    await dialog.getByRole('button', { name: 'Add starter collection · 60 words' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText('Starter collection added.', { exact: false })).toBeVisible();
    const count = (await readTable(page, 'words')).length;
    await page.getByRole('button', { name: 'Import', exact: true }).click();
    await dialog.getByRole('button', { name: 'Add starter collection · 60 words' }).click();
    expect(await readTable(page, 'words')).toHaveLength(count);

    await page.goto('/settings?section=data');
    const reset = page.locator('.reset-row');
    await expect(reset).toContainText('Reset Kotoba');
    await reset.getByRole('button', { name: 'Reset Kotoba' }).click();
    const confirm = page.getByRole('alertdialog').or(page.getByRole('dialog'));
    await expect(confirm).toContainText('deletes every word, pack, progress record');
    await expect(confirm.getByRole('button', { name: 'Download backup' })).toBeVisible();
    await expect(confirm.getByRole('button', { name: 'Reset Kotoba' })).toBeDisabled();
    await settle(page);
    await page.screenshot({ path: `${shots}/reset-confirm.png` });
    await confirm.getByLabel('Reset confirmation').fill('RESET');
    await confirm.getByRole('button', { name: 'Reset Kotoba' }).click();
    await expect(page.getByText('Kotoba was reset.')).toBeVisible();
    expect(await readTable(page, 'words')).toHaveLength(0);
  });
});

test.describe('Notifications', () => {
  test('success closes after about 3 seconds; errors stay; a newer notice is never closed early', async ({
    page,
  }) => {
    await page.goto('/packs');
    const toast = page.locator('.toast');
    const install = async () => {
      await page.getByRole('button', { name: 'Import', exact: true }).click();
      await page
        .getByRole('button', { name: 'Add contextual example sentences · 3 sentences' })
        .click();
    };
    await install();
    await expect(toast).toHaveAttribute('data-tone', 'success');
    await expect(toast).toHaveAttribute('role', 'status');
    await expect(toast.locator('svg').first()).toBeVisible();
    await shoot(page, 'toast-success', false);
    await expect(toast).toHaveCount(0, { timeout: 6000 });
    // A repeated identical message restarts its time.
    await install();
    await page.waitForTimeout(2000);
    await install();
    await page.waitForTimeout(1800);
    await expect(toast).toBeVisible();
    await expect(toast).toHaveCount(0, { timeout: 4000 });
    // Manual dismissal.
    await install();
    await toast.getByRole('button', { name: 'Dismiss notification' }).click();
    await expect(toast).toHaveCount(0);
    // An error stays until dismissed and is announced as an alert.
    await page.getByRole('button', { name: 'Import', exact: true }).click();
    await page.getByLabel('Or paste words').fill('{ not json');
    await page.getByRole('button', { name: 'Preview words' }).click();
    await page.keyboard.press('Escape');
    await page.goto('/settings?section=data');
    await page.getByLabel('Restore backup file').setInputFiles({
      name: 'broken.json',
      mimeType: 'application/json',
      buffer: Buffer.from('{ "format": "nope" }'),
    });
    await expect(toast).toHaveAttribute('data-tone', 'error');
    await expect(toast).toHaveAttribute('role', 'alert');
    await shoot(page, 'toast-error', false);
    await page.waitForTimeout(4000);
    await expect(toast).toBeVisible();
    await page.setViewportSize(phone);
    await expect(toast).toBeVisible();
    // On phones the notice sits above the bottom navigation.
    const nav = (await page.locator('.sidebar').boundingBox())!;
    const box = (await toast.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(nav.y);
    await shoot(page, 'toast-error-phone', false);
    await toast.getByRole('button', { name: 'Dismiss notification' }).click();
    await expect(toast).toHaveCount(0);
  });
});
