import { test, expect, confirmDialog, type Page } from './fixtures';
import { examReadyFixture, rows, seedPack } from './exam-fixture';
import type { Attempt, Session } from '../src/domain/models';

// v0.14.5: Practice difficult words and Retake exam stay on the pack card whatever else is
// active; launching one while another activity is paused asks how to switch. v0.15.3 moves
// Retake exam beside the primary action and the difficult-word action below them.

async function seedLearnedPack(page: Page, difficult = 2) {
  const fixture = examReadyFixture(6);
  for (const word of fixture.words.slice(0, difficult)) word.manuallyDifficult = true;
  await seedPack(page, fixture);
  return fixture;
}

const card = (page: Page) => page.locator('.pack-card').first();
const difficultAction = (page: Page) =>
  card(page).getByRole('button', { name: /^Practice difficult words/ });
const active = async (page: Page) =>
  (await rows<Session>(page, 'sessions')).filter((s) => s.status === 'active');

async function startQuickPractice(page: Page) {
  await page.goto('/');
  await page
    .locator('.activity-card')
    .filter({ hasText: 'Quick practice' })
    .getByRole('button', { name: 'Start practice', exact: true })
    .click();
  await page.locator('.question-area').waitFor();
  await page.getByRole('button', { name: 'Save & exit' }).click();
}

test('the card shows both secondary actions with the difficult-word count in both themes', async ({
  page,
}, info) => {
  await seedLearnedPack(page);
  await page.goto('/packs/synthetic-pack');
  const action = difficultAction(page);
  await expect(action).toHaveAccessibleName('Practice difficult words (2)');
  await expect(action).toBeEnabled();
  await expect(action).toHaveCSS('opacity', '1');
  await expect(card(page).getByRole('button', { name: 'Retake exam' })).toBeVisible();
  // v0.15.3: the two large actions lead; the difficult-word action sits below them with its
  // count at the right, muted.
  const retake = (await card(page)
    .locator('.pack-main-actions')
    .getByRole('button', { name: 'Retake exam' })
    .boundingBox())!;
  expect((await action.boundingBox())!.y).toBeGreaterThan(retake.y + retake.height);
  const label = action.locator('span').first();
  const count = action.locator('.pack-action-count');
  await expect(count).toHaveText('(2)');
  const [labelBox, countBox, buttonBox] = await Promise.all([
    label.boundingBox(),
    count.boundingBox(),
    action.boundingBox(),
  ]);
  expect(countBox!.x).toBeGreaterThan(labelBox!.x + labelBox!.width);
  expect(buttonBox!.x + buttonBox!.width - (countBox!.x + countBox!.width)).toBeLessThan(24);
  for (const theme of ['dark', 'light'] as const) {
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
    const [labelColor, countColor] = await Promise.all([
      label.evaluate((e) => getComputedStyle(e).color),
      count.evaluate((e) => getComputedStyle(e).color),
    ]);
    expect(countColor).not.toBe(labelColor);
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 900 });
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
      ).toBeLessThanOrEqual(1);
      await card(page).screenshot({
        path: info.outputPath(`pack-card-${theme}-${width}.png`),
        animations: 'disabled',
      });
    }
  }
  // No eligible word: still shown with (0), disabled.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const open = indexedDB.open('kotoba');
        open.onsuccess = () => {
          const tx = open.result.transaction('words', 'readwrite');
          const store = tx.objectStore('words');
          store.getAll().onsuccess = (e) => {
            for (const word of (e.target as IDBRequest).result)
              store.put({ ...word, manuallyDifficult: false });
          };
          tx.oncomplete = () => {
            open.result.close();
            resolve();
          };
        };
      }),
  );
  await page.reload();
  await expect(difficultAction(page)).toHaveAccessibleName('Practice difficult words (0)');
  await expect(difficultAction(page)).toBeDisabled();
});

test('ordinary practice paused elsewhere: cancel changes nothing, finish keeps answers and starts difficult words', async ({
  page,
}) => {
  await seedLearnedPack(page);
  await startQuickPractice(page);
  const [paused] = await active(page);
  await page.goto('/packs/synthetic-pack');
  await expect(difficultAction(page)).toBeEnabled();
  await expect(card(page).getByRole('button', { name: 'Retake exam' })).toBeEnabled();
  await difficultAction(page).click();
  const dialog = page.getByRole('dialog', { name: 'Ongoing practice' });
  await expect(dialog).toContainText('You have an unfinished practice session.');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  expect((await active(page)).map(({ id }) => id)).toEqual([paused.id]);
  await difficultAction(page).click();
  await dialog.getByRole('button', { name: 'Finish session and practice difficult words' }).click();
  await expect(dialog).toContainText('Submitted answers and progress will be kept.');
  await confirmDialog(page, 'Finish session and practice difficult words');
  await page.locator('.question-area').waitFor();
  const now = await active(page);
  expect(now).toHaveLength(1);
  expect(now[0].id).toMatch(/^isolated-/);
  expect(now[0].config.packActivity).toBe('difficult');
  const old = (await rows<Session>(page, 'sessions')).find((s) => s.id === paused.id)!;
  expect(old.status).toBe('completed');
});

test('Retake exam while practice is paused finishes it only after confirmation and opens the entrance', async ({
  page,
}) => {
  await seedLearnedPack(page);
  await startQuickPractice(page);
  await page.goto('/packs/synthetic-pack');
  await card(page).getByRole('button', { name: 'Retake exam' }).click();
  const dialog = page.getByRole('dialog', { name: 'Ongoing practice' });
  await dialog.getByRole('button', { name: 'Finish session and open the Final exam' }).click();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeVisible();
  await page.keyboard.press('Escape');
  expect(await active(page)).toHaveLength(1);
  await card(page).getByRole('button', { name: 'Retake exam' }).click();
  await dialog.getByRole('button', { name: 'Finish session and open the Final exam' }).click();
  await confirmDialog(page, 'Finish session and open the Final exam');
  await expect(page.getByRole('button', { name: 'Begin exam' })).toBeEnabled();
  expect(await active(page)).toHaveLength(0);
});

test('an exam in progress is submitted only after a confirmation that names the consequence', async ({
  page,
}) => {
  await seedLearnedPack(page);
  await page.goto('/packs/synthetic-pack/exam');
  await page.getByRole('button', { name: 'Begin exam' }).click();
  await expect(page.locator('.question-area[data-exercise]')).toBeVisible();
  await page.getByLabel('Your answer').fill('exam meaning 0');
  await page.getByRole('button', { name: 'Save & exit' }).click();
  await page.goto('/packs/synthetic-pack');
  const [exam] = await active(page);
  expect(exam.exam).toBeTruthy();
  await expect(card(page).getByRole('button', { name: 'Resume exam' })).toBeVisible();
  await expect(card(page).getByRole('button', { name: 'Retake exam' })).toBeVisible();
  await difficultAction(page).click();
  const dialog = page.getByRole('dialog', { name: 'Ongoing Final exam' });
  await expect(dialog).toContainText('You have a Final exam in progress for');
  await dialog.getByRole('button', { name: 'Submit exam and practice difficult words' }).click();
  await expect(dialog).toContainText(
    'Saved answers will be scored now. Unanswered questions receive no credit. An incomplete Final exam cannot pass.',
  );
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await page.keyboard.press('Escape');
  expect((await active(page)).map(({ id }) => id)).toEqual([exam.id]);
  expect((await rows<Attempt>(page, 'attempts')).filter((a) => a.sessionId === exam.id)).toEqual(
    [],
  );
  await difficultAction(page).click();
  await dialog.getByRole('button', { name: 'Submit exam and practice difficult words' }).click();
  await confirmDialog(page, 'Submit exam and practice difficult words');
  await page.locator('.question-area').waitFor();
  const submitted = (await rows<Session>(page, 'sessions')).find((s) => s.id === exam.id)!;
  expect(submitted.status).toBe('completed');
  const scored = (await rows<Attempt>(page, 'attempts')).filter((a) => a.sessionId === exam.id);
  expect(scored).toHaveLength(1);
  expect(scored[0].answer).toBe('exam meaning 0');
  expect((await active(page))[0].id).toMatch(/^isolated-/);
});

// A65: an answer kept only in the device's draft journal (the page closed before the autosave or
// Save & exit committed it) is scored when the interrupted exam is submitted from the pack card,
// exactly as reopening the exam would restore it.
test('submitting an interrupted exam from the pack card scores its journaled answer once', async ({
  page,
}) => {
  await seedLearnedPack(page);
  await page.goto('/packs/synthetic-pack/exam');
  await page.getByRole('button', { name: 'Begin exam' }).click();
  await expect(page.locator('.question-area[data-exercise]')).toBeVisible();
  await expect(page.getByLabel('Your answer')).toBeEditable();
  // Every database write from this page fails, as if the browser closed before it committed.
  await page.evaluate(() => {
    IDBObjectStore.prototype.put = () => {
      throw new DOMException('Synthetic closed page', 'AbortError');
    };
  });
  await page.getByLabel('Your answer').fill('exam meaning 0');
  await expect
    .poll(() =>
      page.evaluate(
        () => Object.keys(localStorage).filter((k) => k.startsWith('kotoba-exam-draft:')).length,
      ),
    )
    .toBe(1);
  await page.goto('/packs/synthetic-pack');
  const [exam] = await active(page);
  expect(exam.exam!.responses).toEqual({});
  await difficultAction(page).click();
  await page
    .getByRole('dialog', { name: 'Ongoing Final exam' })
    .getByRole('button', { name: 'Submit exam and practice difficult words' })
    .click();
  await confirmDialog(page, 'Submit exam and practice difficult words');
  await page.locator('.question-area').waitFor();
  const submitted = (await rows<Session>(page, 'sessions')).find((s) => s.id === exam.id)!;
  expect(submitted.status).toBe('completed');
  const scored = (await rows<Attempt>(page, 'attempts')).filter((a) => a.sessionId === exam.id);
  expect(scored.map((a) => a.answer)).toEqual(['exam meaning 0']);
  expect(submitted.exam!.responses[scored[0].questionId]?.answer).toBe('exam meaning 0');
});
