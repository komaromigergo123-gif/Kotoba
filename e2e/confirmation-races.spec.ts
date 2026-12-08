import { resolve } from 'node:path';
import { build } from 'vite';
import { expect, test } from './fixtures';

test.beforeEach(async ({ page }) => {
  // Bundle only the fixture and its real React components. Nothing is exposed by the app build.
  const bundle = await build({
    configFile: false,
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    logLevel: 'silent',
    plugins: [(await import('@vitejs/plugin-react')).default()],
    build: {
      write: false,
      lib: { entry: resolve('e2e/confirmation-fixture.tsx'), formats: ['es'], fileName: 'fixture' },
    },
  });
  if (!Array.isArray(bundle)) throw new Error('Expected a bundled confirmation fixture.');
  const script = bundle[0].output.find((entry) => entry.type === 'chunk')!;
  await page.route('**/confirmation-fixture.js', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: script.code }),
  );
  await page.route('**/confirmation-fixture', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<div id="root"></div><script type="module" src="/confirmation-fixture.js"></script>',
    }),
  );
  await page.goto('/confirmation-fixture');
  await page.waitForFunction(() => !!(window as unknown as FixtureWindow).controls?.mount);
});

type FixtureWindow = Window & {
  controls: {
    request: (name: string, deferred?: boolean) => Promise<boolean>;
    calls: string[];
    finish: (reject?: boolean) => void;
    mount: (mounted: boolean) => void;
  };
};

for (const reject of [false, true]) {
  test(`a replaced action's ${reject ? 'rejection' : 'completion'} leaves the new request pending`, async ({
    page,
  }) => {
    const request = (name: string, deferred = false) =>
      page.evaluate(
        ([name, deferred]) => (window as unknown as FixtureWindow).controls.request(name, deferred),
        [name, deferred] as const,
      );
    const first = request('First', true);
    const proceed = page.getByRole('button', { name: 'Proceed' });
    await proceed.evaluate((button: HTMLButtonElement) => {
      button.click();
      button.click();
    });
    const second = request('Second');
    await expect(page.getByRole('dialog', { name: 'Second' })).toBeVisible();
    expect(await first).toBe(false);
    await expect(proceed).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await page.evaluate(
      (fail) => (window as unknown as FixtureWindow).controls.finish(fail),
      reject,
    );
    await expect(page.getByRole('dialog', { name: 'Second' })).toBeVisible();
    await proceed.click();
    expect(await second).toBe(true);
    expect(await page.evaluate(() => (window as unknown as FixtureWindow).controls.calls)).toEqual([
      'First',
      'Second',
    ]);
  });
}

test('current rejection and unmount settle only their own request', async ({ page }) => {
  const request = (name: string) =>
    page.evaluate(
      (name) =>
        (window as unknown as FixtureWindow).controls
          .request(name, true)
          .catch((error: Error) => error.message),
      name,
    );
  const proceed = page.getByRole('button', { name: 'Proceed' });
  const rejected = request('Rejected');
  await proceed.click();
  await page.evaluate(() => (window as unknown as FixtureWindow).controls.finish(true));
  expect(await rejected).toBe('Action failed.');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  const abandoned = request('Abandoned');
  await proceed.click();
  await page.evaluate(() => (window as unknown as FixtureWindow).controls.mount(false));
  expect(await abandoned).toBe(false);
  await page.evaluate(() => (window as unknown as FixtureWindow).controls.finish());
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.evaluate(() => (window as unknown as FixtureWindow).controls.mount(true));
  const cancelled = request('Cancelled');
  await page.getByRole('button', { name: 'Cancel' }).click();
  expect(await cancelled).toBe(false);
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).controls.calls)).toEqual([
    'Rejected',
    'Abandoned',
  ]);
});
