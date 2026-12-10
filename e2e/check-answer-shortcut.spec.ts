import { test, expect, type Page } from './fixtures';
import { seed } from './exercise-fixture';
import type { Attempt } from '../src/domain/models';

/** v0.14.5: Check answer is Enter and Space by default; Space stays text in answer fields. */
async function attempts(page: Page) {
  return page.evaluate(
    () =>
      new Promise<Attempt[]>((resolve, reject) => {
        const open = indexedDB.open('kotoba');
        open.onsuccess = () => {
          const request = open.result.transaction('attempts').objectStore('attempts').getAll();
          request.onsuccess = () => {
            open.result.close();
            resolve(request.result as Attempt[]);
          };
          request.onerror = () => reject(request.error);
        };
      }),
  );
}

const check = (page: Page) => page.getByRole('button', { name: /^Check answer/ });

test('Word building checks the answer with Space after a tile is clicked with the mouse', async ({
  page,
}) => {
  await seed(page, 'word-building');
  const tiles = page.locator('.word-building-tiles button');
  await tiles.first().click();
  // The clicked tile keeps focus; Space must check, not add the tile again or reveal.
  await expect(tiles.first()).toBeFocused();
  await expect(check(page).locator('kbd')).toHaveText('Enter / Space');
  await expect(page.getByRole('button', { name: /^Reveal answer/ }).locator('kbd')).toHaveText(
    'Alt+R / R',
  );
  await page.keyboard.press('Space');
  await expect(page.locator('.feedback')).toBeVisible();
  const [attempt] = await attempts(page);
  expect(attempt.result).not.toBe('revealed');
  expect(attempt.reveal).toBe(false);
  expect(attempt.answer).not.toBe('');
  expect([...attempt.answer]).toHaveLength(1);
  // Feedback: Space continues.
  await page.keyboard.press('Space');
  await expect(page.locator('.feedback')).toHaveCount(0);
  expect(await attempts(page)).toHaveLength(1);
});

test('Word building checks with Enter and Space after keyboard tile selection', async ({
  page,
}) => {
  await seed(page, 'word-building');
  await page.locator('.word-building-tiles button').first().waitFor();
  await page.keyboard.press('Digit1');
  await page.keyboard.press('Digit2');
  await expect(page.locator('.word-building-answer-tiles button')).toHaveCount(2);
  await page.keyboard.press('Enter');
  await expect(page.locator('.feedback')).toBeVisible();
  expect((await attempts(page))[0].result).not.toBe('revealed');
  await page.keyboard.press('Enter');
  await expect(page.locator('.feedback')).toHaveCount(0);
  await expect(page.locator('.word-building-answer-tiles button')).toHaveCount(0);
  // The next question: a focused constructed-answer tile does not swallow Space either.
  await page.keyboard.press('Digit1');
  await page.locator('.word-building-answer-tiles button').first().focus();
  await page.keyboard.press('Space');
  await expect(page.locator('.feedback')).toBeVisible();
  const saved = await attempts(page);
  expect(saved).toHaveLength(2);
  expect(saved.every((a) => a.result !== 'revealed')).toBe(true);
});

test('Space with no tile selected neither checks nor reveals the answer', async ({ page }) => {
  await seed(page, 'word-building');
  await page.locator('.word-building-tiles button').first().waitFor();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('Space');
  await page.waitForTimeout(300);
  await expect(page.locator('.feedback')).toHaveCount(0);
  expect(await attempts(page)).toHaveLength(0);
});

test('typing keeps Space as text and checks with Enter', async ({ page }) => {
  await seed(page, 'ja-en-type');
  const input = page.getByLabel('Your answer');
  await expect(input).toBeFocused();
  await expect(check(page).locator('kbd')).toHaveText('Enter');
  await page.keyboard.type('a b');
  await expect(input).toHaveValue('a b');
  await expect(page.locator('.feedback')).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(page.locator('.feedback')).toBeVisible();
  expect((await attempts(page))[0].answer).toBe('a b');
  await page.keyboard.press('Space');
  await expect(page.locator('.feedback')).toHaveCount(0);
});

test('a customized Check answer binding is kept and shown exactly', async ({ page }) => {
  await seed(page, 'word-building', false, undefined, { submit: ['Ctrl+Enter'] });
  await page.locator('.word-building-tiles button').first().click();
  await expect(check(page).locator('kbd')).toHaveText('Ctrl+Enter');
  await page.keyboard.press('Control+Enter');
  await expect(page.locator('.feedback')).toBeVisible();
  expect((await attempts(page))[0].result).not.toBe('revealed');
});

test('Settings lists Check answer with Enter and Space, editable and removable', async ({
  page,
}) => {
  await page.goto('/settings?section=keyboard');
  const row = page.locator('.shortcut-row').filter({ hasText: /^Check answer/ });
  await expect(row.getByRole('button', { name: 'Enter', exact: true })).toBeVisible();
  await expect(row.getByRole('button', { name: 'Space', exact: true })).toBeVisible();
  await expect(page.getByText('Submit answer')).toHaveCount(0);
  await row.getByRole('button', { name: 'Remove Space from Check answer' }).click();
  await expect(row.getByRole('button', { name: 'Space', exact: true })).toHaveCount(0);
  await row.getByRole('button', { name: 'Edit Check answer' }).click();
  await page.keyboard.press('Control+Enter');
  await expect(row.getByRole('button', { name: 'Ctrl+Enter', exact: true })).toBeVisible();
  await row.getByRole('button', { name: 'Reset Check answer' }).click();
  await expect(row.getByRole('button', { name: 'Space', exact: true })).toBeVisible();
  await expect(row.getByRole('button', { name: 'Ctrl+Enter', exact: true })).toHaveCount(0);
});
