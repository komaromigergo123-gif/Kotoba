import { test, expect, addStarter, readTable, openExercisePreferences } from './fixtures';
import type { Session } from '../src/domain/models';

/**
 * v0.14.5 (AUD-01): Custom practice on its default settings, with "Choose exercises adaptively"
 * checked, chooses only among the selected exercises. The shared `customPractice` helper unchecks
 * adaptive selection, so this journey keeps the default path covered.
 */
test('adaptive Custom practice with only Kanji reading selected plans only Kanji reading', async ({
  page,
}) => {
  await addStarter(page);
  // As in the audit reproduction: familiar words are practiced rather than introduced.
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('kotoba');
        open.onsuccess = () => {
          const tx = open.result.transaction('words', 'readwrite');
          const store = tx.objectStore('words');
          const all = store.getAll();
          all.onsuccess = () => {
            for (const word of all.result) store.put({ ...word, familiarity: 'familiar' });
          };
          tx.oncomplete = () => {
            open.result.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
  );
  await page.goto('/practice?activity=custom');
  const setup = page.getByRole('dialog', { name: 'Custom practice' });
  await expect(setup.getByLabel('Choose exercises adaptively')).toBeChecked();
  await openExercisePreferences(setup);
  await setup.locator('.setup-exercises input').first().waitFor();
  const checked = setup.locator('.setup-exercises input:checked');
  while (await checked.count()) await checked.first().uncheck();
  await setup.getByLabel('Type the reading', { exact: true }).check();
  await setup.getByLabel('Question count').fill('10');
  await setup.getByRole('button', { name: 'Start practice', exact: true }).click();
  await expect(page.locator('.practice-active')).toBeVisible();
  const [session] = (await readTable<Session>(page, 'sessions')).filter(
    (item) => item.status === 'active',
  );
  const exercises = new Set(session.questions.map((q) => q.exercise));
  expect([...exercises]).toEqual(['reading']);
  expect(session.questions.some((q) => q.recallDirection)).toBe(false);
  expect(session.questions).toHaveLength(10);
  const bar = page.getByRole('progressbar', { name: 'Type the reading progress' });
  const position = page.locator('.exercise-count');
  for (const [index, question] of session.questions.entries()) {
    await expect(position).toHaveText(`${index + 1} / 10`);
    await expect(bar).toHaveAttribute('value', String(index + 1));
    await page.getByRole('textbox', { name: 'Your answer' }).fill(question.expected[0]);
    await page.getByRole('button', { name: 'Check answer', exact: true }).click();
    await expect(position).toHaveText(`${index + 1} / 10`);
    await expect(bar).toHaveAttribute('value', String(index + 1));
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
  }
  await expect(page.getByRole('heading', { name: 'Session results' })).toBeVisible();
});
