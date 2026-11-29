import { test, expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
test('5,000-word / 50,000-attempt fixture remains paginated and searchable', async ({
  page,
}, testInfo) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Add starter collection', exact: true }).waitFor();
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('kotoba');
        request.onsuccess = () => {
          const database = request.result;
          const tx = database.transaction(['words', 'attempts'], 'readwrite');
          const words = tx.objectStore('words'),
            attempts = tx.objectStore('attempts');
          const timestamp = '2026-01-01T00:00:00.000Z';
          for (let i = 0; i < 5000; i++)
            words.add({
              id: 'benchmark-word-' + i,
              japanese: '検証語' + String(i).padStart(4, '0'),
              reading: 'けんしょうご',
              meanings: ['Synthetic benchmark meaning ' + i],
              readings: [],
              acceptedJapanese: [],
              partOfSpeech: 'noun',
              jlpt: '',
              tags: ['benchmark-fixture'],
              packIds: [],
              notes: '',
              source: 'Synthetic fixture in isolated test context',
              archived: false,
              createdAt: timestamp,
              updatedAt: timestamp,
            });
          for (let i = 0; i < 50000; i++)
            attempts.add({
              id: 'benchmark-attempt-' + i,
              vocabularyId: 'benchmark-word-' + (i % 5000),
              questionId: 'benchmark-question-' + i,
              sessionId: 'benchmark-session-' + Math.floor(i / 5000),
              exercise: 'ja-en-type',
              variant: 'ja-en-type',
              skill: 'meaning',
              prompt: 'Synthetic fixture',
              expected: ['Synthetic fixture'],
              answer: 'Synthetic fixture',
              result: i % 4 ? 'correct' : 'incorrect',
              hint: false,
              reveal: false,
              durationMs: 1,
              timestamp,
            });
          tx.oncomplete = () => {
            database.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
  );
  const start = Date.now();
  // Raw IndexedDB fixture writes deliberately bypass Dexie's live-query notifications.
  await page.goto('/vocabulary');
  await expect(page.locator('tbody tr')).toHaveCount(50);
  await expect(page.getByText('5000 words', { exact: false })).toBeVisible();
  const tableReadyMs = Date.now() - start;
  const searchStart = Date.now();
  await page.getByLabel('Search vocabulary', { exact: true }).fill('検証語4999');
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Edit 検証語4999', exact: true })).toBeVisible();
  const searchMs = Date.now() - searchStart;
  await page.getByRole('link', { name: 'Statistics', exact: true }).click();
  await expect(
    page.getByText('37500 / 50000 independent initial checks', { exact: true }),
  ).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await writeFile(
    testInfo.outputPath('large-collection-timing.json'),
    JSON.stringify(
      {
        fixture: 'Synthetic words and attempts, isolated Chrome context',
        words: 5000,
        attempts: 50000,
        tableReadyMs,
        searchMs,
      },
      null,
      2,
    ),
  );
});
