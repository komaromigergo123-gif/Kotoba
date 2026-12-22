import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { build } from 'vite';
import { expect, test, type Page } from './fixtures';

// v0.17.0 (issue #22, decision 81): recovery, invited accounts and deletion, tested in isolation.
// The released build does not contain them; this bundles only the components over a synthetic
// auth client.
const shots = 'artifacts/v0170-account';
mkdirSync(shots, { recursive: true });
type Account = {
  account: { log: string[]; answers: Record<string, { data?: unknown; error: object | null }> };
};
const log = (page: Page) => page.evaluate(() => (window as unknown as Account).account.log);
const answer = (page: Page, name: string, value: { data?: unknown; error: object | null } | null) =>
  page.evaluate(
    ({ name, value }) => {
      const { answers } = (window as unknown as Account).account;
      if (value) answers[name] = value;
      else delete answers[name];
    },
    { name, value },
  );
async function open(page: Page, query = '') {
  const bundle = await build({
    configFile: false,
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    logLevel: 'silent',
    plugins: [(await import('@vitejs/plugin-react')).default()],
    build: {
      write: false,
      lib: { entry: resolve('e2e/account-fixture.tsx'), formats: ['es'], fileName: 'account' },
    },
  });
  if (!Array.isArray(bundle)) throw new Error('Expected a bundled account fixture.');
  const script = bundle[0].output.find((entry) => entry.type === 'chunk')!;
  const styles = readdirSync('dist/assets').find((name) => name.endsWith('.css'))!;
  await page.route('**/account-fixture.js', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: script.code }),
  );
  await page.route('**/account-fixture?*', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<html data-theme="dark"><link rel="stylesheet" href="/assets/${styles}"><div id="root"></div><script type="module" src="/account-fixture.js"></script>`,
    }),
  );
  await page.goto(`/account-fixture?v=1${query}`);
  await expect(
    page.getByRole('button', { name: 'Forgot password?', includeHidden: true }),
  ).toBeAttached();
}

test('the released application contains no onboarding, recovery or deletion', async () => {
  const scripts = readdirSync('dist/assets').filter((name) => name.endsWith('.js'));
  for (const name of scripts) {
    const text = readFileSync(`dist/assets/${name}`, 'utf8');
    for (const phrase of ['DELETE ACCOUNT', 'I have an invitation', 'Forgot password?'])
      expect(text.includes(phrase), `${name}: ${phrase}`).toBe(false);
  }
});

test('recovery and invited sign-up explain each outcome without revealing accounts', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await page.getByRole('button', { name: 'Forgot password?' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Email').fill('someone@example.test');
  await answer(page, 'reset', { error: { status: 429 } });
  await dialog.getByRole('button', { name: 'Send link' }).click();
  await expect(dialog.getByRole('status')).toContainText('If this address has an account');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'I have an invitation' }).click();
  await answer(page, 'signUp', { data: { session: null }, error: { status: 403 } });
  await dialog.getByLabel('New password').fill('long enough');
  await dialog.getByRole('button', { name: 'Create account' }).click();
  await expect(dialog.getByRole('alert')).toContainText('An invitation is needed');
  await page.screenshot({ path: `${shots}/invited-phone.png` });
  await answer(page, 'signUp', null);
  await dialog.getByRole('button', { name: 'Create account' }).click();
  await expect(dialog.getByRole('status')).toContainText('Open the link in the email');
});

test('a recovery link leaves the address bar at once and works once', async ({ page }) => {
  await open(page, `&account=recovery&token_hash=${'a'.repeat(40)}`);
  expect(page.url()).not.toContain('token_hash');
  const dialog = page.getByRole('dialog', { name: 'Choose a new password' });
  await dialog.getByLabel('New password').fill('long enough');
  await answer(page, 'updateUser', { error: { status: 500 } });
  await dialog.getByRole('button', { name: 'Save password' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Nothing changed');
  await answer(page, 'updateUser', null);
  await dialog.getByRole('button', { name: 'Save password' }).click();
  await expect(dialog.getByRole('status')).toContainText('other devices were signed out');
  // The one-time link was used once although the password had to be sent twice.
  expect((await log(page)).filter((entry) => entry.startsWith('verify'))).toHaveLength(1);
});

test('deleting an account needs the password and typed text, and a refusal deletes nothing', async ({
  page,
}) => {
  await open(page);
  await page.getByRole('button', { name: 'Delete account' }).click();
  const dialog = page.getByRole('dialog', { name: 'Delete your account?' });
  const confirm = dialog.getByRole('button', { name: 'Delete account' });
  await dialog.getByLabel('Your password').fill('pw');
  await dialog.getByLabel('Type DELETE ACCOUNT').fill('DELETE');
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel('Type DELETE ACCOUNT').fill('DELETE ACCOUNT');
  await page.screenshot({ path: `${shots}/delete-desktop.png` });
  await answer(page, 'delete_own_account', { error: { status: 500 } });
  await confirm.click();
  await expect(dialog.getByRole('alert')).toContainText('Nothing was deleted');
  expect(await log(page)).not.toContain('cleared');
  // Cancelling keeps everything.
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await page.getByRole('button', { name: 'Delete account' }).click();
  await answer(page, 'delete_own_account', null);
  await dialog.getByLabel('Your password').fill('pw');
  await dialog.getByLabel('Type DELETE ACCOUNT').fill('DELETE ACCOUNT');
  await confirm.click();
  await expect(page.getByText('Account deleted.')).toBeVisible();
  expect(await log(page)).toContain('cleared');
});
