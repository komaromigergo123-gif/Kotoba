import { mkdirSync } from 'node:fs';
import { expect, readTable, test, type Page } from './fixtures';
import { seed } from './exercise-fixture';
import type { Attempt, Question } from '../src/domain/models';

// v0.16.6 (owner issue #18 §6): one centered secondary row (Edit word, Edit sentence, Undo) on
// ordinary feedback and Flashcards reveal screens, Continue centered beneath; Undo stays in the
// phone action footer; Flashcards rate Did not know or Knew it. Synthetic data only.

const shots = process.env.KOTOBA_SHOTS ?? 'artifacts/v0166';
mkdirSync(shots, { recursive: true });
const phone = { width: 390, height: 844 };
const desktop = { width: 1440, height: 900 };
const layouts = [
  ['desktop', desktop],
  ['phone', phone],
] as const;

async function theme(page: Page, value: 'dark' | 'light') {
  await page.evaluate((value) => (document.documentElement.dataset.theme = value), value);
  await page.waitForTimeout(400);
}
async function shoot(page: Page, name: string) {
  for (const scheme of ['dark', 'light'] as const) {
    await theme(page, scheme);
    await page.screenshot({ path: `${shots}/${name}-${scheme}.png`, fullPage: true });
  }
}
const center = (box: { x: number; width: number }) => box.x + box.width / 2;

/** The row's buttons share one line and sit centered in the row and in the feedback. */
async function expectCenteredRow(page: Page, container: string) {
  const row = page.locator(`${container} .feedback-secondary`);
  const boxes = await row.getByRole('button').evaluateAll((nodes) =>
    nodes.map((node) => {
      const r = node.getBoundingClientRect();
      return { top: r.top, left: r.left, right: r.right, height: r.height };
    }),
  );
  // One line: every button's vertical middle within 2 px (an enabled Undo carries a keycap).
  const middles = boxes.map((b) => b.top + b.height / 2);
  expect(Math.max(...middles) - Math.min(...middles)).toBeLessThan(2);
  for (let i = 1; i < boxes.length; i++)
    expect(boxes[i].left - boxes[i - 1].right).toBeGreaterThanOrEqual(8);
  const rowBox = (await row.boundingBox())!;
  const left = Math.min(...boxes.map((b) => b.left));
  const right = Math.max(...boxes.map((b) => b.right));
  expect(Math.abs(left - rowBox.x - (rowBox.x + rowBox.width - right))).toBeLessThan(2);
  return { rowBox, mid: (left + right) / 2 };
}

for (const [name, viewport] of layouts)
  test(`ordinary feedback: one centered row with Undo, Continue beneath (${name})`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    const question: Question = await seed(page, 'ja-en-type');
    await page.getByLabel('Your answer').fill('definitely wrong');
    await page.getByRole('button', { name: /^Check answer/ }).click();
    const feedback = page.locator('.feedback');
    await expect(feedback).toContainText('Incorrect');
    const row = feedback.locator('.feedback-secondary');
    await expect(row.getByRole('button', { name: 'Edit word' })).toBeVisible();
    if (question.example)
      await expect(row.getByRole('button', { name: 'Edit sentence' }).locator('svg')).toHaveCount(
        1,
      );
    const continueButton = page.getByRole('button', { name: /^Continue/ });
    await expect(continueButton).toBeVisible();
    const undo = page.getByRole('button', { name: /^Undo/ });
    await expect(undo).toHaveCount(1);
    await expect(undo).toBeEnabled();
    if (name === 'desktop') {
      await expect(row.getByRole('button', { name: /^Undo/ })).toBeVisible();
      await expect(
        page.locator('.exercise-actions').getByRole('button', { name: /^Undo/ }),
      ).toHaveCount(0);
      const { rowBox, mid } = await expectCenteredRow(page, '.feedback');
      const box = (await feedback.boundingBox())!;
      expect(Math.abs(mid - center(box))).toBeLessThan(2);
      const next = (await continueButton.boundingBox())!;
      expect(next.y).toBeGreaterThanOrEqual(rowBox.y + rowBox.height);
      expect(Math.abs(center(next) - center(box))).toBeLessThan(2);
    } else {
      // Phone: Undo stays in the persistent action footer; Continue is reachable without scrolling.
      await expect(
        page.locator('.exercise-actions').getByRole('button', { name: /^Undo/ }),
      ).toBeVisible();
      await expect(row.getByRole('button', { name: /^Undo/ })).toHaveCount(0);
      await expect(continueButton).toBeInViewport({ ratio: 1 });
      await expect(
        page.locator('.exercise-footer').getByRole('button', { name: /^Continue/ }),
      ).toBeVisible();
    }
    await shoot(page, `feedback-${name}`);
    // Undo returns the question; on desktop the bottom row takes Undo back once feedback is gone.
    await undo.click();
    await expect(page.getByLabel('Your answer')).toBeEnabled();
    await expect(page.locator('.feedback-secondary')).toHaveCount(0);
  });

for (const [name, viewport] of layouts)
  test(`Flashcards offer Did not know and Knew it; the 2 key rates nothing (${name})`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await seed(page, 'mental');
    await page.getByRole('button', { name: /^Check answer/ }).click();
    const ratings = page.locator('.recall-ratings').getByRole('button');
    await expect(ratings).toHaveText([/^Did not know/, /^Knew it/]);
    await expect(page.getByRole('button', { name: /Partially knew/ })).toHaveCount(0);
    // The two choices keep their keys 1 and 3.
    // Phones render no shortcut hints (v0.17.0, 74); the keys still work below.
    if (name === 'phone') await expect(ratings.locator('kbd')).toHaveCount(0);
    else {
      await expect(ratings.first().locator('kbd')).toHaveText('1');
      await expect(ratings.last().locator('kbd')).toHaveText('3');
    }
    await page.keyboard.press('2');
    await page.waitForTimeout(300);
    await expect(ratings).toHaveCount(2);
    expect(await readTable<Attempt>(page, 'attempts')).toEqual([]);
    // The reveal screen's row: Edit word (and Edit sentence) centered, no Undo yet.
    const row = page.locator('.feedback-secondary');
    await expect(row.getByRole('button', { name: 'Edit word' })).toBeVisible();
    if (name === 'desktop') await expectCenteredRow(page, '.question-area');
    await shoot(page, `flashcards-${name}`);
    await page.keyboard.press('3');
    await expect
      .poll(async () => (await readTable<Attempt>(page, 'attempts')).map((a) => a.assessment))
      .toEqual(['knew']);
    // Reload keeps the saved session; Undo restores the first card and its two choices.
    await page.reload();
    const undo = page.getByRole('button', { name: /^Undo/ });
    await expect(undo).toBeEnabled();
    await undo.click();
    await expect.poll(async () => (await readTable<Attempt>(page, 'attempts')).length).toBe(0);
    // The restored card is still revealed, with the same two choices.
    await expect(ratings).toHaveText([/^Did not know/, /^Knew it/]);
    await ratings.last().click();
    await expect.poll(async () => (await readTable<Attempt>(page, 'attempts')).length).toBe(1);
    // The second card revealed: the row carries Undo on wider layouts, the footer on phones.
    await page.getByRole('button', { name: /^Check answer/ }).click();
    await expect(ratings).toHaveCount(2);
    if (name === 'desktop') {
      await expect(row.getByRole('button', { name: /^Undo/ })).toBeVisible();
      await expectCenteredRow(page, '.question-area');
    } else
      await expect(
        page.locator('.exercise-actions').getByRole('button', { name: /^Undo/ }),
      ).toBeVisible();
    await shoot(page, `flashcards-undo-${name}`);
    // Revealing the next card does not block Undo of the previous rating (v0.16.6 regression).
    const undoHere = (name === 'desktop' ? row : page.locator('.exercise-actions')).getByRole(
      'button',
      { name: /^Undo/ },
    );
    await expect(undoHere).toBeEnabled();
    await undoHere.click();
    await expect.poll(async () => (await readTable<Attempt>(page, 'attempts')).length).toBe(0);
    await expect(ratings).toHaveText([/^Did not know/, /^Knew it/]);
    await ratings.last().click();
    await expect.poll(async () => (await readTable<Attempt>(page, 'attempts')).length).toBe(1);
    await page.getByRole('button', { name: /^Check answer/ }).click();
    await expect(ratings).toHaveCount(2);
    await page.keyboard.press('1');
    await expect
      .poll(async () =>
        (await readTable<Attempt>(page, 'attempts')).map((a) => a.assessment).sort(),
      )
      .toEqual(['did-not-know', 'knew']);
    // Completed results keep Undo removed.
    await expect(page.getByRole('heading', { name: 'Session results' })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Undo/ })).toHaveCount(0);
  });

test('a protected exam shows no secondary row', async ({ page }) => {
  await page.setViewportSize(desktop);
  await seed(page, 'ja-en-type', true);
  await page.getByLabel('Your answer').fill('anything');
  await page.keyboard.press('Enter');
  await expect(page.locator('.feedback-secondary')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Edit word' })).toHaveCount(0);
});
