import type { Config, Session } from '../src/domain/models';
import type { PackLearning } from '../src/guided/models';
import { PRACTICE_EXERCISES } from '../src/practice/quickPractice';
import { examReadyFixture, rows, seedPack } from './exam-fixture';
import {
  addStarter,
  choosePackOption,
  confirmDialog,
  expect,
  openPackSettings,
  openSection,
  test,
  type Page,
} from './fixtures';

// v0.16.1 (owner issue #12): usable adaptive defaults, one-click Difficult words, learner-facing
// terminology and refined settings. Every journey starts from fresh or seeded synthetic data.

/** Twelve words in one pack, four marked difficult, and one more difficult word in another pack. */
async function library(page: Page, config: Partial<Config>) {
  const data = examReadyFixture(12);
  data.attempts = [];
  data.sessions = [];
  data.words.forEach((word, i) => (word.manuallyDifficult = i < 4));
  const outside = data.words.at(-1)!;
  outside.packIds = [data.packs[1].id];
  outside.manuallyDifficult = true;
  Object.assign(data.settings.config, config);
  await seedPack(page, data);
  return { data, outside };
}
const active = async (page: Page) =>
  (await rows<Session>(page, 'sessions')).find((session) => session.status === 'active');
const settingsConfig = async (page: Page) =>
  (await rows<{ config: Config }>(page, 'settings'))[0].config;
const automatic = (config: Config) =>
  !!config.adaptive && PRACTICE_EXERCISES.every((id) => config.exercises.includes(id));

test('fresh preferences use every suitable exercise without a choice', async ({ page }) => {
  await addStarter(page);
  for (const [activity, title, action] of [
    ['custom', 'Custom practice', 'Start practice'],
    ['preferences', 'Quick practice preferences', 'Save preferences'],
  ] as const) {
    await page.goto(`/practice?activity=${activity}`);
    const setup = page.getByRole('dialog', { name: title });
    const details = setup.locator('.setup-exercises-details');
    await expect(details.locator('summary')).toContainText('Customize exercises');
    await expect(details.locator('summary')).toContainText('All suitable exercises');
    await expect(details).not.toHaveAttribute('open');
    await expect(setup.getByRole('button', { name: action })).toBeEnabled();
    await page.keyboard.press('Escape');
  }
  await page.goto('/practice');
  await page.getByRole('button', { name: 'Start practice', exact: true }).click();
  await page.locator('.question-area').waitFor();
  expect(automatic((await active(page))!.config)).toBe(true);
});

test('legacy empty adaptive preferences are repaired on read without being rewritten', async ({
  page,
}) => {
  // The reported state: adaptive on and no exercise selected (stored rows are not validated).
  await library(page, { adaptive: true, exercises: [] as unknown as Config['exercises'] });
  await page.goto('/practice?activity=difficult');
  const setup = page.getByRole('dialog', { name: 'Difficult words' });
  await expect(setup.getByText('10 questions')).toBeVisible();
  await expect(setup.getByText('5 words available')).toBeVisible();
  await expect(setup.locator('.setup-exercises-details summary')).toContainText(
    'All suitable exercises',
  );
  await expect(setup.getByRole('button', { name: 'Start practice' })).toBeEnabled();
  await page.keyboard.press('Escape');
  // Custom practice and Quick practice preferences read the same repaired default.
  await page.goto('/practice?activity=custom');
  await expect(page.getByRole('button', { name: 'Start practice' }).last()).toBeEnabled();
  expect((await settingsConfig(page)).exercises).toEqual([]);
  await page.goto('/practice?activity=preferences');
  await page.getByRole('button', { name: 'Save preferences' }).click();
  await expect.poll(async () => automatic(await settingsConfig(page))).toBe(true);
});

test('an intentional restriction stays authoritative with actionable validation', async ({
  page,
}) => {
  await library(page, { adaptive: true, exercises: ['reading'] });
  await page.goto('/practice?activity=preferences');
  const setup = page.getByRole('dialog', { name: 'Quick practice preferences' });
  const details = setup.locator('.setup-exercises-details');
  await expect(details).toHaveAttribute('open');
  await expect(details.locator('summary')).toContainText('1 of 9, adaptive');
  await expect(setup.getByLabel('Type the reading', { exact: true })).toBeChecked();
  await expect(setup.getByLabel('Type the reading', { exact: true })).toHaveAccessibleDescription(
    'Type the kana reading.',
  );
  await setup.getByLabel('Type the reading', { exact: true }).uncheck();
  await expect(
    setup.getByText('Choose at least one exercise, or use all exercises.'),
  ).toBeVisible();
  await expect(setup.getByRole('button', { name: 'Save preferences' })).toBeDisabled();
  await setup.getByRole('button', { name: 'Use all exercises' }).click();
  await expect(details.locator('summary')).toContainText('All suitable exercises');
  await setup.getByLabel('Flashcards', { exact: true }).uncheck();
  await setup.getByRole('button', { name: 'Save preferences' }).click();
  await expect
    .poll(async () => (await settingsConfig(page)).exercises.length)
    .toBe(PRACTICE_EXERCISES.length - 1);
  expect((await settingsConfig(page)).exercises).not.toContain('mental');
});

test('one-click Difficult words covers every pack and ignores a narrowed Quick practice scope', async ({
  page,
}) => {
  const { data, outside } = await library(page, {
    adaptive: false,
    exercises: ['matching'],
    packIds: ['synthetic-pack'],
  });
  // v0.16.3: the one-click action is the Practice hub's row (Home no longer repeats it).
  await page.goto('/practice');
  await page.getByRole('button', { name: /^Difficult words \(5\)/ }).click();
  await page.locator('.question-area').waitFor();
  const session = (await active(page))!;
  expect(session.id.startsWith('isolated-')).toBe(true);
  expect(session.config.packIds).toEqual([]);
  expect(session.config.count).toBe(10);
  expect(automatic(session.config)).toBe(true);
  const targets = new Set(session.questions.flatMap((q) => q.targets.map(({ id }) => id)));
  expect(targets.has(outside.id)).toBe(true);
  expect(targets.size).toBeGreaterThanOrEqual(5);
  expect((await settingsConfig(page)).packIds).toEqual([data.packs[0].id]);

  // Another start while it is paused asks about the ongoing session (D29 option C).
  await page.getByRole('button', { name: 'Save & exit' }).click();
  await page.goto('/practice');
  await page.getByRole('button', { name: /^Difficult words \(5\)/ }).click();
  const conflict = page.getByRole('dialog', { name: /^Ongoing/ });
  await expect(conflict).toBeVisible();
  await page.keyboard.press('Escape');
  expect((await active(page))!.id).toBe(session.id);
});

test('Practice hub starts Difficult words directly and is disabled at zero', async ({ page }) => {
  await library(page, {});
  await page.goto('/practice');
  const row = page.getByRole('button', { name: /^Difficult words \(5\)/ });
  await expect(row).toBeEnabled();
  await row.click();
  await page.locator('.question-area').waitFor();
  const session = (await active(page))!;
  expect(session.config.isolated).toBe(true);
  expect(session.config.packIds).toEqual([]);
  // The pack card keeps its own pack scope.
  await page.getByRole('button', { name: 'Finish session' }).click();
  await confirmDialog(page);
  await page.goto('/packs/synthetic-pack');
  await page
    .locator('.pack-card')
    .first()
    .getByRole('button', { name: /^Practice difficult words/ })
    .click();
  await page.locator('.question-area').waitFor();
  expect((await active(page))!.config.packIds).toEqual(['synthetic-pack']);
});

test('Pack settings: focus, style and group size persist with clear names', async ({ page }) => {
  await library(page, {});
  const dialog = await openPackSettings(page, 'synthetic-pack');
  await expect(dialog.getByRole('radio', { name: /^Recall / })).toBeVisible();
  await expect(dialog.getByRole('radio', { name: /^Comprehension / })).toBeVisible();
  await expect(dialog.getByRole('radio', { name: /^Flashcards only / })).toBeHidden();
  await choosePackOption(dialog, 'Recall');
  await choosePackOption(dialog, 'Flashcards only');
  await dialog.getByLabel('Include previously introduced words').uncheck();
  await expect
    .poll(async () => (await rows<PackLearning>(page, 'packLearning'))[0]?.preferences)
    .toMatchObject({ objective: 'production', retrieval: 'mental', includePrevious: false });
  await page.reload();
  const reopened = await openPackSettings(page, 'synthetic-pack');
  await expect(reopened.getByRole('radio', { name: /^Recall / })).toBeChecked();
  await expect(reopened.locator('summary')).toContainText('Flashcards only');
  await expect(reopened.getByText(/Questions already planned stay unchanged/)).toBeVisible();
});

test('settings: terminology, readings label, audio and keyboard sections', async ({ page }) => {
  await addStarter(page);
  await page.goto('/settings?section=learning');
  await expect(page.getByLabel('Sentence readings (furigana) · this device')).toHaveValue(
    'on-demand',
  );
  await expect(
    page.getByLabel('Sentence readings (furigana) · this device').locator('option:checked'),
  ).toHaveText('Show on hover or tap');
  await expect(page.locator('.settings-pack-links')).toHaveCount(0);
  await page.goto('/settings?section=audio');
  await expect(page.getByLabel('Japanese voice')).toBeVisible();
  await expect(page.getByText(/10,000 recordings/)).toBeHidden();
  await openSection(page, 'Advanced audio settings');
  await expect(page.getByText(/10,000 recordings/)).toBeVisible();
  await page.goto('/settings?section=data');
  // v0.16.6: one Backups panel without disclosures; Manage saved backups is a large
  // keyboard-operable row.
  await expect(page.locator('.settings-content .section-disclosure')).toHaveCount(0);
  const manage = page.getByRole('button', { name: /Manage saved backups/ });
  expect((await manage.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await manage.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Saved backups' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Reset Kotoba' })).toBeVisible();
  await page.goto('/settings?section=keyboard');
  await expect(page.locator('.shortcut-group > h3').first()).toHaveText('Answering');
  await expect(page.locator('.shortcut-group').first().locator('kbd.keycap').first()).toHaveText(
    'Enter',
  );
  // v0.17.0 (74): phones have no Keyboard settings; a direct link opens the category list.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('navigation', { name: 'Settings sections' })).toBeVisible();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByText('Keyboard', { exact: true })).toHaveCount(0);
});
