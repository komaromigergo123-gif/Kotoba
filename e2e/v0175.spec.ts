import { test, expect, readTable, addStarter, type Page } from './fixtures';
import { guidedFixture } from '../src/guided/fixture';
import { seedPack } from './exam-fixture';
import { defaultConfig, type Session } from '../src/domain/models';
import { registry, seeded } from '../src/practice/exercises';

async function capture(page: Page, name: string) {
  for (const theme of ['dark', 'light']) {
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
    await page.screenshot({
      path: `artifacts/v0175/${name}-${page.viewportSize()!.width}-${theme}.png`,
      animations: 'disabled',
    });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      page.viewportSize()!.width,
    );
    expect(
      await page
        .locator('[role=dialog]:visible')
        .evaluateAll((nodes) => nodes.every((el) => el.scrollWidth <= el.clientWidth + 1)),
    ).toBe(true);
  }
}
for (const width of [1440, 360]) {
  test.describe('v0175 ' + width, () => {
    test.use({ viewport: { width, height: 860 }, hasTouch: width === 360 });
    test('Custom and Already familiar previews are interactive and private', async ({ page }) => {
      await addStarter(page);
      await page.goto('/practice?activity=custom');
      const setup = page.getByRole('dialog', { name: 'Custom practice' });
      await expect(setup.getByLabel('Question count')).toHaveValue('10');
      await capture(page, 'custom');
      await setup.getByLabel('Question count').fill('12');
      await setup.locator('summary').click();
      const checkbox = setup.getByLabel('Type the meaning', { exact: true });
      await expect(checkbox).toBeChecked();
      const link = setup.getByRole('button', { name: 'Preview Type the meaning' });
      await link.scrollIntoViewIfNeeded();
      await capture(page, 'exercises');
      await link.click();
      const preview = page.getByRole('dialog', { name: 'Type the meaning' });
      await preview.getByRole('textbox').fill('water');
      await preview.getByRole('button', { name: 'Check answer' }).click();
      await expect(preview.locator('.feedback')).toContainText('Correct');
      await capture(page, 'preview');
      await page.keyboard.press('Escape');
      await expect(checkbox).toBeChecked();
      await expect(setup.getByLabel('Question count')).toHaveValue('12');
      await setup.getByRole('button', { name: 'Save as Quick default' }).click();
      await expect(setup).toHaveCount(0);
      await expect(page.locator('.learning-hero')).toContainText('12 questions');
      await page.goto('/settings?section=learning');
      const toggle = page.getByLabel('Auto-complete · Word building');
      await expect(toggle).toBeChecked();
      await capture(page, 'settings');
      await page.getByRole('button', { name: 'Preview Word building' }).click();
      const tiles = page.getByRole('dialog', { name: 'Word building' });
      await tiles.locator('.word-building-tiles button').filter({ hasText: '水' }).click();
      await tiles.getByRole('button', { name: 'Check answer' }).click();
      await expect(tiles.locator('.feedback')).toContainText('Correct');
      await page.goBack();
      await expect(tiles).toHaveCount(0);
      await expect(toggle).toBeChecked();
      for (const table of ['attempts', 'sessions', 'studyTime', 'packLearning'])
        expect(await readTable(page, table)).toEqual([]);
    });
    test('group and nested Back preserve the overview, pack search and unsaved draft', async ({
      page,
    }) => {
      const f = guidedFixture(43, false);
      await seedPack(page, f);
      await page.goto('/packs');
      await page.getByLabel('Search packs').fill('43-word');
      await page.getByRole('link', { name: 'Overview', exact: true }).first().click();
      const row = page.locator('.group-row').last();
      await row.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      const y = await page.evaluate(() => scrollY);
      await row.click();
      const dialog = page.locator('.group-overview');
      await expect(dialog.locator('.preparation-list li')).toHaveCount(3);
      await capture(page, 'group');
      await dialog.locator('.preparation-edit').first().click();
      const editor = page.locator('.editor-dialog');
      await editor.getByRole('button', { name: /^Packs & practice/ }).click();
      await capture(page, 'nested');
      await editor.getByRole('button', { name: 'Back', exact: true }).click();
      await editor.getByLabel('Japanese', { exact: true }).fill('編集');
      await page.goBack();
      await expect(page.locator('.confirm-dialog')).toBeVisible();
      await page.locator('.confirm-dialog .dialog-actions .btn').last().click();
      await expect(editor).toHaveCount(0);
      await page.goBack();
      await expect(dialog).toHaveCount(0);
      await expect.poll(() => page.evaluate(() => scrollY)).toBeCloseTo(y, 0);
      await expect(page.locator('.preparation-list li')).toHaveCount(43);
      await page.getByRole('button', { name: 'Back', exact: true }).click();
      await expect(page.getByLabel('Search packs')).toHaveValue('43-word');
    });
    test('a valid equivalent is identified before answering and can receive manual credit', async ({
      page,
    }) => {
      const f = guidedFixture(2, false);
      const [a, b] = f.words;
      Object.assign(a, { japanese: '場所', reading: 'ばしょ', meanings: ['place'] });
      Object.assign(b, { japanese: '場', reading: 'ば', meanings: ['place'] });
      const q = registry['word-building'].generate(a, f.words, seeded(3), defaultConfig, 1);
      const session: Session = {
        id: 'place',
        config: defaultConfig,
        questions: [q],
        seed: 3,
        startedAt: a.createdAt,
        status: 'active',
        index: 0,
        resolved: [],
        hintedQuestionIds: [],
        planned: 1,
      };
      await seedPack(page, { ...f, sessions: [session] });
      await page.goto('/practice?session=place');
      await expect(page.locator('.prompt-conflicts')).toContainText('Not 場 (ば)');
      await capture(page, 'hint');
      await page.locator('.word-building-tiles button').filter({ hasText: '場' }).click();
      await page.getByRole('button', { name: 'Check answer' }).click();
      await expect(page.locator('.feedback')).toContainText('No progress added');
      await capture(page, 'equivalent');
      await page.getByRole('button', { name: 'Accept once' }).click();
      await expect(page.locator('.feedback')).toContainText('Accepted manually');
      await page.getByRole('button', { name: 'Undo', exact: true }).click();
      await expect(page.locator('.feedback')).toHaveCount(0);
      expect(await readTable(page, 'attempts')).toEqual([]);
    });
  });
}

test.describe('Short touch screens', () => {
  test.use({ viewport: { width: 360, height: 640 }, hasTouch: true });

  test('Back and pack breadcrumbs have separate hit areas', async ({ page }) => {
    await seedPack(page, guidedFixture(43, false));
    await page.goto('/packs/guided-pack');
    for (const screen of ['pack', 'overview']) {
      // Both routes have the same controls. Wait for the destination before reading either.
      if (screen === 'overview') await expect(page.locator('.overview-page')).toBeVisible();
      const back = page.locator('.page-back');
      await expect(back).toBeVisible();
      const bounds = (await back.boundingBox())!;
      const links = page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link');
      await expect(links).toHaveCount(2);
      for (const link of await links.all()) {
        expect((await link.boundingBox())!.y).toBeGreaterThan(bounds.y + bounds.height);
      }
      await capture(page, screen);
      if (screen === 'pack') await page.getByRole('link', { name: 'Overview', exact: true }).tap();
    }
  });

  test('the focused count clears the sticky actions and accepts touch edits', async ({ page }) => {
    await addStarter(page);
    await page.goto('/practice?activity=custom');
    const setup = page.getByRole('dialog', { name: 'Custom practice' });
    await setup.getByRole('button', { name: '50', exact: true }).focus();
    await page.keyboard.press('Tab');
    const count = setup.getByLabel('Question count');
    await expect(count).toBeFocused();
    await expect(count).toHaveValue('10');
    await expect
      .poll(async () => {
        const field = (await count.boundingBox())!;
        return (await setup.locator('.dialog-actions').boundingBox())!.y - field.y - field.height;
      })
      .toBeGreaterThan(0);
    await count.tap({ timeout: 3000 });
    await count.fill('23');
    await capture(page, 'short-count');
    await setup.getByRole('button', { name: 'Start practice' }).tap();
    await expect(page.getByText('1 / 23', { exact: true })).toBeVisible();
  });
});
