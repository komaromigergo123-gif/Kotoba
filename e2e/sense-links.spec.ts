import { addStarter, expect, readTable, test } from './fixtures';
import type { Example } from '../src/domain/models';

// A33: a legacy sentence linked to a removed meaning keeps its authored link until relinked.
test('a sentence linked to a removed meaning is flagged and kept until the author relinks it', async ({
  page,
}) => {
  await addStarter(page);
  const japanese = await page.evaluate(
    () =>
      new Promise<string>((resolve, reject) => {
        const request = indexedDB.open('kotoba');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const tx = request.result.transaction(['words', 'examples'], 'readwrite');
          const words = tx.objectStore('words');
          const all = words.getAll();
          all.onsuccess = () => {
            const word = all.result.find((w: { archived: boolean }) => !w.archived);
            word.meaningDetails = [
              { id: 'sense-1', meaning: word.meanings[0], acceptedAnswers: [] },
            ];
            words.put(word);
            tx.objectStore('examples').put({
              id: 'synthetic-unresolved',
              japanese: `これは${word.japanese}です。`,
              translation: 'Synthetic unresolved example.',
              vocabularyIds: [word.id],
              segments: [],
              targetVocabularyId: word.id,
              targetSurface: word.japanese,
              meaningId: 'removed-sense',
              contextMeanings: ['synthetic context'],
            });
            tx.oncomplete = () => resolve(word.japanese);
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
  );
  await page.goto('/vocabulary');
  await page.getByLabel('Search vocabulary').fill(japanese);
  await page.locator('.word-link', { hasText: japanese }).first().click();
  await expect(
    page.getByText('Linked meaning removed. Edit the sentence to relink it.'),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Edit sentence', exact: true }).click();
  const editor = page.locator('.editor-dialog');
  // v0.16.9: one screen; the link is repaired inline, only because it is broken.
  await expect(editor.getByRole('button', { name: /^After answering/ })).toHaveCount(0);
  await expect(
    editor.getByText('The meaning linked to this sentence was removed.', { exact: false }),
  ).toBeVisible();
  await expect(editor.getByLabel('Linked meaning')).toHaveValue('removed-sense');
  await editor.getByRole('button', { name: 'Save sentence', exact: true }).click();
  await expect(editor).toHaveCount(0);
  const kept = (await readTable<Example>(page, 'examples')).find(
    (e) => e.id === 'synthetic-unresolved',
  )!;
  expect(kept.meaningId).toBe('removed-sense');
  expect(kept.contextMeanings).toEqual(['synthetic context']);
  await page.getByRole('button', { name: 'Edit sentence', exact: true }).click();
  await editor.getByLabel('Linked meaning').selectOption('sense-1');
  // The repair stays while the editor is open, without the warning.
  await expect(editor.getByLabel('Linked meaning')).toHaveValue('sense-1');
  await expect(
    editor.getByText('The meaning linked to this sentence was removed.', { exact: false }),
  ).toHaveCount(0);
  await editor.getByRole('button', { name: 'Save sentence', exact: true }).click();
  await expect(editor).toHaveCount(0);
  await expect(
    page.getByText('Linked meaning removed. Edit the sentence to relink it.'),
  ).toHaveCount(0);
  const relinked = (await readTable<Example>(page, 'examples')).find(
    (e) => e.id === 'synthetic-unresolved',
  )!;
  expect(relinked.meaningId).toBe('sense-1');
  // A healthy link offers no per-sentence meaning control (v0.16.9, D44).
  await page.getByRole('button', { name: 'Edit sentence', exact: true }).click();
  await expect(editor.getByLabel('Linked meaning')).toHaveCount(0);
  await expect(editor.getByText('Meaning shown after answering')).toHaveCount(0);
});
