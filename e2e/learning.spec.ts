import {
  test,
  confirmDialog,
  expect,
  customPractice,
  seedPracticeExam,
  writtenText,
  type Page,
  addStarterContent,
  startQuickPractice,
  readTable,
  addChip,
  chips,
} from './fixtures';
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
  await addStarterContent(page, 'context');
  await expect.poll(async () => (await rows(page, 'examples')).length).toBe(4);
}
async function selectExercise(page: Page, name: string) {
  await customPractice(page, [name]);
}
test('mental recall reveals and assesses with keyboard, retaining state after refresh', async ({
  page,
}) => {
  await contextContent(page);
  await selectExercise(page, 'Flashcards');
  await page.getByRole('button', { name: 'Start practice', exact: true }).click();
  await page.locator('.question-area').waitFor();
  await page.getByRole('button', { name: 'Check answer', exact: true }).focus();
  await page.keyboard.press('Space');
  await expect(page.getByRole('button', { name: /^Knew it/ })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: /^Knew it/ })).toBeVisible();
  await page.keyboard.press('3');
  await expect(page.getByRole('heading', { name: 'Session results' })).toBeVisible();
  // Self-assessment stays separate from checked accuracy.
  await expect(
    page.locator('.results-metrics > div').filter({ hasText: 'Accuracy' }).locator('strong'),
  ).toHaveText('Not assessed');
  expect(((await rows(page, 'attempts')) as { assessment?: string }[])[0].assessment).toBe('knew');
});
test('sentence editor previews authored questions, saves and practices contextual recall', async ({
  page,
}) => {
  await contextContent(page);
  await page.goto('/vocabulary');
  await page.locator('.word-link').filter({ hasText: '水' }).click();
  await page.getByRole('button', { name: 'Add sentence', exact: true }).click();
  const editor = page.locator('.editor-dialog');
  await editor.getByLabel('Japanese sentence', { exact: true }).fill('冷たい水をください。');
  await editor.getByLabel('English translation').fill('Please give me cold water.');
  // The only exact place of the word is preselected (v0.17.0).
  await expect(editor.getByRole('switch', { name: 'Fill in the blank' })).toBeChecked();
  await expect(chips(editor, 'Accepted when typing').first()).toHaveText('水');
  await addChip(editor, 'accepted answer', 'みず');
  await editor.getByRole('button', { name: 'Add multiple choice', exact: true }).click();
  await addChip(editor, 'wrong choice', '本');
  await addChip(editor, 'wrong choice', '犬');
  // One live preview with an exercise dropdown (v0.16.7).
  await editor.getByRole('button', { name: 'Preview', exact: true }).click();
  await editor.getByLabel('Exercise').selectOption('sentence-completion');
  await expect(page.locator('.preview-panel .question-prompt')).toContainText('＿＿＿をください。');
  await editor.getByRole('button', { name: 'Save sentence', exact: true }).click();
  await expect.poll(async () => (await rows(page, 'examples')).length).toBe(5);
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await selectExercise(page, 'Sentence completion');
  await page.getByRole('button', { name: 'Start practice', exact: true }).click();
  const s = await savedSession(page);
  const q = s.questions[0];
  await expect(page.locator('.question-prompt')).toContainText('＿＿＿');
  // Only the context is read (D22), never the blank or its answer.
  await expect(
    page.locator(".question-prompt .sentence-text[data-furigana='pending']"),
  ).toHaveCount(0);
  const readings = await page.locator('.question-prompt rt').allTextContents();
  expect(readings.length).toBeGreaterThan(0);
  for (const answer of q.expected) expect(readings).not.toContain(answer);
  await page.getByLabel('Your answer').fill(q.expected[0]);
  await page.getByRole('button', { name: 'Check answer', exact: true }).click();
  await expect(page.locator('.feedback-correct')).toBeVisible();
  // The retained question shows the translation once; feedback adds the completed sentence.
  await expect(page.locator('.context-translation')).toHaveText(q.example!.translation);
  await expect(page.locator('.feedback')).not.toContainText(q.example!.translation);
  await expect(page.locator('.feedback .learning-sentence')).toBeVisible();
  expect(await writtenText(page.locator('.feedback .learning-sentence'))).toContain(
    q.example!.japanese,
  );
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
  // An earlier Practice exam (the activity was removed in v0.15.0, PA-17) keeps its rules.
  await seedPracticeExam(page, ['Type the meaning'], { count: 3 });
  await expect(page.getByLabel('Your answer')).toBeVisible();
  const s = await savedSession(page);
  expect(s.questions).toHaveLength(3);
  expect(new Set(s.questions.map((q) => q.targets[0].id)).size).toBe(3);
  await expect(page.getByRole('button', { name: 'Hint', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Reveal answer', exact: true })).toBeHidden();
  for (let i = 0; i < 3; i++) {
    // Type only once the next question has replaced the previous one.
    await expect.poll(async () => (await savedSession(page)).index).toBe(i);
    await expect(page.getByLabel('Your answer')).toHaveValue('');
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
  await startQuickPractice(page);
  // PA-08: reveal first, then the shared familiarity ratings.
  await page.getByRole('button', { name: /^Continue/ }).click();
  await expect(page.getByRole('button', { name: /^Already familiar/ })).toBeVisible();
  // v0.16.5: two choices; the Partially familiar key does nothing in an introduction.
  await expect(page.locator('.recall-ratings > .btn')).toHaveCount(2);
  await page.locator('body').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('2');
  await page.waitForTimeout(300);
  await expect(page.getByRole('button', { name: /^Already familiar/ })).toBeVisible();
  expect(await readTable(page, 'attempts')).toEqual([]);
  await page.getByRole('button', { name: /^Already familiar/ }).click();
  await expect(page.locator('.question-area')).toBeVisible();
  await expect(page.locator('.feedback')).toHaveCount(0);
  await page.getByRole('button', { name: 'Finish session', exact: true }).click();
  await confirmDialog(page);
  await expect(page.getByText('Not assessed')).toBeVisible();
});
