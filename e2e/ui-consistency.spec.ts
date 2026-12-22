import { test, expect, addStarter, type Page, type Locator } from './fixtures';

/** Phase 3 shared-control invariants (U03, U05, U07–U10, U13). */

/** Number of rendered text lines in an element (one rect per line box). */
async function lines(locator: Locator) {
  return locator.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const tops = new Set<number>();
    for (const rect of range.getClientRects()) if (rect.width > 1) tops.add(Math.round(rect.top));
    return tops.size;
  });
}

/** Measure rendered targets and probe only within the visible scrollport. */
function targetProblems(page: Page, selector: string) {
  return page.evaluate((selector) => {
    const problems: string[] = [];
    const navigation = document.querySelector('.sidebar')?.getBoundingClientRect();
    const controls = 'button, a[href], label, input, select, [role="button"]';
    for (const element of document.querySelectorAll<HTMLElement>(selector)) {
      const target = element.closest('label') ?? element;
      const rect = target.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      const dialog = target.closest('.dialog-content')?.getBoundingClientRect();
      const left = Math.max(0, dialog?.left ?? 0, rect.left);
      const right = Math.min(innerWidth, dialog?.right ?? innerWidth, rect.right);
      // Fixed phone navigation defines where the page scrollport ends. Dialogs sit above it.
      const pageBottom = navigation?.bottom === innerHeight ? navigation.top : innerHeight;
      const top = Math.max(0, dialog?.top ?? 0, rect.top);
      const bottom = Math.min(innerHeight, dialog?.bottom ?? pageBottom, rect.bottom);
      if (left >= right || top >= bottom) continue;
      const name =
        element.getAttribute('aria-label') || element.textContent?.trim() || element.tagName;
      if (rect.width < 43.5 || rect.height < 43.5)
        problems.push(`${name}: ${rect.width}x${rect.height}`);
      const x = (left + right) / 2;
      const y = (top + bottom) / 2;
      for (const [px, py] of [
        [x, y],
        [Math.min(left + 2, x), y],
        [Math.max(right - 2, x), y],
        [x, Math.min(top + 2, y)],
        [x, Math.max(bottom - 2, y)],
      ]) {
        const hit = document.elementFromPoint(px, py);
        const other = hit?.closest(controls);
        if (other && !target.contains(other)) {
          const blocker =
            other.getAttribute('aria-label') || other.textContent?.trim() || other.tagName;
          problems.push(`${name}: ${Math.round(px)},${Math.round(py)} hits ${blocker}`);
        } else if (px === x && py === y && !target.contains(hit)) {
          problems.push(`${name}: visible centre is obstructed`);
        }
      }
    }
    return problems;
  }, selector);
}

async function usableTargets(page: Page, selector: string) {
  expect(await targetProblems(page, selector)).toEqual([]);
}

test('U07: Settings categories keep whole-word labels on phones and a single rail on desktop', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/settings');
  const nav = page.getByRole('navigation', { name: 'Settings sections' });
  // v0.16.6: below the desktop rail, Settings opens on a list of category rows.
  const rows = nav.getByRole('link');
  for (const width of [360, 390, 412, 600, 768]) {
    await page.setViewportSize({ width, height: 800 });
    // Phones leave Keyboard out (v0.17.0, 74).
    await expect(rows).toHaveCount(width <= 600 ? 6 : 7);
    for (const button of await rows.all()) {
      expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      const label = button.locator('span');
      expect(await lines(label), `${await button.textContent()} at ${width}px`).toBe(1);
      expect(await button.evaluate((b) => b.scrollWidth <= b.clientWidth + 1)).toBe(true);
    }
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
    ).toBeLessThanOrEqual(1);
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  const buttons = nav.getByRole('button');
  await expect(buttons).toHaveCount(7);
  const lefts = new Set<number>();
  for (const button of await buttons.all()) lefts.add(Math.round((await button.boundingBox())!.x));
  expect(lefts.size).toBe(1);
});

test('U08 (v0.14.5, v0.16.5): every introduction keeps the same two familiarity choices, the final one with a quiet practice note', async ({
  page,
}) => {
  test.setTimeout(90000);
  await addStarter(page);
  await page.goto('/packs/folders');
  await page.locator('.pack-card .pack-main-actions .btn-primary').first().click();
  const note = page.locator('.final-introduction-note');
  const progress = page.locator('.discovery-question');
  const ratings = page.locator('.recall-ratings > .btn');
  const describe = () =>
    ratings.evaluateAll((buttons) =>
      buttons.map((b) => ({
        name: b.getAttribute('aria-label') ?? b.firstChild?.textContent?.trim(),
        className: b.className,
        primary: b.hasAttribute('data-practice-primary'),
        description: b.getAttribute('aria-description'),
      })),
    );
  let first: Awaited<ReturnType<typeof describe>> | undefined;
  for (let i = 0; i < 20; i++) {
    await page
      .getByRole('button', { name: /^Continue/ })
      .first()
      .click();
    await page.locator('.recall-ratings').waitFor();
    const current = await describe();
    first ??= current;
    expect(current).toEqual(first);
    if (await note.isVisible()) break;
    const prompt = (await progress.locator('h2').textContent())!;
    await ratings.nth(0).click();
    await expect(progress.locator('h2')).not.toHaveText(prompt);
  }
  expect(first!.map(({ name }) => name)).toEqual(['Unfamiliar', 'Already familiar']);
  expect(first!.every(({ primary, description }) => !primary && !description)).toBe(true);
  await expect(note).toHaveText('Practice begins after this word.');
  await expect(page.getByRole('button', { name: 'Start practice', exact: true })).toHaveCount(0);
  await expect(page.locator('.start-practice-label')).toHaveCount(0);
  for (const width of [1440, 1000, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    // On phones the ratings and note move into the action footer (v0.14.11).
    await expect(
      page.locator(
        width <= 600
          ? '.exercise-footer .final-introduction-note'
          : '.question-area .final-introduction-note',
      ),
    ).toBeVisible();
    const heights = await ratings.evaluateAll((buttons) =>
      buttons.map((b) => Math.round(b.getBoundingClientRect().height)),
    );
    expect(new Set(heights).size, `heights at ${width}px: ${heights}`).toBe(1);
    const box = (await note.boundingBox())!;
    const row = (await page.locator('.recall-ratings').boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(row.y + row.height - 1);
    expect(
      await note.evaluate((n) => parseFloat(getComputedStyle(n).fontSize)),
    ).toBeGreaterThanOrEqual(12);
  }
});

test('U03: Vocabulary details keeps the speaker beside, not inside, the heading', async ({
  page,
}) => {
  await addStarter(page);
  await page.goto('/vocabulary');
  await page.locator('.word-link').first().click();
  const dialog = page.getByRole('dialog', { name: 'Vocabulary details' });
  const title = dialog.locator('.word-title');
  const heading = title.getByRole('heading');
  const japanese = (await heading.textContent())!.trim();
  await expect(dialog.getByRole('heading', { name: japanese, exact: true })).toBeVisible();
  await expect(heading.locator('button')).toHaveCount(0);
  const speaker = title.getByRole('button', { name: 'Pronounce word' });
  const [h, s] = [(await heading.boundingBox())!, (await speaker.boundingBox())!];
  expect(s.x - (h.x + h.width)).toBeLessThan(32);
  expect(Math.abs(s.y + s.height / 2 - (h.y + h.height / 2))).toBeLessThan(h.height / 2);
});

test('U01: Vocabulary details shows and selects familiarity with the shared labels', async ({
  page,
}) => {
  await addStarter(page);
  await page.goto('/vocabulary');
  await page.locator('.word-link').first().click();
  const details = page.getByRole('dialog', { name: 'Vocabulary details' });
  await expect(details.getByText('Familiarity: Not marked')).toBeVisible();
  const options = details.locator('button[aria-pressed]', { hasText: /familiar/i });
  await expect(options).toHaveText(['Unfamiliar', 'Partially familiar', 'Already familiar']);
  for (const option of await options.all())
    await expect(option).toHaveAttribute('aria-pressed', 'false');
  await details.getByRole('button', { name: 'Partially familiar' }).click();
  await expect(details.getByText('Familiarity: Partially familiar')).toBeVisible();
  await expect(details.getByRole('button', { name: 'Partially familiar' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await details.getByRole('button', { name: 'Clear familiarity' }).click();
  await expect(details.getByText('Familiarity: Not marked')).toBeVisible();
});

test('U16: every Vocabulary row action stays visible at tablet widths', async ({ page }) => {
  await addStarter(page);
  await page.goto('/vocabulary');
  await page.locator('.word-link').first().waitFor();
  for (const width of [641, 700, 850, 999, 1000]) {
    await page.setViewportSize({ width, height: 900 });
    const table = page.locator('.vocabulary-table');
    expect(await table.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    const bounds = (await table.boundingBox())!;
    const actions = page
      .locator('.vocabulary-table tbody tr')
      .first()
      .locator('.row-actions button');
    await expect(actions).toHaveCount(4);
    for (const box of await actions.evaluateAll((buttons) =>
      buttons.map((b) => b.getBoundingClientRect().toJSON() as DOMRect),
    ))
      expect(box.right, `${width}px`).toBeLessThanOrEqual(bounds.x + bounds.width);
    // Meaning tags wrap between words, never inside one.
    for (const chip of await page.locator('.vocabulary-table .tag-chip').all())
      expect(
        await chip.evaluate((el) => {
          const range = document.createRange();
          range.selectNodeContents(el);
          return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size;
        }),
      ).toBe(1);
  }
});

test.describe('touch layouts', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('U05, U09, U10: phone controls offer 44 px hit areas that do not overlap', async ({
    page,
  }) => {
    await addStarter(page);
    await page.goto('/vocabulary');
    await page.locator('.row-actions button').first().waitFor();
    await expect(page.getByRole('button', { name: /^Mark .* as difficult$/ }).first()).toHaveClass(
      /\bicon-button\b/,
    );
    await usableTargets(page, '.row-actions button, .vocab-select input, .pagination button');
    await page.getByRole('button', { name: 'Add word', exact: true }).first().tap();
    const dialog = page.getByRole('dialog');
    await usableTargets(
      page,
      '.dialog-content button, .dialog-content input, .dialog-content select',
    );
    await dialog.getByRole('button', { name: 'Close' }).tap();
    await page.goto('/packs/folders');
    await page.locator('.pack-card').first().waitFor();
    await usableTargets(page, '.folder-breadcrumb a, .pack-card button');
    await page.goto('/settings?section=audio');
    await usableTargets(page, '.settings-content .inline-action, .settings-content input');
  });

  test('the touch probe reports a blocked centre and ignores an offscreen control', async ({
    page,
  }) => {
    await page.goto('/settings');
    await page.evaluate(() => {
      for (const [id, label, top, zIndex] of [
        ['covered-test-control', 'Covered', '100px', '100'],
        ['blocking-test-control', 'Blocker', '100px', '101'],
        ['offscreen-test-control', 'Offscreen', '-100px', '100'],
      ]) {
        const button = document.createElement('button');
        button.id = id;
        button.textContent = label;
        Object.assign(button.style, {
          position: 'fixed',
          left: '50px',
          width: '44px',
          height: '44px',
          top,
          zIndex,
        });
        document.body.append(button);
      }
    });
    const failures = await targetProblems(page, '#covered-test-control, #offscreen-test-control');
    expect(failures).toContain('Covered: 72,122 hits Blocker');
    expect(failures.every((failure) => failure.startsWith('Covered:'))).toBe(true);
  });

  test('U13: a dialog opened without the keyboard shows no Close tooltip or focus ring', async ({
    page,
  }) => {
    await page.goto('/practice?activity=preferences');
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    await expect(dialog).toBeFocused();
    expect(await page.evaluate(() => getComputedStyle(document.activeElement!).outlineStyle)).toBe(
      'none',
    );
    // Keyboard order is unchanged: Tab reaches Close first, Escape closes.
    await page.keyboard.press('Tab');
    await expect(dialog.getByRole('button', { name: 'Close' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await page.getByRole('button', { name: 'Preferences', exact: true }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog').getByRole('button', { name: 'Close' })).toBeFocused();
  });
});
