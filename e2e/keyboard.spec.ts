import { test, expect, type Page } from './fixtures';
import { refinementFixture } from './refinement-fixture';
import { defaultConfig, type ExerciseId, type Session, type Config } from '../src/domain/models';
import { registry, seeded } from '../src/practice/exercises';

test.use({ hasTouch: true });

async function seed(page: Page, exercise: ExerciseId, protectedExam = false) {
  const fixture = refinementFixture();
  const words = fixture.words.filter((w) => !w.archived);
  const config: Config = {
    ...defaultConfig,
    adaptive: false,
    exercises: [exercise],
    count: 2,
    maxRetries: 0,
    mode: protectedExam ? 'assessment' : 'practice',
    feedbackMode: protectedExam ? 'deferred' : 'immediate',
  };
  const word = words.find((w) => registry[exercise].eligible(w, words, fixture.examples))!;
  const question = registry[exercise].generate(word, words, seeded(2), config, 2, fixture.examples);
  const session: Session = {
    id: 'keyboard',
    config,
    seed: 2,
    startedAt: new Date().toISOString(),
    status: 'active',
    index: 0,
    resolved: [],
    hintedQuestionIds: [],
    questions: [question, { ...question, id: question.id + '-next' }],
    planned: question.targets.length * 2,
  };
  await page.goto('/');
  await page.getByRole('heading', { name: 'Home', exact: true }).waitFor();
  await page.evaluate(
    ({ fixture, session }) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('kotoba');
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction(
            ['words', 'packs', 'examples', 'settings', 'sessions'],
            'readwrite',
          );
          for (const name of ['words', 'packs', 'examples'] as const)
            for (const row of fixture[name]) tx.objectStore(name).put(row);
          tx.objectStore('settings').put(fixture.settings);
          tx.objectStore('sessions').put(session);
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    { fixture, session },
  );
  await page.goto('/practice?session=keyboard');
  return question;
}
for (const width of [360, 412])
  for (const exercise of ['ja-en-type', 'en-ja-type', 'reading', 'sentence-completion'] as const) {
    test(`${width}px ${exercise} keyboard resize, submission, feedback and reveal`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 844 });
      const q = await seed(page, exercise);
      const input = page.getByLabel('Your answer');
      await expect(input).toBeVisible();
      const before = (await input.boundingBox())!;
      await input.tap();
      await page.setViewportSize({ width, height: 430 });
      const after = (await input.boundingBox())!;
      expect(Math.abs(before.y - after.y)).toBeLessThan(2);
      expect(after.y + after.height).toBeLessThan(430);
      await expect(page.getByRole('button', { name: 'Skip', exact: true })).toBeHidden();
      await input.fill(q.expected[0]);
      await input.press('Enter');
      await expect(page.locator('.feedback')).toBeVisible();
      await expect(input).not.toBeFocused();
      await page.setViewportSize({ width, height: 844 });
      await page.getByRole('button', { name: /Next question/ }).click();
      await expect(input).toHaveValue('');
      await expect(input).not.toBeFocused();
      expect(await page.evaluate(() => scrollY)).toBe(0);
      await input.tap();
      await page.setViewportSize({ width, height: 430 });
      await page.getByRole('button', { name: 'Reveal answer', exact: true }).click();
      await expect(page.locator('.feedback')).toContainText(q.expected[0]);
      await expect(input).not.toBeFocused();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
      ).toBeLessThanOrEqual(1);
    });
  }
test('matching reveal resolves one target and undo restores the pair', async ({ page }) => {
  await seed(page, 'matching');
  await expect(page.getByRole('button', { name: /Skip/ })).toBeHidden();
  await page.getByRole('button', { name: 'Reveal answer', exact: true }).click();
  await expect(page.locator('.feedback')).toBeVisible();
  await page.getByRole('button', { name: /Undo/ }).first().click();
  await expect(page.locator('.feedback')).toBeHidden();
});

test('protected assessment skips without revealing an answer', async ({ page }) => {
  const q = await seed(page, 'ja-en-type', true);
  await expect(page.getByRole('button', { name: 'Reveal answer', exact: true })).toBeHidden();
  await page.getByRole('button', { name: 'Skip', exact: true }).click();
  await expect(page.locator('.feedback-saved')).toBeVisible();
  await expect(page.locator('.feedback')).not.toContainText(q.expected[0]);
});
test('native IME Enter commits composition before submitting', async ({ page }) => {
  const q = await seed(page, 'reading');
  const input = page.getByLabel('Your answer');
  await input.tap();
  await input.dispatchEvent('compositionstart');
  await input.fill(q.expected[0]);
  await input.press('Enter');
  await expect(page.locator('.feedback')).toHaveCount(0);
  await input.dispatchEvent('compositionend');
  await input.press('Enter');
  await expect(page.locator('.feedback')).toBeVisible();
});
