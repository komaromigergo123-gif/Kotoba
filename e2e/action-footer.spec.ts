import { test, expect, type Page } from './fixtures';
import type { Locator } from '@playwright/test';
import { navigationInset, seed } from './exercise-fixture';

// v0.14.11 (D26): on phones the primary action, Reveal answer and Undo/Finish session form a
// footer that stays at the bottom of the screen while the exercise scrolls; nothing it covers is
// unreachable, controls never touch, and wrapped button labels stay centered.

async function phone(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { bottom: navigationInset } });
}
const box = async (locator: Locator) => (await locator.boundingBox())!;
const footer = (page: Page) => page.locator('.exercise-footer');

/** Footer controls keep a gap between them and stay above the simulated system controls. */
async function expectFooter(page: Page) {
  const height = await page.evaluate(() => innerHeight);
  const buttons = await footer(page).getByRole('button').all();
  const boxes = await Promise.all(buttons.map(box));
  for (const b of boxes) {
    expect(b.height).toBeGreaterThanOrEqual(44);
    expect(b.y + b.height).toBeLessThanOrEqual(height - navigationInset);
    expect(b.y).toBeGreaterThanOrEqual(0);
  }
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) {
      const [a, b] = [boxes[i], boxes[j]];
      const apart =
        a.y + a.height + 4 <= b.y ||
        b.y + b.height + 4 <= a.y ||
        a.x + a.width + 4 <= b.x ||
        b.x + b.width + 4 <= a.x;
      expect(apart, `footer controls ${i} and ${j} touch`).toBe(true);
    }
}

for (const theme of ['dark', 'light'] as const)
  for (const [width, height] of [
    [320, 568],
    [390, 844],
  ] as const)
    test(`${width}×${height} ${theme}: the footer stays visible and covers nothing`, async ({
      page,
    }, info) => {
      await phone(page, width, height);
      await seed(page, 'sentence-completion', false, undefined, undefined, theme);
      const check = footer(page).getByRole('button', { name: 'Check answer', exact: true });
      await expect(check).toBeInViewport({ ratio: 1 });
      await expect(footer(page).getByRole('button', { name: 'Reveal answer' })).toBeVisible();
      // Reveal answer directly below Check answer, Finish session below both.
      const [c, r, f] = await Promise.all(
        [
          check,
          page.getByRole('button', { name: 'Reveal answer' }),
          page.locator('.mobile-finish-session'),
        ].map(box),
      );
      expect(r.y).toBeGreaterThan(c.y + c.height);
      expect(f.y).toBeGreaterThan(r.y + r.height);
      await expectFooter(page);
      // The answer field stays above the footer and Check answer keeps its form.
      const field = page.getByLabel('Your answer');
      expect((await box(field)).y + (await box(field)).height).toBeLessThanOrEqual(
        (await box(footer(page))).y,
      );
      await field.fill('ちがう');
      await page.keyboard.press('Enter');
      const feedback = page.locator('.feedback-incorrect');
      await expect(feedback).toBeVisible();
      const next = footer(page).getByRole('button', { name: 'Continue', exact: true });
      await expect(next).toBeInViewport({ ratio: 1 });
      await expect(page.getByRole('button', { name: 'Continue' })).toHaveCount(1);
      await expect(footer(page).getByRole('button', { name: 'Check answer' })).toHaveCount(0);
      // Contextual actions stay in the feedback.
      await expect(feedback.getByRole('button', { name: 'Accept manually' })).toBeVisible();
      await expect(feedback.getByRole('button', { name: 'Edit word' })).toBeVisible();
      await expectFooter(page);
      // Scrolled to the end, the feedback ends above the footer; the footer stays in place.
      await page.evaluate(() => scrollTo(0, document.scrollingElement!.scrollHeight));
      await expect(next).toBeInViewport({ ratio: 1 });
      const end = await box(feedback);
      expect(end.y + end.height).toBeLessThanOrEqual((await box(footer(page))).y + 0.5);
      expect(end.y + end.height).toBeLessThanOrEqual((await box(next)).y - 7.5);
      await page.evaluate(() => scrollTo(0, 0));
      await expect(next).toBeInViewport({ ratio: 1 });
      await expect(page.locator('.exercise-header')).toBeInViewport();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
      ).toBeLessThanOrEqual(1);
      await page.screenshot({ path: info.outputPath('feedback.png') });
      await next.click();
      await expect(feedback).toHaveCount(0);
    });

test('an open keyboard keeps the answer field and Check answer above it', async ({ page }) => {
  await phone(page, 390, 844);
  await seed(page, 'ja-en-type');
  const field = page.getByLabel('Your answer');
  await field.focus();
  // The keyboard resizes the content (interactive-widget=resizes-content), as in keyboard.spec.ts.
  await page.setViewportSize({ width: 390, height: 430 });
  await field.fill('w');
  const check = footer(page).getByRole('button', { name: 'Check answer', exact: true });
  await expect(check).toBeInViewport({ ratio: 1 });
  await expect(field).toBeInViewport({ ratio: 1 });
  const f = await box(field);
  expect(f.y + f.height).toBeLessThanOrEqual((await box(footer(page))).y + 0.5);
  await expect(field).toBeFocused();
  // Closing it restores the layout.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(check).toBeInViewport({ ratio: 1 });
  await expectFooter(page);
});

test('Mental recall: Check answer and the ratings sit in the footer', async ({ page }) => {
  await phone(page, 390, 844);
  await seed(page, 'mental');
  const reveal = footer(page).getByRole('button', { name: 'Check answer', exact: true });
  await expect(reveal).toBeInViewport({ ratio: 1 });
  await reveal.click();
  const ratings = footer(page).locator('.recall-ratings').getByRole('button');
  // Did not know and Knew it (v0.16.6).
  await expect(ratings).toHaveCount(2);
  for (const rating of await ratings.all()) await expect(rating).toBeInViewport({ ratio: 1 });
  await expectFooter(page);
});

test('desktop keeps its actions in place and an empty footer', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await seed(page, 'ja-en-type');
  await expect(
    page.locator('.answer-form').getByRole('button', { name: 'Check answer' }),
  ).toBeVisible();
  await expect(page.locator('.exercise-footer-slot:not(:empty)')).toHaveCount(0);
});

for (const width of [320, 1280])
  test(`${width}px: wrapped feedback actions keep centered labels and balanced padding`, async ({
    page,
  }) => {
    if (width < 600) await phone(page, width, 700);
    else await page.setViewportSize({ width, height: 900 });
    await seed(page, 'ja-en-type');
    await page.getByLabel('Your answer').fill('not this');
    await page.keyboard.press('Enter');
    const action = page.getByRole('button', { name: 'Accept & save alternative', exact: true });
    await expect(action).toBeVisible();
    for (const button of await page.locator('.feedback .btn-ghost').all()) {
      const metrics = await button.evaluate((node) => {
        const style = getComputedStyle(node);
        const range = document.createRange();
        range.selectNodeContents(node);
        const rects = [...range.getClientRects()].filter((r) => r.width > 1);
        const outer = node.getBoundingClientRect();
        // Each line of the label (icon and text together) is centered in the button.
        const lines = new Map<number, [number, number]>();
        for (const r of rects) {
          const key = Math.round(r.top + r.height / 2);
          const line = [...lines.keys()].find((y) => Math.abs(y - key) < 8) ?? key;
          const [left, right] = lines.get(line) ?? [r.left, r.right];
          lines.set(line, [Math.min(left, r.left), Math.max(right, r.right)]);
        }
        return {
          padding: [parseFloat(style.paddingLeft), parseFloat(style.paddingRight)],
          offsets: [...lines.values()].map(
            ([left, right]) => (left + right) / 2 - (outer.left + outer.width / 2),
          ),
          lines: lines.size,
          align: style.textAlign,
        };
      });
      expect(metrics.padding[0]).toBe(metrics.padding[1]);
      expect(metrics.align).toBe('center');
      for (const offset of metrics.offsets) expect(Math.abs(offset)).toBeLessThan(1.5);
    }
  });
