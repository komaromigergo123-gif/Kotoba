import {
  test,
  addStarter,
  customPractice,
  confirmDialog,
  expect,
  readTable,
  type Locator,
  type Page,
  openSection,
} from './fixtures';
import { examReadyFixture, seedPack } from './exam-fixture';
import { refinementFixture } from './refinement-fixture';
import { decodePng, hexColor, near } from './png';
import type { Attempt, Session, Settings, Word } from '../src/domain/models';

// v0.15.0: the owner-approved product audit (issue #9, audit PA-01–PA-34).

const sessions = (page: Page) => readTable<Session>(page, 'sessions');
const settingsRow = async (page: Page) => (await readTable<Settings>(page, 'settings'))[0];

async function pauseCustomPractice(page: Page) {
  const setup = await customPractice(page, ['Type the meaning'], { count: 3 });
  await setup.getByRole('button', { name: 'Start practice', exact: true }).click();
  await expect(page.getByLabel('Your answer')).toBeVisible();
  await page.getByRole('button', { name: 'Save & exit', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Practice', exact: true })).toBeVisible();
  const active = (await sessions(page)).filter((s) => s.status === 'active');
  expect(active).toHaveLength(1);
  return active[0];
}

test('Practice always opens its hub, and a paused practice is never silently blocked (PA-01, PA-03)', async ({
  page,
}) => {
  await addStarter(page);
  const paused = await pauseCustomPractice(page);
  // The navigation tab opens the hub with Resume practice, not the paused exercise.
  await page.goto('/');
  await page.getByRole('link', { name: 'Practice', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Practice', exact: true })).toBeVisible();
  await expect(page.locator('.question-area')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Resume practice', exact: true })).toBeVisible();
  await page.reload();
  await expect(page.locator('.question-area')).toHaveCount(0);
  // Starting another practice stays enabled and asks: Cancel changes nothing.
  await page.locator('.activity-card').filter({ hasText: 'Custom practice' }).click();
  const setup = page.getByRole('dialog', { name: 'Custom practice' });
  const start = setup.getByRole('button', { name: 'Start practice', exact: true });
  await expect(start).toBeEnabled();
  await start.click();
  const conflict = page.getByRole('dialog', { name: 'Ongoing practice' });
  await expect(conflict).toBeVisible();
  await conflict.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(conflict).toBeHidden();
  expect((await sessions(page)).filter((s) => s.status === 'active')).toEqual([paused]);
  // Resume returns to the exact paused question.
  await page.getByRole('link', { name: 'Resume practice', exact: true }).click();
  await expect(page.getByLabel('Your answer')).toBeVisible();
  expect(page.url()).toContain(paused.id);
  // Home's Quick practice asks the same way instead of a disabled button.
  await page.getByRole('button', { name: 'Save & exit', exact: true }).click();
  await page.goto('/');
  const quick = page
    .locator('.quick-actions')
    .getByRole('button', { name: 'Quick practice', exact: true });
  await expect(quick).toBeEnabled();
  await quick.click();
  await expect(page.getByRole('dialog', { name: 'Ongoing practice' })).toBeVisible();
});

test('Practice menu Quick practice offers Start while pack practice is ongoing (PA-03)', async ({
  page,
}, info) => {
  const fixture = examReadyFixture(6);
  await seedPack(page, fixture);
  const pack = fixture.packs[0];
  await page.goto(`/packs/${pack.id}`);
  await page.locator('.pack-card').getByRole('button', { name: 'Practice', exact: true }).click();
  await expect(page.locator('.practice-active')).toBeVisible();
  await page.getByRole('button', { name: 'Save & exit', exact: true }).click();
  const [paused] = (await sessions(page)).filter((s) => s.status === 'active');
  expect(paused.config.packIds).toEqual([pack.id]);
  expect(paused.config.packActivity).toBe('practice');
  await page.getByRole('link', { name: 'Practice', exact: true }).click();
  const quick = page.locator('.learning-hero');
  const start = quick.getByRole('button', { name: 'Start practice', exact: true });
  await expect(start).toBeEnabled();
  await expect(
    quick.getByRole('link', { name: 'Resume pack practice', exact: true }),
  ).toBeVisible();
  const before = [await sessions(page), await readTable<Attempt>(page, 'attempts')];
  const dialog = page.getByRole('dialog', { name: 'Ongoing pack practice' });
  await start.click();
  await expect(dialog).toContainText(`You have an unfinished practice session in ${pack.name}.`);
  await expect(page).toHaveURL(/\/practice$/);
  for (const [theme, width, height] of [
    ['dark', 1440, 1000],
    ['light', 390, 844],
    ['dark', 360, 640],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
    await expect(dialog).toBeInViewport();
    const actions = await dialog.locator('.dialog-actions button').evaluateAll((buttons) =>
      buttons.map((button) => {
        const { x, y, width, height } = button.getBoundingClientRect();
        return { x, y, width, height };
      }),
    );
    for (const [index, a] of actions.entries()) {
      if (width < 640) expect(a.height).toBeGreaterThanOrEqual(44);
      expect(a.x).toBeGreaterThanOrEqual(0);
      expect(a.x + a.width).toBeLessThanOrEqual(width);
      for (const b of actions.slice(index + 1))
        expect(
          a.x + a.width < b.x ||
            b.x + b.width < a.x ||
            a.y + a.height < b.y ||
            b.y + b.height < a.y,
        ).toBe(true);
    }
    await page.screenshot({ path: info.outputPath(`quick-pack-conflict-${theme}-${width}.png`) });
  }
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/\/practice$/);
  expect([await sessions(page), await readTable<Attempt>(page, 'attempts')]).toEqual(before);
  await start.click();
  await dialog.getByRole('button', { name: 'Resume pack practice', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/packs/${pack.id}/session\\?session=${paused.id}$`));
  await page.getByRole('button', { name: 'Save & exit', exact: true }).click();
  await page.getByRole('link', { name: 'Practice', exact: true }).click();
  await start.click();
  const finish = 'Finish session and start new practice';
  await dialog.getByRole('button', { name: finish, exact: true }).click();
  expect(await sessions(page)).toEqual(before[0]);
  await confirmDialog(page, finish);
  await expect(page).toHaveURL(/\/practice\?session=/);
  const after = await sessions(page);
  expect(after).toHaveLength((before[0] as Session[]).length + 1);
  expect(after.find((s) => s.id === paused.id)).toMatchObject({
    status: 'completed',
    index: paused.index,
    questions: paused.questions,
    resolved: paused.resolved,
  });
  const active = after.filter((s) => s.status === 'active');
  expect(active).toHaveLength(1);
  expect(active[0].config.packIds).toEqual([]);
  expect(active[0].config.packActivity).toBeUndefined();
  expect(await readTable<Attempt>(page, 'attempts')).toEqual(before[1]);
});

test('Quick practice preferences hold the count and objective, edited without fighting the keyboard (PA-02, PA-10, PA-13)', async ({
  page,
}) => {
  await addStarter(page);
  // Settings no longer duplicates them; Readings groups both reading settings (PA-11).
  await page.goto('/settings?section=learning');
  await expect(page.getByRole('heading', { name: 'Readings', exact: true })).toBeVisible();
  await expect(page.getByLabel('Word readings', { exact: true })).toHaveValue('introductions');
  await expect(
    page.getByLabel('Sentence readings (furigana) · this device', { exact: true }),
  ).toHaveValue('on-demand');
  await expect(page.getByLabel('Session length')).toHaveCount(0);
  await expect(page.getByRole('radio', { name: /^Balanced/ })).toHaveCount(0);

  await page.goto('/practice?activity=preferences');
  const dialog = page.getByRole('dialog', { name: 'Quick practice preferences' });
  const count = dialog.getByLabel('Question count', { exact: true });
  const save = dialog.getByRole('button', { name: 'Save preferences', exact: true });
  // An empty draft is allowed while typing; it is validated, not replaced.
  await count.fill('');
  await expect(count).toHaveValue('');
  await expect(save).toBeDisabled();
  await expect(dialog.getByText(/Enter a whole number/)).toHaveCount(0);
  await count.pressSequentially('5');
  await expect(count).toHaveValue('5');
  for (const invalid of ['0', '10001']) {
    await count.fill(invalid);
    await expect(dialog.getByText('Enter a whole number from 1 to 10,000.')).toBeVisible();
    await expect(save).toBeDisabled();
  }
  await count.fill('250');
  await dialog.getByRole('radio', { name: /^Recall/ }).check();
  // All vocabulary or Selected packs; the pack list appears only for a selection.
  await expect(dialog.getByLabel('All vocabulary', { exact: true })).toBeChecked();
  await expect(dialog.getByRole('group', { name: 'Packs' })).toHaveCount(0);
  await dialog.getByLabel('Selected packs', { exact: true }).check();
  await expect(dialog.getByRole('group', { name: 'Packs' })).toBeVisible();
  await expect(dialog.getByText('Choose at least one pack.')).toBeVisible();
  await expect(save).toBeDisabled();
  const firstPack = dialog.getByRole('group', { name: 'Packs' }).getByRole('checkbox').first();
  await firstPack.check();
  await expect(save).toBeEnabled();
  await dialog.getByLabel('All vocabulary', { exact: true }).check();
  await dialog.getByLabel('Selected packs', { exact: true }).check();
  await expect(firstPack).toBeChecked();
  await dialog.getByLabel('All vocabulary', { exact: true }).check();
  await expect(save).toBeEnabled();
  await save.click();
  await expect(dialog).toBeHidden();
  await expect
    .poll(async () => {
      const { config } = await settingsRow(page);
      return [config.count, config.objective, config.packIds.length];
    })
    .toEqual([250, 'production', 0]);
  await page.goto('/practice');
  await page.getByRole('button', { name: 'Preferences', exact: true }).click();
  await expect(dialog.getByLabel('Question count', { exact: true })).toHaveValue('250');
  await expect(dialog.getByRole('radio', { name: /^Recall/ })).toBeChecked();
});

test('the unofficial Practice exam is gone; Review mistakes reads a finished session (PA-17, PA-09)', async ({
  page,
}) => {
  await addStarter(page);
  await page.goto('/practice');
  await expect(page.locator('.activity-card')).toHaveText([
    /Difficult words/,
    /Custom practice/,
    /Vocabulary review/,
  ]);
  // An old link to the removed activity opens the hub without a dialog.
  await page.goto('/practice?activity=exam');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const setup = await customPractice(page, ['Type the meaning'], { count: 2 });
  await setup.getByRole('button', { name: 'Start practice', exact: true }).click();
  await page.getByLabel('Your answer').fill('synthetic wrong answer');
  await page.getByRole('button', { name: /^Check answer/ }).click();
  await page.getByRole('button', { name: /^Continue/ }).click();
  await page.getByRole('button', { name: /^Reveal answer/ }).click();
  await page.getByRole('button', { name: /^Continue/ }).click();
  await expect(page.getByRole('heading', { name: 'Session results' })).toBeVisible();
  const before = [await sessions(page), await readTable<Attempt>(page, 'attempts')];
  await page.getByRole('button', { name: 'Review mistakes', exact: true }).click();
  const review = page.getByRole('dialog', { name: 'Review mistakes' });
  await expect(review.locator('.session-history-row')).toHaveCount(2);
  await expect(review).toContainText('Incorrect');
  await expect(review).toContainText('Answer revealed');
  await review.locator('.session-history-row').last().click();
  await expect(review).toContainText('synthetic wrong answer');
  await review.getByRole('button', { name: 'Close', exact: true }).click();
  // Read-only: nothing changed.
  expect([await sessions(page), await readTable<Attempt>(page, 'attempts')]).toEqual(before);
});

test('first run offers Start learning, and quick actions match the library (PA-07, PA-30, PA-15)', async ({
  page,
}) => {
  await page.goto('/');
  // v0.16.0: Home's compact quick actions; Custom practice lives in Practice.
  // v0.16.1: Difficult words starts at once and has a separate options button.
  for (const title of ['Quick practice', 'Difficult words (0)', 'Difficult words options'])
    await expect(
      page.locator('.quick-actions').getByRole('button', { name: title, exact: true }),
    ).toBeDisabled();
  await page.getByRole('button', { name: 'Add starter collection', exact: true }).click();
  const hero = page.locator('.learning-hero');
  await expect(hero.getByRole('button', { name: 'Start learning', exact: true })).toBeVisible();
  await expect(hero.getByRole('link', { name: /Browse packs/ })).toBeVisible();
  await expect(
    page.locator('.quick-actions').getByRole('button', { name: /^Difficult words \(\d+\)$/ }),
  ).toBeVisible();
  await hero.getByRole('button', { name: 'Start learning', exact: true }).click();
  await expect(page).toHaveURL(/\/packs\/[^/]+\/learn$/);
  // Packs: New pack and Import pack at the top level; the folder list stays (owner override).
  await page.goto('/packs');
  await expect(page.locator('.folder-card')).not.toHaveCount(0);
  for (const name of ['New pack', 'Import pack', 'New folder'])
    await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Unfiled packs', exact: true }).click();
  await expect(
    page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Packs' }),
  ).toBeVisible();
});

test('a started introduction shows its own group percentage on the pack and Home (PA-05, PA-06, PA-26, PA-33, PA-34)', async ({
  page,
}, info) => {
  await addStarter(page);
  await page.goto('/packs');
  await page.getByRole('link', { name: 'Unfiled packs', exact: true }).click();
  await page.locator('.pack-card').first().getByRole('link', { name: 'Overview' }).click();
  await expect(page.getByText('10 words · Up next', { exact: true })).toBeVisible();
  await expect(page.getByRole('progressbar', { name: 'Exam readiness' })).toBeVisible();
  // v0.15.3: study time sits in the compact header instead of a metric card.
  await expect(page.locator('.overview-subtitle')).toContainText(' words · 0m');
  // v0.16.0 (PD-06): Overview informs; learning starts from the pack card.
  await expect(page.getByRole('button', { name: 'Start learning', exact: true })).toHaveCount(0);
  await page.goBack();
  await page.locator('.pack-card').first().getByRole('button', { name: 'Start learning' }).click();
  await page.getByRole('button', { name: /^Continue/ }).click();
  await page.getByRole('button', { name: /^Partially familiar/ }).click();
  await page.getByRole('button', { name: 'Save & exit', exact: true }).click();
  const packCard = page.locator('.pack-card');
  await expect(
    packCard.getByRole('button', { name: 'Practice difficult words (0)' }),
  ).toBeDisabled();
  await expect(packCard.getByRole('progressbar', { name: 'Introducing group 1' })).toHaveJSProperty(
    'value',
    10,
  );
  await expect(packCard).toContainText('1 of 10 words introduced');
  await page.goto('/');
  const home = page.locator('.learning-hero');
  await expect(home.getByRole('progressbar', { name: 'Introducing group 1' })).toHaveJSProperty(
    'value',
    10,
  );
  await expect(home).toContainText('1 of 10 words introduced');
  await home.screenshot({ path: info.outputPath('group-introduction-home.png') });
});

test('readings preferences keep their persistence and only desktop shows the shortcut (PA-11)', async ({
  page,
  browser,
}, info) => {
  await addStarter(page);
  await page.goto('/settings?section=learning');
  await expect(page.getByText(/shows a reading\./)).toBeVisible();
  await page.getByLabel('Word readings', { exact: true }).selectOption('hidden');
  await page
    .getByLabel('Sentence readings (furigana) · this device', { exact: true })
    .selectOption('always');
  await page.reload();
  await expect(page.getByLabel('Word readings', { exact: true })).toHaveValue('hidden');
  await expect(
    page.getByLabel('Sentence readings (furigana) · this device', { exact: true }),
  ).toHaveValue('always');
  expect(await settingsRow(page)).toMatchObject({
    readingDisplay: 'hidden',
    config: { readingDisplay: 'hidden' },
  });
  expect(await settingsRow(page)).not.toHaveProperty('furiganaMode');
  await page.screenshot({ path: info.outputPath('readings-settings-desktop.png') });
  const phone = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  try {
    const mobile = await phone.newPage();
    await mobile.goto(new URL('/settings?section=learning', page.url()).href);
    await expect(mobile.getByRole('heading', { name: 'Readings', exact: true })).toBeVisible();
    await expect(mobile.getByText(/shows a reading\./)).toHaveCount(0);
    await expect(
      mobile.getByRole('heading', { name: 'Japanese input', exact: true }),
    ).toBeVisible();
    // v0.16.1: pack settings live with each pack, not in global Study preferences.
    await expect(
      mobile.getByRole('heading', { name: 'Pack learning preferences', exact: true }),
    ).toHaveCount(0);
  } finally {
    await phone.close();
  }
});

test('Settings: audio order and dependencies, keyboard groups, data wording (PA-12, PA-19, PA-20, PA-22)', async ({
  page,
}) => {
  await addStarter(page);
  await page.goto('/settings?section=audio');
  const panel = page.locator('.pronunciation-settings');
  const enable = panel.getByLabel('Enable pronunciation audio', { exact: true });
  // The master switch comes first; everything below it follows it.
  const first = await panel.locator('input, select, button').first().getAttribute('type');
  expect(first).toBe('checkbox');
  // v0.16.1: the source and fallback voice moved to Advanced audio settings.
  await openSection(page, 'Advanced audio settings');
  const dependents = [
    page.getByLabel('Voice source', { exact: true }),
    panel.getByLabel('Japanese voice', { exact: true }),
    panel.getByRole('slider', { name: /^Voice audio volume/ }),
    panel.getByRole('slider', { name: /^Playback speed/ }),
    panel.getByRole('button', { name: 'Test voice', exact: true }),
    panel.getByLabel('Autoplay words after reveal', { exact: true }),
  ];
  for (const control of dependents) await expect(control).toBeEnabled();
  await enable.click();
  await expect(enable).not.toBeChecked();
  for (const control of dependents) await expect(control).toBeDisabled();
  await enable.click();
  await expect(enable).toBeChecked();
  const install = page.getByRole('link', { name: 'How to install a Japanese voice on Windows' });
  await expect(install).toHaveCount(0);
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'userAgent', { value: 'Windows Browser' }),
  );
  await page.reload();
  await openSection(page, 'Advanced audio settings');
  await expect(install).toBeVisible();
  // The primary Audio page shows no technical recording count (v0.16.1).
  await expect(panel.getByText(/recordings/)).toHaveCount(0);
  await page.goto('/settings?section=keyboard');
  await expect(page.locator('.shortcut-group > h3')).toHaveText([
    'Answering',
    'Ratings',
    'Audio & readings',
    'Choices',
    'Matching',
    'Tiles',
  ]);
  await page.goto('/settings?section=data');
  await expect(page.getByRole('button', { name: 'Import format' })).toHaveCount(0);
  await openSection(page, 'Starter vocabulary');
  await expect(
    page.getByRole('button', { name: /Add contextual example sentences · 3 sentences/ }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: /Add starter collection · 60 words/ }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Reset all application data', exact: true }).click();
  const reset = page.getByRole('dialog', { name: 'Reset all application data?' });
  await expect(reset).toContainText('synchronized library is replaced too');
  await reset.getByRole('button', { name: 'Cancel', exact: true }).click();
  // Import help sits beside the import in Vocabulary.
  await page.goto('/vocabulary');
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await page.getByRole('button', { name: 'Import format', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Vocabulary import format' })).toContainText(
    'Required: japanese, reading, meanings',
  );
});

test('Vocabulary shows bulk selection after the first selection (PA-28, PA-29)', async ({
  page,
}) => {
  await addStarter(page);
  await page.goto('/vocabulary');
  await expect(page.getByRole('button', { name: /^Select all \d+ matching/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Show archived', exact: true })).toBeVisible();
  await page.locator('tbody input[type="checkbox"]').first().check();
  await expect(page.getByRole('button', { name: /^Select all \d+ matching/ })).toBeVisible();
  // A reading equal to the written form is not repeated.
  for (const row of await page.locator('.vocab-japanese .word-link').all()) {
    const written = await row.evaluate((node) => node.firstChild?.textContent ?? '');
    const reading = await row.locator('small').allTextContents();
    expect(reading).not.toContain(written);
  }
});

test('details omit a redundant reading and Tags matches the other field labels (PA-29, PA-32)', async ({
  page,
}, info) => {
  const fixture = refinementFixture();
  const word = fixture.words[0];
  word.readings = [word.japanese, 'みずう']; // Historical/imported alternate duplicates the written form.
  word.manuallyDifficult = true;
  fixture.words[1].reading = fixture.words[1].japanese;
  fixture.words[1].manuallyDifficult = true;
  await seedPack(page, fixture);
  await page.goto('/vocabulary');
  await page.locator('.word-link').filter({ hasText: word.japanese }).click();
  const details = page.getByRole('dialog', { name: 'Vocabulary details' });
  await expect(details.getByRole('heading', { name: word.japanese, exact: true })).toBeVisible();
  const readings = details.locator('.word-detail > p').filter({ hasText: 'みずう' });
  await expect(readings).toContainText(word.reading);
  await expect(readings).not.toContainText(word.japanese);
  await details.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'Add word', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'Add word' });
  const labelStyle = async (label: string) =>
    form.getByText(label, { exact: true }).evaluate((element) => {
      const { color, fontSize, fontWeight } = getComputedStyle(element);
      return { color, fontSize, fontWeight };
    });
  expect(await labelStyle('Tags')).toEqual(await labelStyle('Kana reading *'));
  await form.screenshot({ path: info.outputPath('vocabulary-tags-field.png') });
  await form.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.goto('/statistics');
  // v0.16.0: the count on the page, the words in View list.
  await page
    .locator('.difficult-statistics')
    .getByRole('button', { name: /^View list/ })
    .click();
  const difficult = page.getByRole('dialog', { name: 'Difficult words' });
  await expect(difficult.getByText(fixture.words[1].japanese, { exact: true })).toHaveCount(1);
  expect((await readTable<Word>(page, 'words')).find(({ id }) => id === word.id)?.readings).toEqual(
    word.readings,
  );
});

test('Statistics lists only assessed exercises and shows no repeated time cards (PA-16, PA-23)', async ({
  page,
}) => {
  await addStarter(page);
  await page.goto('/statistics');
  await expect(page.locator('.today-statistics-time')).toContainText('0m');
  await expect(page.locator('.today-statistics-time')).not.toContainText('00s');
  await expect(page.locator('.exercise-stat')).toHaveCount(0);
  // v0.16.0: without checked answers the breakdown is hidden and summarized in one line.
  await expect(page.locator('.exercise-statistics')).toHaveCount(0);
  await expect(page.locator('.exercise-unassessed')).toContainText('No checked answers yet.');
  await expect(page.locator('.statistics-summary')).toContainText('Study time0m');
  await expect(page.locator('.today-statistics-metrics .summary-metric')).toHaveText([
    /Words practiced/,
    /Sessions completed/,
  ]);
  await page.goto('/');
  await expect(page.locator('.today-panel .today-statistics-time')).toContainText('0m');

  await seedPack(page, refinementFixture());
  await page.goto('/statistics');
  const assessed = page.locator('.exercise-stat');
  await expect(assessed).toHaveCount(1);
  await expect(
    assessed.first().getByRole('progressbar', { name: 'Type the meaning' }),
  ).toBeVisible();
  await expect(page.locator('.exercise-unassessed')).toContainText(
    /Not assessed yet: \d+ exercises/,
  );
  await expect(page.locator('.exercise-unassessed')).toHaveAttribute('title', /Type the reading/);
  await expect(page.locator('.exercise-unassessed')).not.toHaveAttribute(
    'title',
    /Type the meaning/,
  );
  await expect(page.getByRole('heading', { name: 'Flashcard ratings' })).toBeVisible();
});

test('the final exam entrance keeps Begin exam in a phone footer and states the limit in words (PA-18)', async ({
  page,
}) => {
  await seedPack(page, examReadyFixture(8));
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 360, height: 640 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto('/packs/synthetic-pack/exam');
    const begin = page.getByRole('button', { name: /^Begin exam/ });
    await expect(begin).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole('link', { name: 'Return to pack' })).toBeInViewport({ ratio: 1 });
    // The global navigation is hidden on the entrance, like other learning screens.
    await expect(page.locator('.sidebar')).toBeHidden();
    const timeLimit = page.locator('.exam-plan-metrics > div').filter({ hasText: 'Time limit' });
    await expect(timeLimit.locator('dd')).toHaveText(/^\d+ (h|min)/);
    await expect(timeLimit).not.toContainText(/\d+m \d+s/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width);
  }
});

/** Pixel check of a slider's track row: flush endpoints, no sliver, no overhang (PA-14). */
async function expectSliderEnd(page: Page, slider: Locator, value: 0 | 50 | 100) {
  // Each key waits for the saved value: Playback speed is a synchronized setting.
  const [min, max, step] = await slider.evaluate((input: HTMLInputElement) => [
    Number(input.min),
    Number(input.max),
    Number(input.step || 1),
  ]);
  const target =
    value === 0 ? min : value === 100 ? max : min + Math.round((max - min) / 2 / step) * step;
  await slider.focus();
  await page.keyboard.press(value === 100 ? 'End' : 'Home');
  await expect
    .poll(async () => Number(await slider.inputValue()))
    .toBeCloseTo(value === 100 ? max : min, 5);
  while (Number(await slider.inputValue()) < target - step / 2) {
    const before = Number(await slider.inputValue());
    await page.keyboard.press('ArrowRight');
    await expect.poll(async () => Number(await slider.inputValue())).toBeGreaterThan(before);
  }
  await slider.evaluate((input) => input.blur());
  await page.mouse.move(0, 0);
  const accent = hexColor(
    await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--accent'),
    ),
  );
  const box = (await slider.boundingBox())!;
  const margin = 8;
  const clip = {
    x: Math.max(0, Math.floor(box.x) - margin),
    y: Math.floor(box.y),
    width: Math.ceil(box.width) + 2 * margin,
    height: Math.ceil(box.height),
  };
  const image = decodePng(await page.screenshot({ clip }));
  const left = Math.round(box.x) - clip.x;
  const right = left + Math.round(box.width);
  const middle = Math.round(box.height / 2);
  const isAccent = (x: number, y = middle) => near(image.pixel(x, y), accent, 48);
  // Nothing of the slider is drawn outside its own box, on the track or the thumb rows.
  for (const y of [middle - 4, middle, middle + 4])
    for (let x = 0; x < image.width; x++)
      if (x < left - 1 || x > right + 1)
        expect(isAccent(x, y), `overhang at ${x},${y}`).toBe(false);
  const accentColumns = Array.from({ length: right - left }, (_, i) => left + i).filter((x) =>
    isAccent(x),
  );
  if (value === 100) {
    // Filled to the very end: no unfilled sliver beside the thumb.
    expect(accentColumns.length).toBeGreaterThanOrEqual(right - left - 2);
  } else if (value === 0) {
    // Only the thumb at the start: no filled sliver before it, and it starts at the track's end.
    expect(Math.max(...accentColumns) - left).toBeLessThanOrEqual(13);
    expect(Math.min(...accentColumns) - left).toBeLessThanOrEqual(1);
  } else {
    // The fill ends at the thumb's center, at the value's share of the thumb's travel.
    const share = (target - min) / (max - min);
    const thumb = 12;
    const center = thumb / 2 + (right - left - thumb) * share;
    const end = Math.max(...accentColumns) - left;
    expect(Math.abs(end - (center + thumb / 2))).toBeLessThanOrEqual(3);
  }
}

for (const theme of ['dark', 'light'] as const)
  for (const viewport of [
    { width: 1440, height: 1000 },
    { width: 390, height: 844 },
  ])
    test(`one shared slider with flush endpoints: ${theme} ${viewport.width}px (PA-14)`, async ({
      page,
    }) => {
      await addStarter(page);
      await page.setViewportSize(viewport);
      await page.goto('/settings?section=appearance');
      await page.getByLabel('Theme', { exact: true }).selectOption(theme);
      await page.goto('/settings?section=audio');
      const sliders = [
        page.getByRole('slider', { name: /^Voice audio volume/ }),
        page.getByRole('slider', { name: /^Playback speed/ }),
        ...(viewport.width > 600
          ? [page.getByRole('slider', { name: 'Voice audio', exact: true })]
          : []),
      ];
      for (const slider of sliders) {
        await expect(slider).toHaveClass(/range-slider/);
        for (const value of [0, 50, 100] as const) await expectSliderEnd(page, slider, value);
      }
      // Actual values and ranges are unchanged.
      await expect(sliders[1]).toHaveAttribute('min', '0.6');
      await expect(sliders[1]).toHaveAttribute('max', '1.3');
      await expect(sliders[0]).toHaveAttribute('max', '100');
    });
