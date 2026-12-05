import { expect, test, type Page } from './fixtures';
import type { Attempt, Session, Settings, Word } from '../src/domain/models';
import { refinementFixture } from './refinement-fixture';

async function rows<T>(page: Page, table: string): Promise<T[]> {
  return page.evaluate(
    (table) =>
      new Promise<T[]>((resolve, reject) => {
        const open = indexedDB.open('kotoba');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction(table);
          const get = tx.objectStore(table).getAll();
          get.onsuccess = () => resolve(get.result);
          tx.oncomplete = () => db.close();
          tx.onerror = () => reject(tx.error);
        };
      }),
    table,
  );
}
const active = async (page: Page) =>
  (await rows<Session>(page, 'sessions')).find((s) => s.status === 'active');
async function bodyFocus(page: Page) {
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
}
async function setup(page: Page) {
  await page.goto('/practice');
  await page.locator('details.advanced-options > summary').click();
}
async function manual(page: Page, exercise: string) {
  await page.locator('details.exercise-options > summary').click();
  for (const label of await page.locator('.config-exercise').all())
    await label
      .getByRole('checkbox')
      .setChecked((await label.locator('h3').textContent()) === exercise);
}
test.beforeEach(async ({ page }) => {
  page.on('dialog', (d) => d.accept());
  await page.goto('/');
  await page.getByRole('button', { name: 'Add starter collection', exact: true }).waitFor();
  await page.evaluate(
    (fixture) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('kotoba');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction(
            ['words', 'packs', 'examples', 'sessions', 'attempts', 'settings'],
            'readwrite',
          );
          for (const key of ['words', 'packs', 'examples', 'sessions', 'attempts'] as const)
            for (const value of fixture[key]) tx.objectStore(key).put(value);
          tx.objectStore('settings').put(fixture.settings);
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    refinementFixture(),
  );
});

for (const objective of ['comprehension', 'production', 'balanced'])
  test(`complete ${objective} adaptive practice with current evidence and isolated mixed history`, async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await setup(page);
    await page.getByLabel('Learning objective', { exact: true }).selectOption(objective);
    await page.getByLabel('Retrieval interaction', { exact: true }).selectOption('mental');
    await page.getByRole('button', { name: 'Start practice', exact: true }).click();
    let checked = 0;
    while (true) {
      const s = await active(page);
      if (!s) break;
      expect(checked++).toBeLessThan(10);
      const q = s.questions[s.index];
      if (objective === 'comprehension') expect(q.skill).not.toBe('production');
      if (q.exercise === 'mental') {
        await bodyFocus(page);
        await page.keyboard.press('Enter');
        await page.getByRole('button', { name: /Knew it/ }).waitFor();
        await page.keyboard.press('3');
      } else if (q.exercise === 'introduction')
        await page.getByRole('button', { name: 'Study this word', exact: true }).click();
      else if (q.choices.length) {
        await page
          .getByRole('button')
          .filter({ hasText: q.choices.find((c) => c.id === q.targets[0].id)!.label })
          .click();
        await page.getByRole('button', { name: 'Continue', exact: true }).click();
      } else {
        await page.getByLabel('Your answer').fill(q.expected[0]);
        await page.getByLabel('Your answer').press('Enter');
        await page.getByRole('button', { name: 'Continue', exact: true }).click();
      }
      await expect
        .poll(
          async () =>
            (await active(page))?.questions[(await active(page))?.index ?? 0].id ?? 'finished',
        )
        .not.toBe(q.id);
    }
    await expect(page.getByRole('heading', { name: 'Your answers', exact: true })).toBeVisible();
    expect(errors).toEqual([]);
    expect((await rows<Settings>(page, 'settings'))[0].config.objective).toBe('balanced');
  });

for (const direction of ['meaning', 'production', 'reading'])
  test(`mental ${direction}: keyboard reveal/rating, touch-sized controls and reload recovery`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await setup(page);
    await manual(page, 'Mental recall');
    await page
      .getByLabel('Mental recall direction (manual sessions)', { exact: true })
      .selectOption(direction);
    await page.getByLabel('Question count').fill('2');
    await page.getByRole('button', { name: 'Start practice', exact: true }).click();
    const s = (await active(page))!,
      q = s.questions[0];
    await expect(page.locator('.question-area rt')).toHaveCount(0);
    if (direction === 'meaning') await page.getByRole('button', { name: /Show reading/ }).click();
    else await expect(page.getByRole('button', { name: /Show reading/ })).toHaveCount(0);
    await bodyFocus(page);
    await page.keyboard.press('Space');
    await page.getByRole('button', { name: /Knew it/ }).waitFor();
    await page.reload();
    await expect(page.getByRole('button', { name: /Knew it/ })).toBeVisible();
    await page.screenshot({
      path: testInfo.outputPath(`mental-${direction}-mobile.png`),
      fullPage: true,
    });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.getByRole('button', { name: /Knew it/ }).click();
    await expect.poll(async () => (await active(page))?.index).toBe(1);
    await bodyFocus(page);
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: /Partially knew/ }).waitFor();
    await page.keyboard.press('2');
    await expect(page.getByRole('heading', { name: 'Your answers', exact: true })).toBeVisible();
    const attempts = (await rows<Attempt>(page, 'attempts')).filter((a) => a.sessionId === s.id);
    expect(attempts).toHaveLength(2);
    expect(attempts.every((a) => a.recallDirection === direction && !a.automaticResult)).toBe(true);
    expect(attempts.find((a) => a.questionId === q.id)?.readingAssisted).toBe(
      direction === 'meaning',
    );
  });

test('library filters, full-filter selection and familiarization keep objective history intact', async ({
  page,
}) => {
  const before = await rows<Attempt>(page, 'attempts');
  await page.goto('/vocabulary');
  await page.getByLabel('Search vocabulary', { exact: true }).fill('soubi');
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await expect(page.locator('tbody')).toContainText('装備');
  await page.getByRole('button', { name: 'Select all 1 matching entries' }).click();
  await page.getByRole('button', { name: 'Familiarize selected', exact: true }).click();
  const next = page.getByRole('button', { name: 'Continue', exact: true });
  await expect(next.locator('kbd')).toHaveText('Enter / Space');
  await next.focus();
  await page.keyboard.press('Enter');
  await bodyFocus(page);
  await page.keyboard.press('1');
  await expect(
    page.getByText('Familiarization complete. Your checked history is unchanged.'),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Close familiarization' }).click();
  await page.getByLabel('Search vocabulary', { exact: true }).fill('');
  const familiarity = async () =>
    (await rows<Word>(page, 'words')).find((word) => word.japanese === '装備')?.familiarity;
  expect(await familiarity()).toBe('unfamiliar');
  await page.getByRole('button', { name: 'Clear selected familiarity' }).click();
  await expect.poll(familiarity).toBeUndefined();
  expect(await rows<Attempt>(page, 'attempts')).toEqual(before);
  const settings = (await rows<Settings>(page, 'settings'))[0];
  await page
    .getByRole('button', { name: 'Select entire library (8, including archived)', exact: true })
    .click();
  await page.getByRole('button', { name: 'Practice selected', exact: true }).click();
  await expect(page.locator('.question-area')).toBeVisible();
  const session = (await active(page))!;
  expect(session.config.wordIds).toHaveLength(7);
  expect(session.planned).toBe(7);
  expect(session.questions.flatMap((q) => q.targets).every((w) => !w.archived)).toBe(true);
  expect((await rows<Settings>(page, 'settings'))[0]).toEqual(settings);
});

test('distinct deferred assessments resume and offer matched-word comparisons', async ({
  page,
}) => {
  for (let run = 0; run < 2; run++) {
    await setup(page);
    await page.getByLabel('Knowledge assessment focus', { exact: true }).selectOption('meaning');
    await page.getByLabel('Question count').fill('50');
    await expect(page.getByText(/7 eligible for these exercises/)).toBeVisible();
    await page.getByRole('button', { name: 'Start practice', exact: true }).click();
    let number = 0;
    while (true) {
      const s = await active(page);
      if (!s) break;
      const q = s.questions[s.index];
      expect(number++).toBeLessThan(8);
      await page.getByLabel('Your answer').fill(run ? q.expected[0] : 'synthetic wrong response');
      await page.getByLabel('Your answer').press('Enter');
      await expect(page.locator('.feedback-saved')).toBeVisible();
      await expect(page.locator('.feedback')).not.toContainText(q.expected[0]);
      if (number === 1) {
        await page.reload();
        await expect(page.locator('.feedback-saved')).toBeVisible();
      }
      await page.getByRole('button', { name: 'Continue', exact: true }).click();
      await expect.poll(async () => (await active(page))?.index ?? -1).not.toBe(s.index);
    }
    await expect(page.getByRole('heading', { name: 'Assessment evidence' })).toBeVisible();
  }
  const candidates = (await rows<Session>(page, 'sessions'))
    .filter((s) => s.config.mode === 'assessment')
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  expect(candidates).toHaveLength(2);
  expect(candidates.every((s) => new Set(s.questions.map((q) => q.targets[0].id)).size === 7)).toBe(
    true,
  );
  await page.getByLabel('Compare assessment').selectOption(candidates[0].id);
  await expect(page.getByText(/7 matched word\/skill prompts/)).toBeVisible();
  await expect(page.getByText(/7 newly correct/)).toBeVisible();
});
