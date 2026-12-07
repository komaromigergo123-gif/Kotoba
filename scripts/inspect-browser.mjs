// Representative UI inventory: screenshots plus geometry and typography checks.
// Isolated synthetic profiles only; external requests are blocked and audio is mocked.
// Usage: npm run build && npm start (another shell), then `node scripts/inspect-browser.mjs`.
// Set KOTOBA_TEST_CHROMIUM to use a Chromium executable instead of installed Chrome.
// Writes screenshots, the full inventory.json and a compact summary.json to compare with the
// committed baseline in docs/visual-baseline/.
import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';

const origin = process.env.KOTOBA_INSPECT_ORIGIN ?? 'http://127.0.0.1:4173';
const out = 'artifacts/ui-inventory';
await mkdir(out, { recursive: true });
const browser = await chromium.launch({
  headless: true,
  args: ['--mute-audio'],
  ...(process.env.KOTOBA_TEST_CHROMIUM
    ? { executablePath: process.env.KOTOBA_TEST_CHROMIUM }
    : { channel: 'chrome' }),
});
const devices = {
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
  desktop: { viewport: { width: 1440, height: 1000 } },
};
const sections = ['appearance', 'learning', 'audio', 'keyboard', 'data', 'account', 'app'];
const report = [];

async function audit(page, device, theme, name) {
  // Lazy routes render a Suspense placeholder before their heading.
  await page.getByText('Opening page…').waitFor({ state: 'detached' });
  await page.locator('main h1, main h2').first().waitFor();
  await page.waitForTimeout(250);
  const file = `${out}/${device}-${theme}-${name}.png`;
  await page.screenshot({ path: file, fullPage: true });
  const metrics = await page.evaluate((touch) => {
    const visible = (el) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
    };
    const sizes = new Map();
    const tiny = [];
    for (const el of document.querySelectorAll('body *')) {
      if (!visible(el)) continue;
      const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      if (!own) continue;
      const size = parseFloat(getComputedStyle(el).fontSize);
      sizes.set(size, (sizes.get(size) ?? 0) + 1);
      if (size < 12) tiny.push(`${el.tagName.toLowerCase()}.${el.className}`.slice(0, 60));
    }
    const small = [];
    for (const el of document.querySelectorAll('button, a[href], select, input, [role=button]')) {
      if (!visible(el)) continue;
      const r = el.getBoundingClientRect();
      if (touch && (r.height < 44 || r.width < 44))
        small.push(
          `${el.tagName.toLowerCase()} "${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 30)}" ${Math.round(r.width)}x${Math.round(r.height)}`,
        );
    }
    const unnamed = [...document.querySelectorAll('button')].filter(
      (b) => visible(b) && !(b.getAttribute('aria-label') || b.textContent.trim()),
    ).length;
    return {
      overflowX: document.documentElement.scrollWidth > innerWidth,
      fontSizes: [...sizes.keys()].sort((a, b) => a - b),
      textBelow12px: [...new Set(tiny)],
      touchTargetsBelow44px: [...new Set(small)],
      unnamedButtons: unnamed,
    };
  }, device === 'phone');
  report.push({ device, theme, name, screenshot: file, ...metrics });
}

for (const [device, options] of Object.entries(devices)) {
  const context = await browser.newContext(options);
  await context.route('**/*', (route) =>
    new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort(),
  );
  await context.addInitScript(() => {
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: {
        getVoices: () => [],
        speak: () => {},
        cancel: () => {},
        pause: () => {},
        resume: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
      },
    });
    HTMLMediaElement.prototype.play = async function () {};
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('dialog', (dialog) => dialog.dismiss());
  try {
    await inventory(page, device);
  } catch (error) {
    await page.screenshot({ path: `${out}/${device}-failure.png`, fullPage: true });
    throw error;
  }
  report.push({ device, consoleErrors: errors });
  await context.close();
}
await browser.close();
await writeFile(`${out}/inventory.json`, JSON.stringify(report, null, 2));
// Repeated per-row findings (e.g. one per vocabulary entry) collapse to a count and examples.
const summary = report.map((entry) =>
  entry.consoleErrors
    ? { device: entry.device, consoleErrors: entry.consoleErrors.length }
    : {
        screen: `${entry.device}/${entry.theme}/${entry.name}`,
        overflowX: entry.overflowX,
        fontSizes: entry.fontSizes,
        textBelow12px: entry.textBelow12px,
        touchTargetsBelow44px: {
          count: entry.touchTargetsBelow44px.length,
          examples: entry.touchTargetsBelow44px.slice(0, 6),
        },
        unnamedButtons: entry.unnamedButtons,
      },
);
await writeFile(`${out}/summary.json`, JSON.stringify(summary, null, 2) + '\n');
console.log(`Wrote ${report.length} entries to ${out}/inventory.json and summary.json`);

async function inventory(page, device) {
  await page.goto(origin);
  await page.getByRole('heading', { name: 'Home', exact: true }).waitFor();
  await audit(page, device, 'dark', 'home-empty');
  const starter = page.getByRole('button', { name: 'Add starter collection', exact: true });
  await starter.click();
  // "Continue learning" also shows on the empty Home; wait until the collection is stored.
  await starter.waitFor({ state: 'detached' });
  await page.waitForFunction(
    () =>
      new Promise((resolve) => {
        const open = indexedDB.open('kotoba');
        open.onsuccess = () => {
          const count = open.result.transaction('packs').objectStore('packs').count();
          count.onsuccess = () => resolve(count.result > 0);
        };
      }),
  );
  for (const theme of ['dark', 'light']) {
    await page.goto(`${origin}/settings`);
    await page.getByLabel('Theme', { exact: true }).selectOption(theme);
    await page.locator(`html[data-theme=${theme}]`).waitFor({ state: 'attached' });
    for (const route of ['', 'practice', 'vocabulary', 'packs', 'packs/folders', 'statistics']) {
      await page.goto(`${origin}/${route}`);
      await audit(page, device, theme, route.replace('/', '-') || 'home');
    }
    for (const section of sections) {
      await page.goto(`${origin}/settings?section=${section}`);
      await audit(page, device, theme, `settings-${section}`);
    }
    await page.goto(`${origin}/packs/folders`);
    await page.locator('.pack-card').first().waitFor();
    await page.getByRole('link', { name: 'Overview', exact: true }).first().click();
    await audit(page, device, theme, 'pack-overview');
    await page.goto(`${origin}/packs/folders`);
    // The primary pack action is labelled by learning stage (start, continue, resume…).
    await page.locator('.pack-card .pack-bottom-actions .btn-primary').first().click();
    await page.locator('.practice-active, .question-area').first().waitFor();
    await audit(page, device, theme, 'guided-activity');
    const advance = page.getByRole('button', { name: /^Continue|Start practice/ }).first();
    if (await advance.count()) {
      await advance.click();
      await audit(page, device, theme, 'guided-next');
    }
  }
}
