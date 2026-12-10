import { test, expect, readTable, type Page } from './fixtures';
import { seed } from './exercise-fixture';
import { refinementFixture } from './refinement-fixture';
import { packContents } from '../src/progression/policy';
import type { Session, Word } from '../src/domain/models';

/** v0.14.5 (AUD-05): a saved Meaning recall alternative is an accepted answer of one meaning. */
const answer = 'aqua';

async function putRows(page: Page, table: string, rows: unknown[]) {
  await page.evaluate(
    ({ table, rows }) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('kotoba');
        open.onsuccess = () => {
          const tx = open.result.transaction(table, 'readwrite');
          for (const row of rows) tx.objectStore(table).put(row);
          tx.oncomplete = () => {
            open.result.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    { table, rows },
  );
}

async function rejectAnswer(page: Page) {
  await page.getByRole('textbox').fill(answer);
  await page.getByRole('button', { name: /^Check answer/ }).click();
  await expect(page.locator('.feedback')).toBeVisible();
  await page.getByRole('button', { name: 'Accept & save alternative', exact: true }).click();
  const dialog = page.locator('.confirm-dialog');
  await expect(dialog.getByRole('heading')).toHaveText(`Add “${answer}” as an accepted answer?`);
  return dialog;
}

const water = async (page: Page) =>
  (await readTable<Word>(page, 'words')).find((word) => word.id === 'synthetic-water')!;

test('saves the answer for the only meaning and shows it in the word editor', async ({ page }) => {
  const question = await seed(page, 'ja-en-type');
  expect(question.targets[0].id).toBe('synthetic-water');
  const dialog = await rejectAnswer(page);
  await expect(dialog).toContainText('It is accepted for “water” without becoming a new meaning.');
  await expect(dialog.locator('select')).toHaveCount(0);
  await expect(dialog.locator('.accept-exam-warning')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Accept & save' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.feedback')).toContainText(/Accepted|Correct/);
  const saved = await water(page);
  expect(saved.meanings).toEqual(['water']);
  expect(saved.meaningDetails).toMatchObject([{ meaning: 'water', acceptedAnswers: [answer] }]);
  // The button's accessible name is corrected separately (AUD-09).
  await page.getByRole('button', { name: 'Edit vocabulary' }).click();
  const editor = page.getByRole('dialog', { name: 'Edit word' });
  await expect(editor.getByLabel('Alternatives for “water” · one per line')).toHaveValue(answer);
});

test('asks which meaning the answer belongs to when there are several', async ({ page }) => {
  await seed(page, 'ja-en-type');
  const word = await water(page);
  await putRows(page, 'words', [
    {
      ...word,
      meanings: ['water', 'cold water'],
      meaningDetails: [
        { id: 'sense-water', meaning: 'water', acceptedAnswers: [] },
        { id: 'sense-cold', meaning: 'cold water', acceptedAnswers: [] },
      ],
    },
  ]);
  await page.reload();
  const dialog = await rejectAnswer(page);
  await expect(dialog).toContainText('It is accepted for the meaning you choose');
  const meaning = dialog.getByLabel('Meaning');
  await expect(meaning.locator('option')).toHaveText(['water', 'cold water']);
  await meaning.selectOption('cold water');
  await dialog.getByRole('button', { name: 'Accept & save' }).click();
  await expect(dialog).toHaveCount(0);
  const saved = await water(page);
  expect(saved.meanings).toEqual(['water', 'cold water']);
  expect(saved.meaningDetails).toEqual([
    { id: 'sense-water', meaning: 'water', acceptedAnswers: [] },
    { id: 'sense-cold', meaning: 'cold water', acceptedAnswers: [answer] },
  ]);
});

test('warns before outdating a current final exam result', async ({ page }) => {
  await seed(page, 'ja-en-type');
  const fixture = refinementFixture();
  const members = fixture.words.filter(
    (word) => !word.archived && word.packIds.includes('synthetic-pack'),
  );
  const exam = {
    id: 'synthetic-final-exam',
    status: 'completed',
    startedAt: '2026-01-02T12:00:00.000Z',
    endedAt: '2026-01-02T12:10:00.000Z',
    officialExam: { packId: 'synthetic-pack', contents: packContents(members, fixture.examples) },
  } as Partial<Session>;
  await putRows(page, 'sessions', [exam]);
  const dialog = await rejectAnswer(page);
  await expect(dialog.locator('.accept-exam-warning')).toHaveText(
    'This changes the content of a final exam you took, so its current result becomes outdated until you retake the exam.',
  );
  // Cancel keeps the vocabulary unchanged.
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  expect((await water(page)).meaningDetails).toBeUndefined();
});
