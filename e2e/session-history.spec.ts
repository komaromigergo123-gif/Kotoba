import { test, expect, type Page } from './fixtures';
import type { Attempt, Session } from '../src/domain/models';
import type { PackLearning } from '../src/guided/models';
import { guidedFixture } from '../src/guided/fixture';
import { phoneHeight, seed, setPhone } from './exercise-fixture';

// v0.14.2: read-only Session history of completed exercises in ordinary learning.

async function rows<T>(page: Page, table: string): Promise<T[]> {
  return page.evaluate(
    (table) =>
      new Promise<T[]>((resolve, reject) => {
        const open = indexedDB.open('kotoba');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const database = open.result;
          const request = database.transaction(table).objectStore(table).getAll();
          request.onsuccess = () => {
            database.close();
            resolve(request.result);
          };
          request.onerror = () => reject(request.error);
        };
      }),
    table,
  );
}

async function put(page: Page, table: string, values: unknown[]) {
  await page.evaluate(
    ({ table, values }) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('kotoba');
        open.onsuccess = () => {
          const database = open.result;
          const tx = database.transaction(table, 'readwrite');
          for (const value of values) tx.objectStore(table).put(value);
          tx.oncomplete = () => {
            database.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
        open.onerror = () => reject(open.error);
      }),
    { table, values },
  );
}

const historyButton = (page: Page) =>
  page.getByRole('button', { name: 'Session history', exact: true });
const historyDialog = (page: Page) => page.getByRole('dialog', { name: 'Session history' });

test('desktop: history is read-only, isolates shortcuts and returns to the exact answer', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const q = await seed(page, 'ja-en-type');
  const button = historyButton(page);
  await expect(button).toBeVisible();
  await button.hover();
  await expect(page.getByRole('tooltip')).toHaveText('Session history');
  const session = async () => (await rows<Session>(page, 'sessions'))[0];
  const before = await session();

  // A partially typed answer survives opening, browsing and closing the history.
  const input = page.getByLabel('Your answer');
  await input.fill('wat');
  await button.click();
  const dialog = historyDialog(page);
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('No completed exercises yet');
  await page.screenshot({
    animations: 'disabled',
    path: info.outputPath('history-empty-desktop-dark.png'),
  });
  // Session shortcuts never reach the exercise underneath the dialog.
  await dialog.evaluate((node: HTMLElement) => node.focus());
  for (const key of ['Enter', 'Alt+r', 'Alt+z', 'Space']) await page.keyboard.press(key);
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(input).toHaveValue('wat');
  await expect(input).toBeFocused();
  expect(await session()).toEqual(before);
  expect(await rows<Attempt>(page, 'attempts')).toEqual([]);

  // A submitted answer appears with its saved outcome and details.
  await input.fill('not this');
  await page.keyboard.press('Enter');
  await expect(page.locator('.feedback-incorrect')).toBeVisible();
  const submitted = await session();
  await button.click();
  const entry = dialog.getByRole('button', { name: new RegExp(q.targets[0].japanese) });
  await expect(entry).toContainText('1.');
  await expect(entry).toContainText('Type the meaning');
  await expect(entry).toContainText('Incorrect');
  await expect(dialog.locator('.tone-incorrect')).toHaveCount(1);
  await page.screenshot({
    animations: 'disabled',
    path: info.outputPath('history-short-desktop-dark.png'),
  });
  await entry.click();
  await expect(dialog.getByText('Your answer')).toBeVisible();
  await page.screenshot({
    animations: 'disabled',
    path: info.outputPath('history-detail-desktop-dark.png'),
  });
  await expect(dialog).toContainText('not this');
  await expect(dialog).toContainText(q.expected.join(' / '));
  // History never offers editing or difficulty marking.
  await expect(dialog.getByRole('button', { name: /difficult|Edit/ })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'All exercises' }).click();
  await expect(entry).toBeVisible();
  await page.keyboard.press('Escape');
  expect(await session()).toEqual(submitted);
  await expect(page.locator('.feedback-incorrect')).toBeVisible();

  // Saved history survives a reload, and an undone attempt disappears from it.
  await page.reload();
  await button.click();
  await expect(dialog.locator('.session-history-row')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /^Undo/ }).click();
  await expect(page.locator('.feedback')).toHaveCount(0);
  await button.click();
  await expect(dialog).toContainText('No completed exercises yet');
});

test('phone: the history icon sits opposite Save & exit without adding header height', async ({
  page,
}, info) => {
  await setPhone(page);
  await seed(page, 'ja-en-choice', false, undefined, undefined, 'light');
  const exit = (await page.getByRole('button', { name: 'Save & exit' }).boundingBox())!;
  const history = (await historyButton(page).boundingBox())!;
  const header = (await page.locator('.exercise-header').boundingBox())!;
  expect(header.height).toBeLessThanOrEqual(46);
  expect(Math.abs(history.y - exit.y)).toBeLessThan(1);
  expect(exit.x).toBeLessThan(40);
  expect(history.x + history.width).toBeGreaterThan(412 - 40);
  expect(history.height).toBeGreaterThanOrEqual(44);

  // A long saved history scrolls inside the dialog, newest first.
  const [session] = await rows<Session>(page, 'sessions');
  const question = session.questions[0];
  const questions = Array.from({ length: 40 }, (_, i) => ({ ...question, id: `past-${i}` }));
  const attempts: Attempt[] = questions.map((q, i) => ({
    id: `past-attempt-${i}`,
    sessionId: session.id,
    vocabularyId: q.targets[0].id,
    questionId: q.id,
    exercise: q.exercise,
    variant: q.exercise,
    skill: q.skill,
    prompt: q.prompt,
    expected: q.expected,
    answer: q.choices[0].label,
    result: i % 3 ? 'correct' : 'incorrect',
    hint: false,
    reveal: false,
    durationMs: 1,
    timestamp: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(),
    phase: 'initial',
  }));
  await put(page, 'attempts', attempts);
  await put(page, 'sessions', [
    { ...session, questions: [...questions, ...session.questions], index: 40, planned: 84 },
  ]);
  await page.reload();
  await historyButton(page).click();
  const dialog = historyDialog(page);
  const items = dialog.locator('.session-history-row');
  await expect(items).toHaveCount(40);
  await expect(items.first()).toContainText('40.');
  await expect(items.last()).toContainText('1.');
  const box = (await dialog.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(phoneHeight);
  await page.screenshot({
    animations: 'disabled',
    path: info.outputPath('history-long-phone-light.png'),
  });
  await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'));
  await page.screenshot({
    animations: 'disabled',
    path: info.outputPath('history-long-phone-dark.png'),
  });
  await items.last().scrollIntoViewIfNeeded();
  await expect(items.last()).toBeInViewport();
  await items.last().click();
  await page.screenshot({
    animations: 'disabled',
    path: info.outputPath('history-detail-phone-dark.png'),
  });
  await dialog.getByRole('button', { name: 'All exercises' }).click();
  for (const row of (await items.all()).slice(0, 5))
    expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.answer-card')).toHaveCount(4);
});

test('a completed matching board is one history entry with its pair outcomes', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const q = await seed(page, 'matching');
  const meaning = (label: string) =>
    page.locator('.matching-board .match-card:not(.japanese-card)').filter({
      has: page.locator('.match-meaning', { hasText: new RegExp(`^${label}$`) }),
    });
  const [first, second] = q.targets;
  await page.locator('.japanese-card').filter({ hasText: first.japanese }).click();
  await meaning(q.choices.find((c) => c.id === second.id)!.label).click();
  // A board in progress is not a completed exercise yet.
  await historyButton(page).click();
  await expect(historyDialog(page)).toContainText('No completed exercises yet');
  await page.keyboard.press('Escape');
  for (const target of q.targets) {
    await page.locator('.japanese-card').filter({ hasText: target.japanese }).click();
    await meaning(q.choices.find((c) => c.id === target.id)!.label).click();
  }
  await expect(page.locator('.matching-complete')).toBeVisible();
  await historyButton(page).click();
  const dialog = historyDialog(page);
  const rowsInDialog = dialog.locator('.session-history-row');
  await expect(rowsInDialog).toHaveCount(1);
  await expect(rowsInDialog).toContainText('Matching pairs');
  await expect(rowsInDialog).toContainText(
    `${q.targets.length - 1} of ${q.targets.length} pairs matched`,
  );
  await rowsInDialog.click();
  await expect(dialog.locator('.session-history-pairs > li')).toHaveCount(q.targets.length);
  await expect(dialog).toContainText('Incorrect:');
  await page.keyboard.press('Escape');
  await expect(page.locator('.matching-complete')).toBeVisible();
});

test('protected assessments offer no history', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await seed(page, 'ja-en-type', true);
  await expect(page.locator('.question-area')).toBeVisible();
  await expect(historyButton(page)).toHaveCount(0);
});

test('vocabulary introduction lists introduced words with their familiarity', async ({ page }) => {
  const fixture = guidedFixture(12, false);
  await page.goto('/');
  await page.getByRole('button', { name: 'Add starter collection', exact: true }).waitFor();
  for (const table of ['words', 'packs', 'examples'] as const)
    await put(page, table, fixture[table]);
  await put(page, 'settings', [fixture.settings]);
  await page.goto('/packs/folders');
  await page
    .locator('.pack-card')
    .filter({ has: page.getByRole('heading', { name: 'Synthetic 12-word pack', exact: true }) })
    .getByRole('button', { name: 'Start learning', exact: true })
    .click();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await historyButton(page).click();
  await expect(historyDialog(page)).toContainText('No words introduced yet');
  await page.keyboard.press('Escape');
  // The revealed introduction survives opening and closing the history.
  // v0.16.5: introductions offer Unfamiliar and Already familiar.
  const partial = page.getByRole('button', { name: /^Already familiar/ });
  await expect(partial).toBeVisible();
  const [before] = await rows<PackLearning>(page, 'packLearning');
  const id = before.groups[0].wordIds.find((wordId) => !before.groups[0].introduced[wordId])!;
  const word = fixture.words.find((w) => w.id === id)!;
  await partial.click();
  await expect
    .poll(
      async () => !!(await rows<PackLearning>(page, 'packLearning'))[0].groups[0].introduced[id],
    )
    .toBe(true);
  await historyButton(page).click();
  const dialog = historyDialog(page);
  const entry = dialog.locator('.session-history-row');
  await expect(entry).toHaveCount(1);
  await expect(entry).toContainText(word.japanese);
  await expect(entry).toContainText('Vocabulary introduction');
  await expect(entry).toContainText('Already familiar');
  await entry.click();
  await expect(dialog).toContainText(word.meanings[0]);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Continue', exact: true })).toBeVisible();
});
