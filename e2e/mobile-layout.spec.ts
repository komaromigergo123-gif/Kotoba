import { test, expect, chromium, type Page } from '@playwright/test';

async function noOverflow(page: Page) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
  ).toBeLessThanOrEqual(1);
  const overflowing = await page
    .locator(
      '.sentence-card h2, .sentence-card p, .learning-meaning, .learning-sentence, .question-prompt, .btn',
    )
    .evaluateAll((elements) =>
      elements
        .filter((e) => e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 2)
        .map((e) => e.textContent?.slice(0, 70)),
    );
  expect(overflowing).toEqual([]);
}

async function checkNavigation(page: Page, safeBottom: number) {
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  const links = nav.getByRole('link');
  await expect(links).toHaveCount(8);
  const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  for (const link of await links.all()) {
    const box = (await link.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
    expect(box.y + box.height).toBeLessThanOrEqual(viewport.height - safeBottom + 1);
  }
}

async function longContent(page: Page) {
  await page.goto('http://127.0.0.1:4173/sentences');
  await page.getByRole('button', { name: 'Add optional contextual examples', exact: true }).click();
  await expect(page.locator('.sentence-card').first()).toBeVisible();
  await page.evaluate(async () => {
    const open = indexedDB.open('kotoba');
    const db = await new Promise<IDBDatabase>((resolve) => {
      open.onsuccess = () => resolve(open.result);
    });
    const tx = db.transaction(['words', 'examples'], 'readwrite');
    for (const name of ['words', 'examples']) {
      const store = tx.objectStore(name),
        request = store.getAll();
      request.onsuccess = () => {
        for (const row of request.result)
          store.put(
            name === 'examples'
              ? {
                  ...row,
                  japanese: '日本語の長い例文を読みながら言葉の意味を確認します。'.repeat(12),
                  translation:
                    'A long authored English sentence with a very long token: ' +
                    'meaning'.repeat(45),
                }
              : {
                  ...row,
                  japanese: '日本語の語彙'.repeat(8),
                  meanings: [
                    'A representative long English meaning with an unbroken token: ' +
                      'meaning'.repeat(30),
                  ],
                },
          );
      };
    }
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  });
  // Native IndexedDB fixture writes do not emit Dexie's live-query mutation event.
  await page.reload();
  await expect(page.locator('.sentence-card').first()).toContainText('meaningmeaning');
}

for (const width of [360, 390, 412, 430]) {
  test(`Android browser ${width}px wraps content, reserves navigation and recovers after keyboard resize`, async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width, height: 844 },
      isMobile: true,
      hasTouch: true,
      userAgent:
        'Mozilla/5.0 (Linux; Android 14; SM-A566B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Mobile Safari/537.36',
    });
    await context.route('https://*.supabase.co/**', (route) => route.abort());
    const page = await context.newPage();
    page.on('dialog', (dialog) => void dialog.accept());
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { bottom: 24 } });
    try {
      await longContent(page);
      await noOverflow(page);
      await checkNavigation(page, 24);
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      const last = (await page
        .getByRole('button', { name: 'Delete sentence', exact: true })
        .last()
        .boundingBox())!;
      const nav = (await page.locator('.sidebar').boundingBox())!;
      expect(last.y + last.height).toBeLessThan(nav.y);
      await page.getByLabel('Search sentences').fill('日本語');
      await page.setViewportSize({ width, height: 430 });
      await checkNavigation(page, 24);
      await page.setViewportSize({ width, height: 844 });
      await page.getByRole('button', { name: 'Add sentence', exact: true }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await noOverflow(page);
      await page.setViewportSize({ width, height: 430 });
      const dialog = (await page.getByRole('dialog').boundingBox())!;
      expect(dialog.y).toBeGreaterThanOrEqual(15);
      expect(dialog.y + dialog.height).toBeLessThanOrEqual(430 - 24 - 15);
      await page
        .getByRole('button', { name: 'Save sentence', exact: true })
        .scrollIntoViewIfNeeded();
      await page.setViewportSize({ width, height: 844 });
      await page.getByRole('button', { name: 'Close', exact: true }).click();
      await page.getByRole('navigation').getByRole('link', { name: 'Home', exact: true }).click();
      await page
        .locator('.exercise-card')
        .filter({ has: page.getByRole('heading', { name: 'Mental recall', exact: true }) })
        .click();
      await page.getByRole('button', { name: /Reveal for self-assessment/ }).click();
      await noOverflow(page);
      await checkNavigation(page, 24);
      await page
        .getByRole('navigation')
        .getByRole('link', { name: 'Settings', exact: true })
        .click();
      await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
      await noOverflow(page);
      await checkNavigation(page, 24);
      if (width === 390)
        await page.screenshot({ path: 'artifacts/mobile-settings-390.png', fullPage: true });
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  });
}

test('responsive transitions preserve the desktop sidebar and long-content layout', async ({
  page,
}) => {
  await page.route('https://*.supabase.co/**', (route) => route.abort());
  await longContent(page);
  expect((await page.locator('.sidebar').boundingBox())!.width).toBe(242);
  await noOverflow(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await checkNavigation(page, 0);
  await page.setViewportSize({ width: 1440, height: 1000 });
  expect((await page.locator('.sidebar').boundingBox())!.width).toBe(242);
  await noOverflow(page);
  await page.screenshot({ path: 'artifacts/mobile-fix-desktop.png', fullPage: true });
});

test('installed standalone PWA keeps navigation above simulated system controls at all target widths', async ({}, testInfo) => {
  const context = await chromium.launchPersistentContext(
    testInfo.outputPath('isolated-pwa-profile'),
    { channel: 'chrome', headless: true },
  );
  try {
    await context.route('https://*.supabase.co/**', (route) => route.abort());
    const page = context.pages()[0];
    await page.goto('http://127.0.0.1:4173/');
    const cdp = await context.newCDPSession(page);
    const manifestId = 'http://127.0.0.1:4173/';
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
    await cdp.send('PWA.install', { manifestId, installUrlOrBundleUrl: manifestId });
    await cdp.send('PWA.changeAppUserSettings', { manifestId, displayMode: 'standalone' });
    const opened = context.waitForEvent('page');
    await cdp.send('PWA.launch', { manifestId });
    const app = await opened;
    await app.waitForURL(manifestId);
    await expect
      .poll(() => app.evaluate(() => matchMedia('(display-mode: standalone)').matches))
      .toBe(true);
    const appCdp = await context.newCDPSession(app);
    await appCdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { bottom: 24 } });
    await longContent(app);
    for (const width of [360, 390, 412, 430]) {
      await app.setViewportSize({ width, height: 844 });
      await app.goto('http://127.0.0.1:4173/sentences');
      await expect(app.getByRole('heading', { name: 'Example sentences' })).toBeVisible();
      await noOverflow(app);
      await checkNavigation(app, 24);
      await app.setViewportSize({ width, height: 430 });
      await checkNavigation(app, 24);
      await app.setViewportSize({ width, height: 844 });
    }
    await app.setViewportSize({ width: 390, height: 844 });
    for (const name of [
      'Home',
      'Practice',
      'Vocabulary',
      'Packs',
      'Statistics',
      'History',
      'Settings',
      'Sentences',
    ]) {
      await app.getByRole('navigation').getByRole('link', { name, exact: true }).click();
      await expect(app.locator('main h1').first()).toBeVisible();
      await noOverflow(app);
      await checkNavigation(app, 24);
    }
  } finally {
    await context.close();
  }
});
