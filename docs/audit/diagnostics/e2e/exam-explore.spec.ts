// Audit-only exploratory capture of the v0.14.4 sectioned official exam (2026-12-10).
// Synthetic pack only. Screenshots go to docs/audit/screenshots/exam/ for manual review.
import { test, expect, confirmDialog, type Page } from '../../../../e2e/fixtures';
import { examReadyFixture, rows, seedPack } from '../../../../e2e/exam-fixture';
import type { Session } from '../../../../src/domain/models';

const out = 'docs/audit/screenshots/exam/';
const devices = [
  { name: 'phone', width: 412, height: 915, touch: true },
  { name: 'tablet', width: 820, height: 1180, touch: true },
  { name: 'desktop', width: 1440, height: 900, touch: false },
];

async function theme(page: Page, value: 'dark' | 'light') {
  await page.evaluate(
    (theme) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('kotoba');
        open.onsuccess = () => {
          const tx = open.result.transaction('settings', 'readwrite');
          const store = tx.objectStore('settings');
          const all = store.getAll();
          all.onsuccess = () => {
            for (const row of all.result) store.put({ ...row, theme });
          };
          tx.oncomplete = () => {
            open.result.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    value,
  );
}

for (const device of devices)
  for (const mode of ['dark', 'light'] as const)
    test(`exam journey ${device.name} ${mode}`, async ({ browser }) => {
      const context = await browser.newContext({
        viewport: { width: device.width, height: device.height },
        deviceScaleFactor: 2,
        hasTouch: device.touch,
        isMobile: device.touch,
        baseURL: 'http://127.0.0.1:4173',
      });
      const page = await context.newPage();
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
      await seedPack(page, examReadyFixture(40));
      await theme(page, mode);
      const shot = (name: string) =>
        page.screenshot({ path: `${out}${device.name}-${mode}-${name}.png`, fullPage: false });
      await page.goto('/packs/synthetic-pack/exam');
      await expect(page.getByRole('button', { name: 'Begin exam' })).toBeEnabled();
      await shot('entrance');
      await page.getByRole('button', { name: 'Begin exam' }).click();
      await expect(page.locator('.exam-transition')).toBeVisible();
      await shot('transition');
      await page.locator('.exam-transition').getByRole('button', { name: 'Continue' }).click();
      await page.getByLabel('Your answer').fill('exam meaning 3');
      await shot('meaning-recall');
      // Move to the word-building section through its first marker.
      const session = (await rows<Session>(page, 'sessions')).find(
        (s) => s.status === 'active' && s.exam,
      )!;
      const building = session.questions.findIndex((q) => q.exercise === 'word-building');
      await page.getByRole('button', { name: new RegExp(`^Question ${building + 1},`) }).click();
      const transition = page.locator('.exam-transition');
      if (await transition.isVisible())
        await transition.getByRole('button', { name: 'Continue' }).click();
      await page.waitForTimeout(300);
      await shot('word-building');
      // Open the submit confirmation from the header or bottom control.
      await page
        .getByRole('button', { name: /^Submit exam/ })
        .first()
        .click();
      await expect(page.locator('.confirm-dialog')).toBeVisible();
      await page.waitForTimeout(500);
      await shot('submit-confirmation');
      await confirmDialog(page, /Submit/);
      await expect(page.getByText(/Results by section/i).first()).toBeVisible();
      await page.waitForTimeout(300);
      await shot('results');
      await page.screenshot({
        path: `${out}${device.name}-${mode}-results-full.png`,
        fullPage: true,
      });
      // Horizontal overflow on any captured screen is a layout defect.
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
      expect(errors).toEqual([]);
      await context.close();
    });
