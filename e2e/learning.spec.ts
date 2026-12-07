import { test, expect, type Page } from './fixtures';
import { starterWords } from '../src/domain/starter';
import type { Session } from '../src/domain/models';
async function savedSession(page: Page): Promise<Session> {
  return page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const request = indexedDB.open('kotoba');
        request.onsuccess = () => {
          const database = request.result;
          const tx = database.transaction('sessions');
          const get = tx.objectStore('sessions').getAll();
          get.onsuccess = () =>
            resolve(get.result.find((s: Session) => s.status === 'active') ?? get.result.at(-1));
          get.onerror = () => reject(get.error);
          tx.oncomplete = () => database.close();
        };
      }),
  );
}
async function rows(page: Page, table: string): Promise<unknown[]> {
  return page.evaluate(
    (table) =>
      new Promise((resolve) => {
        const open = indexedDB.open('kotoba');
        open.onsuccess = () => {
          const db = open.result,
            tx = db.transaction(table),
            get = tx.objectStore(table).getAll();
          get.onsuccess = () => resolve(get.result);
          tx.oncomplete = () => db.close();
        };
      }),
    table,
  );
}
async function contextContent(page: Page) {
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Add optional contextual examples' }).click();
  await expect.poll(async () => (await rows(page, 'examples')).length).toBe(4);
}
async function selectExercise(page: Page, name: string) {
  await page.goto('/practice');
  await page.locator('details.exercise-options > summary').click();
  await page.locator('details.advanced-options > summary').click();
  await page.locator('.config-exercise').first().waitFor();
  for (const label of await page.locator('.config-exercise').all())
    await label
      .getByRole('checkbox')
      .setChecked((await label.locator('h3').textContent()) === name);
  await page.getByLabel('Choose exercises adaptively').uncheck();
  await page.getByLabel('Question count', { exact: true }).fill('1');
}
test.beforeEach(async ({ page }) => page.on('dialog', (d) => d.accept()));
test('mental recall reveals and assesses with keyboard, retaining state after refresh', async ({
  page,
}) => {
  await contextContent(page);
  await selectExercise(page, 'Mental recall');
  await page.getByRole('button', { name: 'Start practice', exact: true }).click();
  await page.locator('.question-area').waitFor();
  await page.getByRole('button', { name: 'Check answer', exact: true }).focus();
  await page.keyboard.press('Space');
  await expect(page.getByRole('button', { name: /Partially knew/ })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: /Partially knew/ })).toBeVisible();
  await page.keyboard.press('3');
  await expect(page.getByText('1 known / 1 self-assessments')).toBeVisible();
  await expect(page.getByText('100% full recall', { exact: true })).toBeVisible();
  await expect(page.getByText('Knew it', { exact: true })).toBeVisible();
});
test('sentence editor previews authored questions, saves and practices contextual recall', async ({
  page,
}) => {
  await contextContent(page);
  await page.goto('/vocabulary');
  await page.locator('.word-link').filter({ hasText: '水' }).click();
  await page.getByRole('button', { name: 'Add example sentence', exact: true }).click();
  await page.getByText('Advanced contextual exercises', { exact: true }).click();
  await page.getByLabel('Configure authored exercise answers').check();
  await page.getByLabel('Text before target').fill('冷たい');
  await page.getByLabel('Target surface / blank text').fill('水');
  await page.getByLabel('Text after target').fill('をください。');
  await page.getByLabel('English translation').fill('Please give me cold water.');
  await page.getByLabel('Context meanings · one per line').fill('water');
  await page.getByLabel('Accepted blank answers · one per line').fill('水\nみず');
  await page.getByLabel('Optional incorrect choices · one per line').fill('本\n犬');
  await page.getByRole('button', { name: 'Preview questions', exact: true }).click();
  await expect(page.getByText('冷たい＿＿＿をください。', { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Save sentence', exact: true }).click();
  await expect.poll(async () => (await rows(page, 'examples')).length).toBe(5);
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await selectExercise(page, 'Sentence completion');
  await page.getByRole('button', { name: 'Start practice', exact: true }).click();
  const s = await savedSession(page);
  const q = s.questions[0];
  await expect(page.locator('.question-prompt')).toContainText('＿＿＿');
  await expect(page.locator('.question-prompt rt')).toHaveCount(0);
  await page.getByLabel('Your answer').fill(q.expected[0]);
  await page.getByRole('button', { name: 'Check answer', exact: true }).click();
  await expect(page.locator('.feedback-correct')).toBeVisible();
  await expect(page.locator('.feedback')).toContainText(q.example!.translation);
  await page.keyboard.press('Enter');
  await expect(page.getByText('100%')).toBeVisible();
});
test('knowledge assessment defers feedback, samples distinct words and retains scoring', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('heading', { name: 'Home', exact: true }).waitFor();
  await page.evaluate(
    (words) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('kotoba');
        open.onsuccess = () => {
          const database = open.result;
          const tx = database.transaction('words', 'readwrite');
          for (const word of words) tx.objectStore('words').put(word);
          tx.oncomplete = () => {
            database.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    starterWords().slice(0, 3),
  );
  await page.goto('/practice?activity=exam');
  const dialog = page.getByRole('dialog');
  for (const name of [
    'Word building',
    'Kanji reading',
    'Meaning in context',
    'Sentence completion',
  ])
    await dialog.getByLabel(name, { exact: true }).uncheck();
  await dialog.getByLabel('Question count', { exact: true }).fill('10');
  await dialog.getByRole('button', { name: 'Start exam', exact: true }).click();
  await expect(page.getByLabel('Your answer')).toBeVisible();
  const s = await savedSession(page);
  expect(s.questions).toHaveLength(3);
  expect(new Set(s.questions.map((q) => q.targets[0].id)).size).toBe(3);
  await expect(page.getByRole('button', { name: 'Hint', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Reveal answer', exact: true })).toBeHidden();
  for (let i = 0; i < 3; i++) {
    await page.getByLabel('Your answer').fill('deliberately wrong test answer');
    await page
      .getByRole('button', { name: i === 2 ? 'Finish exam' : 'Continue', exact: true })
      .click();
    await expect(page.locator('.feedback')).toHaveCount(0);
  }
  await expect(page.getByRole('heading', { name: 'Exam completed' })).toBeVisible();
  await expect(page.locator('.exam-metrics')).toContainText('Incorrect3');
  await expect(page.getByRole('button', { name: 'Practice mistakes', exact: true })).toBeEnabled();
});
test('quick practice introduces words, respects preferences and can finish immediately', async ({
  page,
}) => {
  await contextContent(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Quick practice', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'I already know this word', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'I already know this word', exact: true }).click();
  await expect(page.locator('.question-area')).toBeVisible();
  await expect(page.locator('.feedback')).toHaveCount(0);
  await page.getByRole('button', { name: 'Session options', exact: true }).click();
  await page.getByRole('button', { name: 'Finish session', exact: true }).click();
  await expect(page.getByText('Not assessed')).toBeVisible();
});
