import type { Page } from './fixtures';
export async function seedLargeCollection(page: Page) {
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
          const timestamp = '2000-01-01T00:00:00.000Z';
          for (let i = 0; i < 5000; i++)
            words.add({
              id: 'benchmark-word-' + i,
              japanese: '検証語' + String(i).padStart(4, '0'),
              reading: 'けんしょうご',
              meanings: ['Synthetic benchmark meaning ' + i],
              readings: [],
              acceptedJapanese: [],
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
}
