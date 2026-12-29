import { customPractice, expect, seedPracticeExam, test, type Page } from './fixtures';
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
/**
 * Retrieval interaction and mental recall direction are no longer custom-practice controls;
 * custom practice inherits them from the saved practice configuration, set here directly.
 */
async function saveConfig(page: Page, patch: Partial<Settings['config']>) {
  await page.evaluate(
    (patch) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('kotoba');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction('settings', 'readwrite');
          const store = tx.objectStore('settings');
          store.get('user').onsuccess = (e) => {
            const settings = (e.target as IDBRequest<Settings>).result;
            store.put({ ...settings, config: { ...settings.config, ...patch } });
          };
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    patch,
  );
}
test.beforeEach(async ({ page }) => {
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
    await saveConfig(page, { retrieval: 'mental' });
    // PA-10: the objective is a Quick practice preference.
    await page.goto('/practice?activity=preferences');
    const preferences = page.getByRole('dialog', { name: 'Custom practice' });
    // v0.16.0: the objective is a choice with a short explanation.
    // v0.16.1: the production objective is labeled Recall.
    const focus = objective === 'production' ? 'Recall' : objective;
    await preferences.getByRole('radio', { name: new RegExp(`^${focus}`, 'i') }).check();
    await preferences.getByRole('button', { name: 'Save as Quick default', exact: true }).click();
    await expect
      .poll(async () => (await rows<Settings>(page, 'settings'))[0].config.objective)
      .toBe(objective);
    await page.goto('/practice?activity=custom');
    const setup = page.getByRole('dialog', { name: 'Custom practice' });
    await expect(setup.getByLabel('Choose exercises adaptively')).toBeChecked();
    // Custom practice starts from the saved Quick practice objective.
    await expect(setup.getByRole('radio', { name: new RegExp(`^${focus}`, 'i') })).toBeChecked();
    // D51: the fixture's saved five-question Quick preference sets no Custom length.
    await expect(setup.getByLabel('Question count')).toHaveValue('10');
    await setup.getByLabel('Question count').fill('5');
    await setup.getByRole('button', { name: 'Start practice', exact: true }).click();
    let checked = 0;
    while (true) {
      const s = await active(page);
      if (!s) break;
      expect(s.config.count).toBe(5);
      expect(checked++).toBeLessThan(10);
      const q = s.questions[s.index];
      if (objective === 'comprehension') expect(q.skill).not.toBe('production');
      if (q.exercise === 'mental') {
        await page.getByRole('button', { name: 'Check answer', exact: true }).waitFor();
        await bodyFocus(page);
        await page.keyboard.press('Enter');
        await page.getByRole('button', { name: /Knew it/ }).waitFor();
        await page.keyboard.press('3');
      } else if (q.exercise === 'matching') {
        const meanings = page.locator('.matching-board > div').nth(1);
        for (const target of q.targets) {
          const label = q.choices.find((c) => c.id === target.id)!.label;
          await page.locator('.japanese-card').filter({ hasText: target.japanese }).click();
          // Selecting a card adds letter shortcut badges to the meaning buttons.
          await meanings.getByText(label, { exact: true }).click();
        }
        // An ordinary completed board always waits for Continue (D09); wait for it to render.
        await page.getByRole('button', { name: 'Continue', exact: true }).click();
      } else if (q.exercise === 'word-building') {
        // A saved Mental retrieval preference no longer turns selected exercises into Mental
        // recall (AUD-01): build the answer from its tiles.
        for (const character of q.expected[0])
          await page
            .locator('.word-building-tiles button')
            .filter({ hasText: character })
            .first()
            .click();
        await page.getByRole('button', { name: /^Check answer/ }).click();
        await page.getByRole('button', { name: 'Continue', exact: true }).click();
      } else if (q.exercise === 'introduction')
      // PA-08: Continue reveals, then a familiarity rating.
      {
        await page.getByRole('button', { name: /^Continue/ }).click();
        await page.getByRole('button', { name: /^Unfamiliar/ }).click();
      } else if (q.choices.length) {
        await page
          .locator('.question-area')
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
    await expect(page.getByRole('heading', { name: 'Session results', exact: true })).toBeVisible();
    expect(errors).toEqual([]);
    // The objective is now a saved Settings preference rather than a per-session choice.
    expect((await rows<Settings>(page, 'settings'))[0].config.objective).toBe(objective);
  });

// A direction saved by an earlier version no longer changes Mental recall: every new question
// asks for the meaning and the reading (AUD-06).
for (const direction of ['meaning', 'production', 'reading'])
  test(`mental recall with a saved ${direction} direction: keyboard reveal/rating, touch-sized controls and reload recovery`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await saveConfig(page, { mentalDirection: direction as Settings['config']['mentalDirection'] });
    const setup = await customPractice(page, ['Flashcards'], { count: 2 });
    await setup.getByRole('button', { name: 'Start practice', exact: true }).click();
    const s = (await active(page))!,
      q = s.questions[0];
    await expect(page.locator('.question-area rt')).toHaveCount(0);
    // Meaning recall now asks for the meaning and the reading, so no reading assist is offered.
    await expect(page.getByRole('button', { name: /Show reading/ })).toHaveCount(0);
    // Wait for the rendered card so Space reaches its shortcut handler.
    await expect(page.getByRole('button', { name: /Check answer/ })).toBeEnabled();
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
    // The saved position moves first; the keys belong to the card that is shown (R20).
    await expect(page.getByRole('button', { name: /Check answer/ })).toBeEnabled();
    await bodyFocus(page);
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: /^Did not know/ }).waitFor();
    await page.keyboard.press('1');
    await expect(page.getByRole('heading', { name: 'Session results', exact: true })).toBeVisible();
    const attempts = (await rows<Attempt>(page, 'attempts')).filter((a) => a.sessionId === s.id);
    expect(attempts).toHaveLength(2);
    expect(attempts.every((a) => a.skill === 'meaning' && !a.automaticResult)).toBe(true);
    expect(attempts.every((a) => (a.recallDirection ?? 'meaning') === 'meaning')).toBe(true);
    expect(s.questions.every((question) => question.recallDirection === undefined)).toBe(true);
    expect(attempts.find((a) => a.questionId === q.id)?.readingAssisted).toBeFalsy();
  });

test('library filters, full-filter selection and familiarization keep objective history intact', async ({
  page,
}) => {
  const before = await rows<Attempt>(page, 'attempts');
  await page.goto('/vocabulary');
  await page.getByLabel('Search vocabulary', { exact: true }).fill('soubi');
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await expect(page.locator('tbody')).toContainText('装備');
  // PA-28: bulk selection appears after the first selection.
  await expect(page.getByRole('button', { name: 'Select all 1 matching entries' })).toHaveCount(0);
  await page.getByLabel('Select all visible', { exact: true }).check();
  await page.getByRole('button', { name: 'Select all 1 matching entries' }).click();
  await page.getByRole('button', { name: 'More actions' }).click();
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
  await page.getByRole('button', { name: 'More actions' }).click();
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

test('distinct earlier practice exams resume and retain both results without a retake', async ({
  page,
}) => {
  // The Practice exam activity was removed in v0.15.0 (PA-17); saved ones resume and their
  // results stay readable, but they are never retaken.
  await seedPracticeExam(page, ['Type the meaning'], { count: 7, id: 'practice-exam-1' });
  await expect(page.getByLabel('Your answer')).toBeVisible();
  for (let run = 0; run < 2; run++) {
    const session = (await active(page))!;
    for (const [index, q] of session.questions.entries()) {
      await page.getByLabel('Your answer').fill(run ? q.expected[0] : 'synthetic wrong response');
      await page.getByLabel('Your answer').press('Enter');
      await expect.poll(async () => (await active(page))?.index ?? -1).not.toBe(index);
      await expect(page.locator('.feedback')).toHaveCount(0);
      if (index === 0) {
        await page.reload();
        await expect(page.getByLabel('Your answer')).toHaveValue('');
      }
    }
    await expect(page.getByRole('heading', { name: 'Practice exam results' })).toBeVisible();
    await expect(page.locator('.exam-score-line')).toContainText(run ? '100.0%' : '0.0%');
    await expect(page.getByRole('button', { name: /Retake exam/ })).toHaveCount(0);
    if (!run) {
      await seedPracticeExam(page, ['Type the meaning'], {
        count: 7,
        id: 'practice-exam-2',
        seed: 8,
      });
      await expect(page.getByLabel('Your answer')).toBeVisible();
    }
  }
  const candidates = (await rows<Session>(page, 'sessions')).filter(
    (s) => s.config.mode === 'assessment',
  );
  expect(candidates).toHaveLength(2);
  expect(candidates.every((s) => new Set(s.questions.map((q) => q.targets[0].id)).size === 7)).toBe(
    true,
  );
});
