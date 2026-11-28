import { test, expect, type Page } from '@playwright/test';
import type { Attempt, Session, Settings } from '../src/domain/models';

async function rows<T>(page: Page, table: string): Promise<T[]> {
  return page.evaluate(
    (table) =>
      new Promise((resolve, reject) => {
        const request = indexedDB.open('kotoba');
        request.onsuccess = () => {
          const database = request.result;
          const tx = database.transaction(table);
          const get = tx.objectStore(table).getAll();
          get.onsuccess = () => resolve(get.result);
          tx.oncomplete = () => database.close();
          tx.onerror = () => reject(tx.error);
        };
        request.onerror = () => reject(request.error);
      }),
    table,
  ) as Promise<T[]>;
}
const current = async (page: Page) =>
  (await rows<Session>(page, 'sessions')).find((s) => s.status === 'active')!;
async function setup(page: Page, exercise: string, count = 1) {
  await page.goto('/practice');
  await page.locator('details.exercise-options > summary').click();
  await page.locator('details.advanced-options > summary').click();
  await page.locator('.config-exercise').first().waitFor();
  for (const label of await page.locator('.config-exercise').all())
    await label
      .getByRole('checkbox')
      .setChecked((await label.locator('h3').textContent()) === exercise);
  await page.getByLabel('Choose exercises adaptively').uncheck();
  await page.getByLabel('Question count', { exact: true }).fill(String(count));
  await page.getByLabel('Maximum corrective retries per word').fill('0');
}
async function start(page: Page) {
  await page.getByRole('button', { name: 'Start practice', exact: true }).click();
  await expect(page.locator('.question-area')).toBeVisible();
}
async function bodyFocus(page: Page) {
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
}
test.beforeEach(async ({ page }) => {
  page.on('dialog', (d) => d.accept());
  await page.goto('/sentences');
  await page.getByRole('button', { name: 'Add optional contextual examples' }).click();
  await expect(page.locator('.sentence-card')).toHaveCount(4);
});

test('readings default to introductions only, reveal per question and save reading assistance', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Quick practice', exact: true }).click();
  let s = await current(page);
  await expect(page.locator('.word-detail')).toContainText(s.questions[0].targets[0].reading);
  await page.getByRole('button', { name: 'Finish session', exact: true }).click();
  await setup(page, 'Meaning recall', 2);
  await expect(page.getByLabel('Reading display', { exact: true })).toHaveValue('introductions');
  await start(page);
  s = await current(page);
  await expect(page.locator('.question-area rt, .question-area .revealed-reading')).toHaveCount(0);
  await page.keyboard.press('Alt+r');
  await expect(page.locator('.question-area rt, .question-area .revealed-reading')).toHaveText(
    s.questions[0].targets[0].reading,
  );
  await page.reload();
  await expect(page.locator('.question-area rt, .question-area .revealed-reading')).toHaveText(
    s.questions[0].targets[0].reading,
  );
  await page.getByLabel('Your answer').fill(s.questions[0].expected[0]);
  await page.getByLabel('Your answer').press('Enter');
  await expect(page.locator('.feedback')).toBeVisible();
  await bodyFocus(page);
  await page.keyboard.press('Space');
  await expect(page.locator('.feedback')).toHaveCount(0);
  await expect(page.locator('.question-area rt, .question-area .revealed-reading')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Show reading/ })).toBeVisible();
  expect((await rows<Attempt>(page, 'attempts'))[0].readingAssisted).toBe(true);
});

test('Japanese input handles live typing, pending n, cursor edits, selection, paste, native IME and remembered toggle', async ({
  page,
}) => {
  await setup(page, 'Kanji reading', 2);
  await start(page);
  const readingQuestion = (await current(page)).questions[0];
  await page.getByRole('button', { name: 'Hint', exact: true }).click();
  await expect(page.locator('.hint')).toContainText(readingQuestion.targets[0].meanings[0]);
  await expect(page.locator('.hint')).not.toContainText(readingQuestion.targets[0].reading);
  const input = page.getByLabel('Your answer');
  const toggle = page.getByRole('button', { name: 'Convert romaji to kana' });
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  for (const [romaji, kana] of [
    ['taberu', 'たべる'],
    ['gakkou', 'がっこう'],
    ['akirameru', 'あきらめる'],
    ['shouganai', 'しょうがない'],
    ['neko', 'ねこ'],
    ['NEKO', 'ネコ'],
  ]) {
    await input.fill('');
    await input.pressSequentially(romaji);
    await expect(input).toHaveValue(kana);
  }
  await input.fill('');
  await input.pressSequentially('kakunin');
  await expect(input).toHaveValue('かくにn');
  await input.press('Enter');
  await expect(page.locator('.feedback')).toBeVisible();
  expect((await rows<Attempt>(page, 'attempts'))[0].answer).toBe('かくにん');
  await bodyFocus(page);
  await page.keyboard.press('Space');
  await expect(input).toBeEnabled();
  await input.fill('ねこ');
  await input.press('Home');
  await input.pressSequentially('a');
  await expect(input).toHaveValue('あねこ');
  expect(await input.evaluate((el: HTMLInputElement) => el.selectionStart)).toBe(1);
  await input.press('Delete');
  await expect(input).toHaveValue('あこ');
  await input.press('Backspace');
  await expect(input).toHaveValue('こ');
  await input.fill('あねこ');
  await input.evaluate((el: HTMLInputElement) => el.setSelectionRange(1, 2));
  await input.pressSequentially('inu');
  await expect(input).toHaveValue('あいぬこ');
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await input.fill('');
  await page.evaluate(() => navigator.clipboard.writeText('猫 カタカナ neko'));
  await input.press('Control+v');
  await expect(input).toHaveValue('猫 カタカナ ねこ');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await input.fill('');
  await input.pressSequentially('neko');
  await expect(input).toHaveValue('neko');
  await page.reload();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await input.dispatchEvent('compositionstart');
  await input.fill('hon');
  await expect(input).toHaveValue('hon');
  await input.fill('本');
  for (const key of ['Enter', ' '])
    await input.dispatchEvent('keydown', {
      key,
      code: key === ' ' ? 'Space' : 'Enter',
      keyCode: 229,
      isComposing: true,
      bubbles: true,
    });
  await expect(page.locator('.feedback')).toHaveCount(0);
  await input.dispatchEvent('compositionend');
  await input.press('Enter');
  await expect(page.locator('.feedback')).toBeVisible();
  await bodyFocus(page);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Your answers', exact: true })).toBeVisible();
  await setup(page, 'Japanese recall');
  await start(page);
  await expect(toggle).toHaveAttribute('aria-pressed', 'true'); // separate production preference
});

test('matching evaluates immediately, survives reload and finishes solely by selecting cards', async ({
  page,
}, testInfo) => {
  await setup(page, 'Matching pairs', 3);
  await start(page);
  const s = await current(page);
  const q = s.questions[0];
  const left = page.locator('.japanese-card');
  const right = page.locator('.matching-board>div').nth(1).locator('button');
  await expect(page.locator('.japanese-card small')).toHaveCount(0);
  await left.nth(0).click();
  await right.nth(q.choices.findIndex((c) => c.id === q.targets[1].id)).click();
  await expect(page.locator('.incorrect-choice')).toHaveCount(2);
  await expect(page.locator('.feedback')).toHaveCount(0);
  await expect.poll(async () => (await rows<Attempt>(page, 'attempts')).length).toBe(1);
  await left.nth(0).click();
  await right.nth(q.choices.findIndex((c) => c.id === q.targets[0].id)).click();
  await expect(left.nth(0)).toHaveClass(/matched/);
  await expect(left.nth(0)).toBeDisabled();
  await page.screenshot({ path: testInfo.outputPath('matching-completed-pair.png') });
  await page.reload();
  await expect(left.nth(0)).toBeDisabled();
  for (let i = 1; i < q.targets.length; i++) {
    await left.nth(i).click();
    await right.nth(q.choices.findIndex((c) => c.id === q.targets[i].id)).click();
  }
  await expect(page.getByRole('heading', { name: 'Your answers', exact: true })).toBeVisible();
  const attempts = await rows<Attempt>(page, 'attempts');
  expect(attempts).toHaveLength(4);
  expect(attempts.filter((a) => a.phase === 'corrective')).toHaveLength(1);
  expect(attempts.find((a) => a.result === 'incorrect')).toMatchObject({
    vocabularyId: q.targets[0].id,
    distractorId: q.targets[1].id,
  });
  await page.getByText('Checked answer details', { exact: true }).click();
  await expect(
    page.getByText('Corrective success: 100% · 1 unassisted checked retries'),
  ).toBeVisible();
});

test('immediate matching exams mark wrong pairs honestly and continue without confirmations', async ({
  page,
}) => {
  await setup(page, 'Matching pairs', 3);
  await page.getByLabel('Session type', { exact: true }).selectOption('exam');
  await start(page);
  const q = (await current(page)).questions[0];
  await page.locator('.japanese-card').nth(0).click();
  await page
    .locator('.matching-board>div')
    .nth(1)
    .locator('button')
    .nth(q.choices.findIndex((c) => c.id === q.targets[1].id))
    .click();
  await expect(page.locator('.japanese-card').nth(0)).toHaveClass(/incorrect-choice/);
  await expect(page.locator('.japanese-card').nth(0)).not.toHaveClass(/matched/);
  await expect(page.locator('.feedback')).toHaveCount(0);
  await page.reload();
  await expect(page.getByText('Try again', { exact: true })).toHaveCount(0);
  await expect(page.locator('.japanese-card').nth(0)).toContainText('Incorrect');
  await expect(page.locator('.japanese-card').nth(0)).toBeDisabled();
  await expect(page.locator('.japanese-card').nth(1)).toBeEnabled();
});

test('mental recall uses Enter and Space, advances after ratings and presents meaningful metrics everywhere', async ({
  page,
}) => {
  await setup(page, 'Mental recall', 3);
  await start(page);
  for (let i = 0; i < 3; i++) {
    const before = (await current(page)).index;
    await bodyFocus(page);
    await page.keyboard.press(i % 2 ? 'Space' : 'Enter');
    await expect(page.getByRole('button', { name: /Partially knew/ })).toBeVisible();
    await page.keyboard.press(String(3 - i));
    await expect
      .poll(async () => {
        const s = await current(page);
        return !s || s.index !== before;
      })
      .toBeTruthy();
  }
  await expect(page.getByText('33% full recall', { exact: true })).toBeVisible();
  await expect(
    page.getByText('1 known · 1 partially known · 1 unknown · 3 completed self-assessments'),
  ).toBeVisible();
  await expect(page.locator('.results-metrics')).toContainText('Self-assessed recall');
  await page.getByText('Checked answer details', { exact: true }).click();
  await expect(
    page.getByText('Independent recall: Not assessed · 0 eligible initial answers'),
  ).toBeVisible();
  for (const route of ['/history', '/', '/statistics']) {
    await page.goto(route);
    await expect(page.getByText(/33%.*self-assessed|33% full recall/).first()).toBeVisible();
  }
  await page.goto('/practice');
  await page.locator('details.exercise-options > summary').click();
  await page.locator('details.advanced-options > summary').click();
  await page.getByLabel('Word selection', { exact: true }).selectOption('weak');
  // One rating per word is insufficient for the repeated-difficulty weak heuristic;
  // missed practice still covers every partial and unknown word.
  await page.goto('/history');
  await page.getByRole('button', { name: 'Review', exact: true }).click();
  await page.getByRole('button', { name: 'Practice missed words', exact: true }).click();
  await expect(page.locator('.question-area')).toBeVisible();
  expect(new Set((await current(page)).questions.map((q) => q.targets[0].id)).size).toBe(2);
});

test('deferred matching and reading assessment protect answers and do not alter Quick Practice', async ({
  page,
}) => {
  const before = (await rows<Settings>(page, 'settings'))[0].config;
  await setup(page, 'Matching pairs', 3);
  await page.getByLabel('Session type', { exact: true }).selectOption('exam');
  await page.getByLabel('Feedback timing').selectOption('deferred');
  await page.getByLabel('Automatic advance after correct answers').selectOption('1000');
  await start(page);
  const s = await current(page);
  const q = s.questions[0];
  // Deliberately swap two choices. Saving/disabled styles must not disclose correctness.
  for (let i = 0; i < q.targets.length; i++) {
    await page.locator('.japanese-card').nth(i).click();
    const choiceId = q.targets[i < 2 ? 1 - i : i].id;
    await page
      .locator('.matching-board>div')
      .nth(1)
      .locator('button')
      .nth(q.choices.findIndex((c) => c.id === choiceId))
      .click();
    if (i < q.targets.length - 1) {
      await expect(page.locator('.japanese-card.submitted')).toHaveCount(i + 1);
      await expect(page.locator('.matched, .incorrect-choice, .feedback, rt')).toHaveCount(0);
      await expect(page.getByRole('button', { name: /Show reading|Reveal answer/ })).toHaveCount(0);
    }
  }
  await expect(page.getByRole('heading', { name: 'Your answers', exact: true })).toBeVisible();
  expect((await rows<Settings>(page, 'settings'))[0].config).toEqual(before);
  await setup(page, 'Kanji reading', 2);
  await page.getByRole('button', { name: 'Recall assessment preset' }).click();
  // Explicit reading-only assessment.
  for (const label of await page.locator('.config-exercise').all())
    await label
      .getByRole('checkbox')
      .setChecked((await label.locator('h3').textContent()) === 'Kanji reading');
  await start(page);
  await page.keyboard.press('Alt+r');
  await expect(page.locator('rt')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Show reading/ })).toHaveCount(0);
  const assessment = await current(page);
  await page.getByLabel('Your answer').fill(assessment.questions[0].expected[0]);
  await page.getByLabel('Your answer').press('Enter');
  await expect(page.locator('.feedback-saved')).toBeVisible();
  await expect(page.locator('.feedback')).not.toContainText(
    assessment.questions[0].targets[0].reading,
  );
  await page.waitForTimeout(1200); // Correct deferred answer must not trigger the configured timer.
  expect((await current(page)).index).toBe(0);
  expect((await rows<Settings>(page, 'settings'))[0].config).toEqual(before);
});

test('Japanese-only context needs author approval and explicit Quick Practice saves survive temporary launches', async ({
  page,
}) => {
  await setup(page, 'Sentence completion');
  await page.getByLabel('Sentence completion context').selectOption('japanese-only');
  await page.getByRole('button', { name: 'Start practice', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('author-approved');
  expect(await current(page)).toBeUndefined();
  await page.goto('/sentences');
  await page.getByRole('button', { name: 'Add sentence', exact: true }).click();
  await page.getByLabel('Target vocabulary', { exact: true }).selectOption('context-water');
  await page.getByLabel('Text before target').fill('氷が溶けると');
  await page.getByLabel('Target surface / blank text').fill('水');
  await page.getByLabel('Text after target').fill('になります。');
  await page.getByLabel('English translation').fill('When ice melts, it becomes water.');
  await page.getByLabel('Context meanings · one per line').fill('water');
  await page.getByLabel('Accepted blank answers · one per line').fill('水\nみず');
  await page.getByLabel('Sufficiently disambiguated for Japanese-only completion').check();
  await page.getByRole('button', { name: 'Save sentence', exact: true }).click();
  await expect(page.locator('.sentence-card')).toHaveCount(5);
  await setup(page, 'Sentence completion');
  await page.getByLabel('Sentence completion context').selectOption('japanese-only');
  await start(page);
  await expect(page.locator('.question-prompt')).toHaveText('氷が溶けると＿＿＿になります。');
  await expect(page.locator('.context-translation')).toHaveCount(0);
  await page.getByLabel('Your answer').pressSequentially('mizu');
  await page.getByLabel('Your answer').press('Enter');
  await expect(page.locator('.feedback-correct')).toBeVisible();
  await bodyFocus(page);
  await page.keyboard.press('Space');
  expect((await rows<Attempt>(page, 'attempts'))[0]).toMatchObject({
    contextualVariant: 'japanese-only',
    hint: false,
  });
  await setup(page, 'Meaning recall', 7);
  await page.getByRole('button', { name: 'Save as Quick Practice preferences' }).click();
  await expect(page.getByText('Quick Practice preferences saved.', { exact: true })).toBeVisible();
  await page.goto('/');
  await page.locator('.exercise-card').filter({ hasText: 'Matching pairs' }).click();
  await expect(page.locator('.matching-board')).toBeVisible();
  await page.getByRole('button', { name: 'Finish session', exact: true }).click();
  await page.goto('/');
  await page.getByRole('button', { name: 'Quick practice', exact: true }).click();
  const saved = await current(page);
  expect(saved.config.exercises).toEqual(['ja-en-type']);
  expect(saved.config.count).toBe(7);
});

test('learner audit covers remaining exercise renderers, normal translations, English spaces and keyboard repeat', async ({
  page,
}, testInfo) => {
  const errors: string[] = [];
  const external: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await page.context().route('**/*', (route) => {
    if (new URL(route.request().url()).hostname === '127.0.0.1') return route.continue();
    external.push(route.request().url());
    return route.abort();
  });
  for (const exercise of [
    'Japanese → English',
    'English → Japanese',
    'Meaning recall',
    'Japanese recall',
    'Meaning in context',
    'Sentence completion',
    'Scaffolded completion',
  ]) {
    await setup(page, exercise);
    await start(page);
    const s = await current(page);
    const q = s.questions[0];
    if (q.exercise === 'context-meaning') {
      await expect(page.locator('.question-area')).not.toContainText(q.example!.translation);
      await expect(page.getByRole('button', { name: 'Convert romaji to kana' })).toHaveCount(0);
    }
    if (q.exercise === 'sentence-completion' || q.exercise === 'sentence-choice')
      await expect(page.locator('.context-translation')).toHaveText(q.example!.translation);
    if (q.choices.length) {
      await bodyFocus(page);
      await page.keyboard.press(String(q.choices.findIndex((c) => c.id === q.targets[0].id) + 1));
    } else {
      const input = page.getByLabel('Your answer');
      if (q.exercise === 'ja-en-type' || q.exercise === 'context-meaning') {
        await input.fill('multiword');
        await input.press('Space');
        await input.pressSequentially('answer');
        await expect(input).toHaveValue('multiword answer');
      }
      await input.fill(q.expected[0]);
      await input.dispatchEvent('keydown', {
        key: 'Enter',
        code: 'Enter',
        repeat: true,
        bubbles: true,
      });
      await expect(page.locator('.feedback')).toHaveCount(0);
      await input.press('Enter');
    }
    await expect(page.locator('.feedback-correct')).toBeVisible();
    await expect(page.locator('.feedback')).toContainText(q.targets[0].reading);
    await bodyFocus(page);
    await page.keyboard.press('Space');
    await expect(page.getByRole('heading', { name: 'Your answers', exact: true })).toBeVisible();
    expect((await rows<Attempt>(page, 'attempts')).find((a) => a.questionId === q.id)?.hint).toBe(
      false,
    );
  }
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/statistics');
    await expect(page.locator('.self-assessment-summary')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({ path: testInfo.outputPath(`statistics-${width}.png`), fullPage: true });
  }
  expect(errors).toEqual([]);
  expect(external).toEqual([]);
});
