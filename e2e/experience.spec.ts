import {
  test,
  confirmDialog,
  expect,
  customPractice,
  seedPracticeExam,
  type Page,
} from './fixtures';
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
  await customPractice(page, [exercise], { count });
}
async function start(page: Page) {
  await page.getByRole('button', { name: 'Start practice', exact: true }).click();
  await expect(page.locator('.question-area')).toBeVisible();
}
async function bodyFocus(page: Page) {
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
}
test.beforeEach(async ({ page }) => {
  await page.goto('/settings?section=data');
  await page.getByRole('button', { name: /Add contextual example sentences/ }).click();
  await expect.poll(async () => (await rows(page, 'examples')).length).toBe(4);
});

test('readings default to introductions only, reveal per question and keep meaning credit (A26)', async ({
  page,
}) => {
  await page.goto('/');
  await page
    .locator('.activity-card')
    .filter({ hasText: 'Quick practice' })
    .getByRole('button', { name: 'Start practice', exact: true })
    .click();
  let s = await current(page);
  // PA-08: the introduction reveals the word, its reading included, like pack introductions.
  await page.getByRole('button', { name: /^Continue/ }).click();
  await expect(page.locator('.recall-answer')).toContainText(s.questions[0].targets[0].reading);
  await page.getByRole('button', { name: 'Finish session', exact: true }).click();
  await confirmDialog(page);
  // Navigate only after the finish committed, or Practice still offers the active session.
  await expect.poll(async () => !!(await current(page))).toBe(false);
  await page.goto('/settings?section=learning');
  await expect(page.getByLabel('Word readings', { exact: true })).toHaveValue('introductions');
  await setup(page, 'Meaning recall', 2);
  await start(page);
  s = await current(page);
  await expect(page.locator('.question-area rt, .question-area .revealed-reading')).toHaveCount(0);
  await page.keyboard.press('Alt+Shift+f');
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
  // The reading adds only the pronunciation of the visible prompt, not the tested meaning.
  await expect(page.locator('.feedback')).not.toContainText('reading assistance');
  await bodyFocus(page);
  await page.keyboard.press('Space');
  await expect(page.locator('.feedback')).toHaveCount(0);
  await expect(page.locator('.question-area rt, .question-area .revealed-reading')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Show reading/ })).toBeVisible();
  expect((await rows<Attempt>(page, 'attempts'))[0].readingAssisted).toBe(false);
});

test('Japanese input handles live typing, pending n, cursor edits, selection, paste, native IME and remembered toggle', async ({
  page,
}) => {
  await setup(page, 'Kanji reading', 2);
  await start(page);
  await expect(page.getByRole('button', { name: 'Hint', exact: true })).toHaveCount(0);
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
  await expect(page.getByRole('heading', { name: 'Session results', exact: true })).toBeVisible();
  await setup(page, 'Sentence completion');
  await start(page);
  await expect(toggle).toHaveAttribute('aria-pressed', 'true'); // separate completion preference
});

test('matching evaluates immediately, survives reload and finishes with Continue on the completed board', async ({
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
  // v0.14.1: the completed board stays with one compact result until Continue.
  await expect(page.locator('.matching-complete')).toHaveText(/All pairs matched/);
  await expect(page.locator('.japanese-card.matched')).toHaveCount(q.targets.length);
  await expect(page.locator('.vocabulary-feedback')).toHaveCount(0);
  await page.getByRole('button', { name: /^Continue/ }).click();
  await expect(page.getByRole('heading', { name: 'Session results', exact: true })).toBeVisible();
  const attempts = await rows<Attempt>(page, 'attempts');
  expect(attempts).toHaveLength(4);
  expect(attempts.filter((a) => a.phase === 'corrective')).toHaveLength(1);
  expect(attempts.find((a) => a.result === 'incorrect')).toMatchObject({
    vocabularyId: q.targets[0].id,
    distractorId: q.targets[1].id,
  });
});

test('immediate matching exams mark wrong pairs honestly and continue without confirmations', async ({
  page,
}) => {
  await seedPracticeExam(page, ['Matching pairs'], { count: 3, feedback: 'immediate' });
  await expect(page.locator('.question-area')).toBeVisible();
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
  await expect(page.locator('.results-metrics')).toContainText('Not assessed');
  const attempts = await rows<Attempt>(page, 'attempts');
  expect(attempts.map((a) => a.assessment).sort()).toEqual(['did-not-know', 'knew', 'partial']);
  // v0.14.2: no eligible words is explained instead of an unexplained disabled button.
  await expect(
    page.getByRole('button', { name: 'Practice difficult words', exact: true }),
  ).toHaveCount(0);
  await expect(page.locator('.results-actions')).toContainText('No difficult words to practice');
  await page.goto('/history');
  await expect(page.getByRole('heading', { name: 'Statistics', exact: true })).toBeVisible();
});

test('deferred matching and reading assessment protect answers and do not alter Quick Practice', async ({
  page,
}) => {
  const before = (await rows<Settings>(page, 'settings'))[0].config;
  await seedPracticeExam(page, ['Matching pairs'], { count: 3, feedback: 'deferred' });
  await expect(page.locator('.question-area')).toBeVisible();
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
  await expect(
    page.getByRole('heading', { name: 'Practice exam results', exact: true }),
  ).toBeVisible();
  // PA-17: an earlier Practice exam stays readable but can no longer be retaken.
  await expect(page.getByRole('button', { name: /Retake exam/ })).toHaveCount(0);
  expect((await rows<Settings>(page, 'settings'))[0].config).toEqual(before);
  // Explicit reading-only deferred exam.
  await seedPracticeExam(page, ['Kanji reading'], { count: 2, feedback: 'deferred' });
  await expect(page.locator('.question-area')).toBeVisible();
  await page.keyboard.press('Alt+Shift+f');
  await expect(page.locator('rt')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Show reading/ })).toHaveCount(0);
  const assessment = await current(page);
  await page.getByLabel('Your answer').fill(assessment.questions[0].expected[0]);
  await page.getByLabel('Your answer').press('Enter');
  await expect.poll(async () => (await current(page)).index).toBe(1);
  await expect(page.locator('.feedback')).toHaveCount(0);
  await expect(page.getByLabel('Your answer')).toHaveValue('');
  expect((await rows<Settings>(page, 'settings'))[0].config).toEqual(before);
});

test('retired Japanese-only approval is preserved and explicit Quick Practice saves survive temporary launches', async ({
  page,
}) => {
  // A19: Japanese-only completion is retired; authoring no longer offers approval.
  await page.goto('/vocabulary');
  await page.locator('.word-link').filter({ hasText: '水' }).click();
  await page.getByRole('button', { name: 'Add example sentence', exact: true }).click();
  await page.getByLabel('Configure authored exercise answers').check();
  await page.getByLabel('Text before target').fill('氷が溶けると');
  await page.getByLabel('Target surface / blank text').fill('水');
  await page.getByLabel('Text after target').fill('になります。');
  await page.getByLabel('English translation').fill('When ice melts, it becomes water.');
  await page.getByLabel('Context meanings (optional) · one per line').fill('water');
  await page
    .getByLabel('Accepted blank answers · include contextual kana, one per line')
    .fill('水\nみず');
  await expect(page.getByText(/Japanese-only/)).toHaveCount(0);
  await page.getByRole('button', { name: 'Save sentence', exact: true }).click();
  await expect.poll(async () => (await rows(page, 'examples')).length).toBe(5);
  type Stored = { id: string; japaneseOnly?: boolean; japanese: string; translation: string };
  const authored = async () =>
    (await rows<Stored>(page, 'examples')).find(
      (example) => example.japanese === '氷が溶けると水になります。',
    )!;
  expect((await authored()).japaneseOnly).toBeFalsy();
  // An approval saved before the retirement survives an ordinary edit.
  await page.evaluate(
    (id) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('kotoba');
        request.onsuccess = () => {
          const tx = request.result.transaction('examples', 'readwrite');
          const store = tx.objectStore('examples');
          const get = store.get(id);
          get.onsuccess = () => store.put({ ...get.result, japaneseOnly: true });
          tx.oncomplete = () => {
            request.result.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
        request.onerror = () => reject(request.error);
      }),
    (await authored()).id,
  );
  await page.reload();
  await page.locator('.word-link').filter({ hasText: '水' }).click();
  await page
    // Matched around the furigana over 氷 and 溶 (v0.14.9, D22).
    .locator('.word-examples blockquote')
    .filter({ hasText: /氷[ぁ-ゟ]*が溶[ぁ-ゟ]*けると/ })
    .getByRole('button', { name: 'Edit sentence', exact: true })
    .click();
  await page.getByLabel('English translation').fill('Melting ice becomes water.');
  await page.getByRole('button', { name: 'Save sentence', exact: true }).click();
  await expect.poll(async () => (await authored()).translation).toBe('Melting ice becomes water.');
  expect((await authored()).japaneseOnly).toBe(true);
  await page.goto('/practice?activity=preferences');
  const preferences = page.getByRole('dialog', { name: 'Quick practice preferences' });
  await preferences.getByLabel('Choose exercises adaptively').uncheck();
  await preferences.locator('.setup-exercises input').first().waitFor();
  const checked = preferences.locator('.setup-exercises input:checked');
  while (await checked.count()) await checked.first().uncheck();
  await preferences.getByLabel('Meaning recall', { exact: true }).check();
  await preferences.getByLabel('Question count').fill('7');
  await preferences.getByRole('button', { name: 'Save preferences', exact: true }).click();
  await expect(preferences).toHaveCount(0);
  await setup(page, 'Matching pairs', 6);
  await start(page);
  await expect(page.locator('.matching-board')).toBeVisible();
  await page.getByRole('button', { name: 'Finish session', exact: true }).click();
  await confirmDialog(page);
  await page.goto('/');
  await page
    .locator('.activity-card')
    .filter({ hasText: 'Quick practice' })
    .getByRole('button', { name: 'Start practice', exact: true })
    .click();
  await expect(page.locator('.question-area')).toBeVisible();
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
    await expect(page.getByRole('heading', { name: 'Session results', exact: true })).toBeVisible();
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
