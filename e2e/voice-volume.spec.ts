import { test, addStarter, customPractice, confirmDialog, expect, type Page } from './fixtures';
import { examReadyFixture, rows, seedPack } from './exam-fixture';
import type { StudyTime } from '../src/study/ledger';

// v0.14.8: a device-local Voice audio volume directly beneath the daily study indicator on every
// page that shows the indicator. It only sets the playback level. v0.14.10: 12px below the
// indicator; phones (up to 600px) show neither, and Settings → Audio holds the same level.

const indicator = (page: Page) => page.locator('.study-indicator');
const slider = (page: Page) => page.getByRole('slider', { name: 'Voice audio', exact: true });
const setting = (page: Page) => page.getByRole('slider', { name: /^Voice audio volume/ });

/** The slider sits 12px under the indicator, aligned with it and about as wide. */
async function expectBeneathIndicator(page: Page) {
  await expect(slider(page)).toBeVisible();
  const own = (await indicator(page).boundingBox())!;
  const block = (await page.locator('.voice-volume').boundingBox())!;
  const label = (await page.locator('.voice-volume label').boundingBox())!;
  expect(Math.abs(block.y - (own.y + own.height) - 12)).toBeLessThan(2);
  expect(Math.abs(block.x - own.x)).toBeLessThan(1);
  expect(Math.abs(block.width - own.width)).toBeLessThan(1);
  expect(label.y).toBeLessThan((await slider(page).boundingBox())!.y + 30);
}

const ordinaryRoutes = [
  ['/', 'Home'],
  ['/practice', 'Practice'],
  ['/vocabulary', 'Vocabulary'],
  ['/packs', 'Packs'],
  ['/statistics', 'Statistics'],
  ['/settings', 'Settings'],
] as const;

test('sits beneath the study indicator on every ordinary desktop and tablet page', async ({
  page,
}) => {
  await addStarter(page);
  for (const viewport of [
    { width: 1440, height: 1000 },
    { width: 820, height: 1180 },
  ]) {
    await page.setViewportSize(viewport);
    for (const [route, heading] of ordinaryRoutes) {
      await page.goto(route);
      await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
      await expect(slider(page)).toHaveCount(1);
      await expectBeneathIndicator(page);
      await expect(page.locator('.voice-volume label')).toHaveText('Voice audio');
      await expect(slider(page)).toHaveValue('100');
      await expect(slider(page)).toHaveAttribute('aria-valuetext', '100%');
    }
  }
  // Phones show no slider in the top bar (v0.14.10).
  await page.setViewportSize({ width: 390, height: 844 });
  for (const [route, heading] of ordinaryRoutes) {
    await page.goto(route);
    await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
    await expect(slider(page)).toBeHidden();
  }
});

test('Settings → Audio holds the same level as the top bar, both ways (v0.14.10)', async ({
  page,
}) => {
  await addStarter(page);
  const settingsBefore = await rows<Record<string, unknown>>(page, 'settings');
  for (const viewport of [
    { width: 1440, height: 1000 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto('/settings?section=audio');
    await expect(setting(page)).toBeVisible();
    await setting(page).fill('30');
    await expect(setting(page)).toHaveAttribute('aria-valuetext', '30%');
    await expect(page.locator('.field', { has: setting(page) })).toContainText(
      'Voice audio volume · 30%',
    );
    expect(await page.evaluate(() => localStorage.getItem('kotoba.voiceVolume'))).toBe('30');
    if (viewport.width > 600) {
      // The top bar follows Settings, and Settings follows the top bar.
      await expect(slider(page)).toHaveValue('30');
      await slider(page).fill('80');
      await expect(setting(page)).toHaveValue('80');
    } else await expect(slider(page)).toBeHidden();
    await page.reload();
    await expect(setting(page)).toHaveValue(viewport.width > 600 ? '80' : '30');
    await setting(page).focus();
    await page.keyboard.press('ArrowLeft');
    await expect(setting(page)).toHaveValue(viewport.width > 600 ? '75' : '25');
  }
  // Still device-local: the synchronized settings row is unchanged.
  expect(await rows<Record<string, unknown>>(page, 'settings')).toEqual(settingsBefore);
});

test('stays beneath the indicator in introductions, practice, feedback and results', async ({
  page,
}) => {
  await addStarter(page);
  await page.goto('/packs/folders');
  await page
    .locator('.pack-card')
    .first()
    .getByRole('button', { name: 'Start learning', exact: true })
    .click();
  await expect(page.locator('.practice-active')).toBeVisible();
  await expectBeneathIndicator(page);
  await page.getByRole('button', { name: 'Save & exit' }).click();

  const setup = await customPractice(page, ['Japanese → English'], { count: 1 });
  await setup.getByRole('button', { name: 'Start practice', exact: true }).click();
  await expect(page.locator('.practice-active')).toBeVisible();
  await expectBeneathIndicator(page);
  await page.getByRole('button', { name: /^Reveal answer/ }).click();
  await expect(page.locator('.feedback')).toBeVisible();
  await expectBeneathIndicator(page);
  await page.getByRole('button', { name: /^Continue/ }).click();
  await expect(page.getByRole('heading', { name: 'Session results' })).toBeVisible();
  await expectBeneathIndicator(page);
});

test('official exams keep their audio restrictions and countdown while the volume changes', async ({
  page,
}) => {
  const played: string[] = [];
  await page.exposeFunction('reportPlayback', (what: string) => played.push(what));
  await page.addInitScript(() => {
    const report = (window as unknown as { reportPlayback: (what: string) => void }).reportPlayback;
    HTMLMediaElement.prototype.play = async function () {
      report('media');
    };
    const synth = window.speechSynthesis;
    if (synth) synth.speak = () => report('speech');
  });
  await seedPack(page, examReadyFixture(8));
  await page.goto('/packs/synthetic-pack/exam');
  await expectBeneathIndicator(page);
  await page.getByRole('button', { name: 'Begin exam' }).click();
  await expect(page.locator('.exam-session')).toBeVisible();
  // The section transition, then the first question.
  await expectBeneathIndicator(page);
  await page.getByRole('button', { name: /^Continue/ }).click();
  await expectBeneathIndicator(page);
  const clock = page.getByLabel('Time remaining');
  const before = await clock.textContent();
  await slider(page).focus();
  await page.keyboard.press('Home');
  await expect(slider(page)).toHaveValue('0');
  await page.keyboard.press('End');
  await expect(slider(page)).toHaveValue('100');
  await page.getByLabel('Your answer').first().focus();
  await page.keyboard.press('Alt+P');
  await page.keyboard.press('Alt+Shift+P');
  await expect(page.locator('.exam-session .pronunciation-button')).toHaveCount(0);
  // The countdown keeps running.
  await expect(clock).not.toHaveText(before!, { timeout: 5000 });
  expect(played).toEqual([]);
  await page.getByRole('button', { name: 'Submit exam', exact: true }).first().click();
  await confirmDialog(page);
  await expect(page.locator('.exam-results, .session-results').first()).toBeVisible();
  await expectBeneathIndicator(page);
  expect(played).toEqual([]);
});

test('persists on this device only, across navigation and reloads', async ({ page }) => {
  await addStarter(page);
  const settingsBefore = await rows<Record<string, unknown>>(page, 'settings');
  await slider(page).fill('35');
  await expect(slider(page)).toHaveAttribute('aria-valuetext', '35%');
  await page.goto('/statistics');
  await expect(slider(page)).toHaveValue('35');
  await page.reload();
  await expect(slider(page)).toHaveValue('35');
  expect(await page.evaluate(() => localStorage.getItem('kotoba.voiceVolume'))).toBe('35');
  // Not a synchronized or backed-up setting: the library's settings row is unchanged.
  expect(await rows<Record<string, unknown>>(page, 'settings')).toEqual(settingsBefore);
  // A new page in the same profile (an app restart) reads it; zero is kept, not reset.
  await slider(page).fill('0');
  const other = await page.context().newPage();
  await other.goto('/');
  await expect(slider(other)).toHaveValue('0');
  // Another open tab follows the change.
  await slider(page).fill('70');
  await expect(slider(other)).toHaveValue('70');
  await other.close();
});

test('changing the volume records no study time', async ({ page }) => {
  await page.clock.install();
  await addStarter(page);
  const before = await rows<StudyTime>(page, 'studyTime');
  await slider(page).fill('20');
  await page.clock.fastForward('05:00');
  await slider(page).focus();
  await page.keyboard.press('ArrowRight');
  await page.clock.fastForward('05:00');
  expect(await rows<StudyTime>(page, 'studyTime')).toEqual(before);
});

test('works from the keyboard and mouse without taking over exercise shortcuts', async ({
  page,
}) => {
  await addStarter(page);
  // Keyboard: Tab reaches it after the indicator; arrows, Home and End change it by 5%.
  await page.goto('/');
  await indicator(page).focus();
  await page.keyboard.press('Tab');
  await expect(slider(page)).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(slider(page)).toHaveValue('95');
  await page.keyboard.press('Home');
  await expect(slider(page)).toHaveValue('0');
  await page.keyboard.press('ArrowUp');
  await expect(slider(page)).toHaveValue('5');
  await page.keyboard.press('End');
  await expect(slider(page)).toHaveValue('100');

  const setup = await customPractice(page, ['Meaning recall'], { count: 2 });
  await setup.getByRole('button', { name: 'Start practice', exact: true }).click();
  const answer = page.getByLabel('Your answer');
  await expect(answer).toBeFocused();
  await answer.pressSequentially('synthetic');
  // Keys on the focused slider adjust it and trigger no exercise action.
  await slider(page).focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press(' ');
  await page.keyboard.press('ArrowLeft');
  await expect(slider(page)).toHaveValue('95');
  await expect(page.locator('.feedback')).toHaveCount(0);
  // A mouse adjustment returns focus to the answer, so typing and Enter continue the exercise.
  await answer.focus();
  const box = (await slider(page).boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height / 2);
  const value = Number(await slider(page).inputValue());
  expect(value).toBeGreaterThanOrEqual(40);
  expect(value).toBeLessThanOrEqual(60);
  await expect(answer).toBeFocused();
  await expect(answer).toHaveValue('synthetic');
  await page.keyboard.press('Enter');
  await expect(page.locator('.feedback')).toBeVisible();
  // With nothing focused, a mouse adjustment leaves the slider so Enter continues.
  await page.locator('body').click({ position: { x: 5, y: 500 } });
  await page.mouse.click(box.x + box.width * 0.8, box.y + box.height / 2);
  await expect(slider(page)).not.toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('.exercise-progress')).toContainText('2 / 2');
});

test.describe('touch', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 820, height: 1180 } });

  test('a tap sets the level on a full-size touch target', async ({ page }) => {
    await addStarter(page);
    const box = (await slider(page).boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
    await slider(page).tap({ position: { x: box.width * 0.25, y: box.height / 2 } });
    const value = Number(await slider(page).inputValue());
    expect(value).toBeGreaterThanOrEqual(15);
    expect(value).toBeLessThanOrEqual(35);
    await page.reload();
    await expect(slider(page)).toHaveValue(String(value));
  });
});
