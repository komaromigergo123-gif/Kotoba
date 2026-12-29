import { mkdirSync } from 'node:fs';
import { expect, test, type Page } from './fixtures';
import { defaultConfig, defaultSettings, type ExerciseId } from '../src/domain/models';
import { registry, seeded } from '../src/practice/exercises';
import { starterWords } from '../src/domain/starter';

// v0.17.6: a word's example always appears, and a short note names the meaning it shows when that
// is not the tested one. Synthetic entries only.
const shots = 'artifacts/v0176';
mkdirSync(shots, { recursive: true });
const base = starterWords();
const partner = {
  ...base[0],
  id: 'aite',
  japanese: '相手',
  reading: 'あいて',
  readings: [],
  acceptedJapanese: [],
  meanings: ['partner', 'opponent'],
  meaningDetails: [
    { id: 'partner', meaning: 'partner', acceptedAnswers: [] },
    { id: 'opponent', meaning: 'opponent', acceptedAnswers: [] },
  ],
  tags: [],
  packIds: [],
};
const words = [partner, ...base.slice(1, 6).map((word) => ({ ...word, packIds: [] }))];
const example = {
  id: 'opponent-example',
  japanese: '決勝の相手はとても強かった。',
  translation: 'Our opponent in the final was very strong.',
  vocabularyIds: ['aite'],
  targetVocabularyId: 'aite',
  targetSurface: '相手',
  meaningId: 'opponent',
  segments: [],
};

async function open(page: Page, exercise: ExerciseId, theme: 'dark' | 'light', saved = true) {
  const config = { ...defaultConfig, exercises: [exercise], count: 1, adaptive: false };
  const question = registry[exercise].generate(
    partner,
    words,
    seeded(4),
    config,
    1,
    [example],
    words,
    [example],
    'partner',
  );
  // A session saved by v0.17.5 has no example although the word has one.
  if (saved) delete question.example;
  const session = {
    id: 'examples',
    config,
    seed: 4,
    startedAt: new Date().toISOString(),
    status: 'active',
    index: 0,
    resolved: [],
    hintedQuestionIds: [],
    questions: [question],
    planned: 1,
  };
  await page.goto('/');
  await page.getByRole('heading', { name: 'Home', exact: true }).waitFor();
  await page.evaluate(
    (rows) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('kotoba');
        request.onsuccess = () => {
          const tx = request.result.transaction(Object.keys(rows), 'readwrite');
          for (const [table, list] of Object.entries(rows))
            for (const row of list) tx.objectStore(table).put(row);
          tx.oncomplete = () => {
            request.result.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    {
      words,
      examples: [example],
      sessions: [session],
      settings: [{ ...defaultSettings, theme }],
    },
  );
  await page.goto('/practice?session=examples');
  await page.locator('.question-area').waitFor();
}

for (const [exercise, theme] of [
  ['en-ja-choice', 'dark'],
  ['word-building', 'light'],
] as const)
  test(`${exercise} feedback shows the word's other example and names its meaning`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, exercise, theme);
    if (exercise === 'en-ja-choice')
      await page.locator('.answer-card', { hasText: '相手' }).click();
    else await page.getByRole('button', { name: /Reveal answer/ }).click();
    const feedback = page.locator('.feedback');
    await expect(feedback.locator('.learning-sentence')).toContainText('はとても');
    await expect(feedback.locator('.example-caption')).toHaveText('Example for “opponent”');
    await expect(page.getByRole('button', { name: /^Continue/ })).toBeInViewport();
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${shots}/${exercise}-${theme}.png` });
    // Session history shows the same sentence with the same note.
    await page.getByRole('button', { name: 'Session history' }).click();
    const history = page.getByRole('dialog');
    await history.getByRole('listitem').getByRole('button').first().click();
    await expect(history.locator('.example-caption')).toHaveText('Example for “opponent”');
    await page.screenshot({ path: `${shots}/${exercise}-history-${theme}.png` });
  });

test('a tapped choice answers at once, before its result is saved', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, 'en-ja-choice', 'dark');
  // Record how the options look in the frames between the tap and the feedback.
  await page.evaluate(() => {
    const seen: string[] = ((window as unknown as { seen: string[] }).seen = []);
    new MutationObserver(() => {
      const options = document.querySelector('.answer-options');
      if (options?.hasAttribute('data-pressed'))
        seen.push(options.querySelector('.pressed-choice')?.textContent ?? '');
    }).observe(document.body, { subtree: true, attributes: true, childList: true });
  });
  await page.locator('.answer-card', { hasText: '相手' }).click();
  await expect(page.locator('.feedback')).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { seen: string[] }).seen[0])).toContain(
    '相手',
  );
  await expect(page.locator('.pressed-choice')).toHaveCount(0);
});
