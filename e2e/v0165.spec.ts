import { mkdirSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { addStarter, confirmDialog, customPractice, expect, readTable, test } from './fixtures';
import type { Session } from '../src/domain/models';

// v0.16.5 (owner issue #17): word exclusion (D38), familiarity credit (D39), the introduction
// layout, simpler Session results and the Account status with guided recovery cleanup.
// Synthetic data and mocked services only.

const shots = process.env.KOTOBA_SHOTS ?? 'artifacts/v0165';
mkdirSync(shots, { recursive: true });
const phone = { width: 390, height: 844 };
const desktop = { width: 1440, height: 1000 };

/** Shows the screen in a theme for its screenshot (the attribute the app's theme sets). */
async function theme(page: Page, value: 'dark' | 'light') {
  await page.evaluate((value) => (document.documentElement.dataset.theme = value), value);
  await settle(page);
}
/** Lets theme transitions and dialog animations finish before a screenshot. */
const settle = (page: Page) => page.waitForTimeout(600);

async function startIntroduction(page: Page) {
  await addStarter(page);
  await page
    .locator('.learning-hero')
    .getByRole('button', { name: 'Start learning', exact: true })
    .click();
  await page.locator('.discovery-question').waitFor();
}
async function reveal(page: Page) {
  await page
    .getByRole('button', { name: /^Continue/ })
    .first()
    .click();
  await page.locator('.recall-ratings').waitFor();
}
const word = (page: Page) => page.locator('.discovery-question h2').first().innerText();

for (const [name, viewport] of [
  ['desktop', desktop],
  ['phone', phone],
] as const)
  test(`introduction offers two centered choices and one secondary row (${name})`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await startIntroduction(page);
    await reveal(page);
    const ratings = page.locator('.recall-ratings');
    await expect(ratings.getByRole('button')).toHaveText([/^Unfamiliar/, /^Already familiar/]);
    await expect(page.getByRole('button', { name: /Partially familiar/ })).toHaveCount(0);
    // Digit 2 (Partially familiar) no longer rates an introduction.
    const before = await word(page);
    await page.keyboard.press('2');
    await expect(page.locator('.recall-ratings')).toBeVisible();
    expect(await word(page)).toBe(before);
    // The two choices are centered within the content.
    const box = (await ratings.boundingBox())!;
    const stage = (await page.locator('.discovery-question').boundingBox())!;
    expect(Math.abs(box.x + box.width / 2 - (stage.x + stage.width / 2))).toBeLessThan(2);
    // Rate the first word so Undo is available, then reveal the next one (water has a sentence).
    await ratings.getByRole('button', { name: /^Unfamiliar/ }).click();
    await reveal(page);
    const row = page.locator('.introduction-secondary');
    await expect(row.getByRole('button', { name: 'Edit word' })).toBeVisible();
    const sentence = row.getByRole('button', { name: 'Edit sentence' });
    if (await sentence.count()) await expect(sentence.locator('svg')).toHaveCount(1);
    const undo = page.getByRole('button', { name: /^Undo/ });
    await expect(undo).toBeEnabled();
    if (name === 'desktop') {
      await expect(row.getByRole('button', { name: /^Undo/ })).toBeVisible();
      const buttons = await row.getByRole('button').evaluateAll((nodes) =>
        nodes.map((node) => {
          const r = node.getBoundingClientRect();
          return { top: r.top, left: r.left, right: r.right };
        }),
      );
      expect(new Set(buttons.map((b) => Math.round(b.top))).size).toBe(1);
      // Undo left, Edit word in the middle, Edit sentence right (v0.17.1, fixed columns).
      const rowBox = (await row.boundingBox())!;
      const edit = (await row.getByRole('button', { name: 'Edit word' }).boundingBox())!;
      expect(Math.abs(edit.x + edit.width / 2 - (rowBox.x + rowBox.width / 2))).toBeLessThan(2);
      expect(buttons.map((b) => b.left)).toEqual(buttons.map((b) => b.left).sort((a, b) => a - b));
    } else {
      // Undo stays in the phone action footer (AGENTS.md).
      await expect(
        page.locator('.exercise-actions').getByRole('button', { name: /^Undo/ }),
      ).toBeVisible();
      await expect(row.getByRole('button', { name: /^Undo/ })).toHaveCount(0);
    }
    for (const scheme of ['dark', 'light'] as const) {
      await theme(page, scheme);
      await page.screenshot({
        path: `${shots}/introduction-${name}-${scheme}.png`,
        fullPage: true,
      });
    }
  });

test('Already familiar grants recognition credit; Undo withdraws it', async ({ page }) => {
  await startIntroduction(page);
  await reveal(page);
  await page.getByRole('button', { name: /^Already familiar/ }).click();
  const credits = async () =>
    (await readTable<{ key: string }>(page, 'metadata')).filter((row) =>
      row.key.startsWith('familiarity-credit:'),
    );
  await expect.poll(async () => (await credits()).length).toBe(1);
  expect(await readTable(page, 'attempts')).toEqual([]);
  await page.getByRole('button', { name: /^Undo/ }).click();
  await expect.poll(async () => (await credits()).length).toBe(0);
});

for (const [name, viewport] of [
  ['desktop', desktop],
  ['phone', phone],
] as const)
  test(`Exclude from practice during an introduction and restore it in Vocabulary (${name})`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await startIntroduction(page);
    const progress = page.locator('.exercise-progress');
    await expect(progress).toContainText('1 / 10');
    await reveal(page);
    const excluded = await word(page);
    await page
      .locator('.introduction-secondary')
      .getByRole('button', { name: 'Edit word' })
      .click();
    const editor = page.locator('.editor-dialog');
    // In the Edit word footer (v0.16.8).
    await expect(editor.getByRole('button', { name: 'Exclude from practice' })).toBeVisible();
    await settle(page);
    await page.screenshot({ path: `${shots}/edit-word-exclude-${name}.png` });
    await editor.getByRole('button', { name: 'Exclude from practice' }).click();
    await expect(page.locator('.confirm-dialog')).toContainText('Progress', { ignoreCase: true });
    await settle(page);
    await page.screenshot({ path: `${shots}/exclude-confirm-${name}.png` });
    await confirmDialog(page, 'Exclude');
    // The introduction continues with the next word and one word fewer.
    await expect(progress).toContainText('1 / 9');
    expect(await word(page)).not.toBe(excluded);
    await page.goto('/vocabulary');
    await page.getByRole('button', { name: 'Show excluded' }).click();
    const rows = page.locator('tbody tr');
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText(excluded);
    await expect(rows.first()).toContainText('Excluded from');
    await page.screenshot({ path: `${shots}/vocabulary-excluded-${name}.png`, fullPage: true });
    await rows
      .first()
      .getByRole('button', { name: `Restore ${excluded} to practice` })
      .click();
    await expect(page.getByRole('button', { name: 'Show excluded' })).toHaveCount(0);
    const metadata = await readTable<{ key: string }>(page, 'metadata');
    expect(metadata.filter((row) => row.key.startsWith('pack-exclusion:'))).toEqual([]);
  });

for (const [name, viewport] of [
  ['desktop', desktop],
  ['phone', phone],
] as const)
  test(`Session results without Undo or the difficult list; Review mistakes only after one (${name})`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await addStarter(page);
    for (const correct of [true, false]) {
      const setup = await customPractice(page, ['Type the meaning'], { count: 1 });
      await setup.getByRole('button', { name: 'Start practice', exact: true }).click();
      await page.getByLabel('Your answer').waitFor();
      const active = (await readTable<Session>(page, 'sessions')).find(
        (session) => session.status === 'active',
      )!;
      await page
        .getByLabel('Your answer')
        .fill(correct ? active.questions[0].expected[0] : 'synthetic wrong answer');
      await page.getByRole('button', { name: /^Check answer/ }).click();
      await page.getByRole('button', { name: /^Continue/ }).click();
      await expect(page.getByRole('heading', { name: 'Session results' })).toBeVisible();
      await expect(page.getByRole('button', { name: /^Undo/ })).toHaveCount(0);
      await expect(page.getByRole('button', { name: /Difficult words list/ })).toHaveCount(0);
      // One wrong answer does not make a word difficult: without difficult words the action
      // is absent rather than disabled at zero.
      await expect(page.getByRole('button', { name: /^Practice difficult words/ })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Review mistakes' })).toHaveCount(
        correct ? 0 : 1,
      );
      await settle(page);
      await page.screenshot({
        path: `${shots}/results-${correct ? 'no-mistakes' : 'mistake'}-${name}.png`,
        fullPage: true,
      });
    }
  });

// The v0.16.5 Account cases (Advanced options and the recovery cleanup) are superseded by the
// v0.16.6 Account and Saved backups journeys in e2e/v0166-settings.spec.ts (issue #18 §1–2).
