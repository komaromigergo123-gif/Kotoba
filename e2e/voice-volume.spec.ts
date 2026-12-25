import { test, addStarter, customPractice, confirmDialog, expect, type Page } from './fixtures';
import { examReadyFixture, rows, seedPack } from './exam-fixture';
import type { StudyTime } from '../src/study/ledger';

// v0.14.8: a device-local Voice audio volume that only sets the playback level. v0.17.1: it sits at
// the top right of exercises on desktops and tablets, beside the study indicator, and in Settings →
// Audio; ordinary pages, results and exams show no slider of their own. On phones an exercise has a
// Voice volume button in its header that opens the same slider (issue #24).

const slider = (page: Page) => page.getByRole('slider', { name: 'Voice volume', exact: true });
const setting = (page: Page) => page.getByRole('slider', { name: /^Voice audio volume/ });

/** At the top right beside the study indicator, above and apart from the centered header (v0.17.1). */
async function expectTopRight(page: Page) {
  await expect(page.locator('.exercise-header')).toBeVisible();
  await expect(slider(page)).toHaveCount(1);
  await expect(slider(page)).toBeVisible();
  const header = (await page.locator('.exercise-header').boundingBox())!;
  const block = (await page.locator('.voice-volume').boundingBox())!;
  const indicator = (await page.locator('.study-indicator').boundingBox())!;
  const title = (await page.locator('.exercise-header h1').boundingBox())!;
  expect(block.x + block.width).toBeLessThanOrEqual(indicator.x);
  expect(indicator.x + indicator.width).toBeLessThan(page.viewportSize()!.width);
  expect(block.y + block.height).toBeLessThanOrEqual(header.y + 1);
  expect(Math.abs(title.x + title.width / 2 - (header.x + header.width / 2))).toBeLessThan(12);
}

async function startTyping(page: Page, count = 2) {
  const setup = await customPractice(page, ['Type the meaning'], { count });
  await setup.getByRole('button', { name: 'Start practice', exact: true }).click();
  await expect(page.locator('.practice-active')).toBeVisible();
}

const ordinaryRoutes = [
  ['/', 'Home'],
  ['/practice', 'Practice'],
  ['/vocabulary', 'Vocabulary'],
  ['/packs', 'Packs'],
  ['/statistics', 'Statistics'],
  ['/settings', 'Settings'],
] as const;

test('ordinary pages and phones show no slider beside the study indicator', async ({ page }) => {
  await addStarter(page);
  for (const viewport of [
    { width: 1440, height: 1000 },
    { width: 820, height: 1180 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport);
    for (const [route, heading] of ordinaryRoutes) {
      await page.goto(route);
      await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
      await expect(slider(page)).toHaveCount(0);
    }
  }
  await startTyping(page);
  await expect(slider(page)).toHaveCount(0);
  // The phone header's button: found by name, 44 px, and the question stays as it was.
  const answer = page.locator('[data-practice-answer]');
  await answer.fill('half an ans');
  const open = page.getByRole('button', { name: 'Voice volume', exact: true });
  const box = (await open.boundingBox())!;
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  await open.click();
  const dialog = page.getByRole('dialog', { name: 'Voice volume' });
  await slider(page).fill('40');
  await expect(dialog).toContainText('40%');
  expect(await page.evaluate(() => localStorage.getItem('kotoba.voiceVolume'))).toBe('40');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(answer).toHaveValue('half an ans');
});

test('Settings → Audio holds the same level as the practice header, both ways', async ({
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
      // The practice header follows Settings, and Settings follows the practice header.
      const practice = await page.context().newPage();
      await startTyping(practice);
      await expect(slider(practice)).toHaveValue('30');
      await slider(practice).fill('80');
      await expect(setting(page)).toHaveValue('80');
      await practice.getByRole('button', { name: 'Finish session' }).click();
      await confirmDialog(practice);
      await practice.close();
    }
    await page.reload();
    await expect(setting(page)).toHaveValue(viewport.width > 600 ? '80' : '30');
    await setting(page).focus();
    await page.keyboard.press('ArrowLeft');
    await expect(setting(page)).toHaveValue(viewport.width > 600 ? '75' : '25');
  }
  // Still device-local: the synchronized settings row is unchanged.
  expect(await rows<Record<string, unknown>>(page, 'settings')).toEqual(settingsBefore);
});

test('sits at the top right of introductions, practice and feedback, not in results', async ({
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
  await expectTopRight(page);
  await page.getByRole('button', { name: 'Save & exit' }).click();

  const setup = await customPractice(page, ['Japanese → English'], { count: 1 });
  await setup.getByRole('button', { name: 'Start practice', exact: true }).click();
  await expect(page.locator('.practice-active')).toBeVisible();
  await expectTopRight(page);
  await page.getByRole('button', { name: /^Reveal answer/ }).click();
  await expect(page.locator('.feedback')).toBeVisible();
  await expectTopRight(page);
  await page.getByRole('button', { name: /^Continue/ }).click();
  await expect(page.getByRole('heading', { name: 'Session results' })).toBeVisible();
  await expect(slider(page)).toHaveCount(0);
});

test('official exams play nothing and show no volume', async ({ page }) => {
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
  await expect(slider(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Begin exam' }).click();
  await expect(page.locator('.exam-session')).toBeVisible();
  // Begin opens the first question directly.
  await expect(page.locator('.question-area[data-exercise]')).toBeVisible();
  await expect(slider(page)).toHaveCount(0);
  const clock = page.getByLabel('Time remaining');
  const before = await clock.textContent();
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
  await expect(slider(page)).toHaveCount(0);
  expect(played).toEqual([]);
});

test('persists on this device only, across navigation and reloads', async ({ page }) => {
  await addStarter(page);
  const settingsBefore = await rows<Record<string, unknown>>(page, 'settings');
  await startTyping(page);
  await slider(page).fill('35');
  await expect(slider(page)).toHaveAttribute('aria-valuetext', '35%');
  await page.reload();
  await expect(slider(page)).toHaveValue('35');
  expect(await page.evaluate(() => localStorage.getItem('kotoba.voiceVolume'))).toBe('35');
  // Not a synchronized or backed-up setting: the library's settings row is unchanged.
  expect(await rows<Record<string, unknown>>(page, 'settings')).toEqual(settingsBefore);
  // A new page in the same profile (an app restart) reads it; zero is kept, not reset.
  await slider(page).fill('0');
  const other = await page.context().newPage();
  await other.goto('/settings?section=audio');
  await expect(setting(other)).toHaveValue('0');
  // Another open tab follows the change.
  await slider(page).fill('70');
  await expect(setting(other)).toHaveValue('70');
  await other.close();
});

test('changing the volume records no study time', async ({ page }) => {
  await page.clock.install();
  await addStarter(page);
  await page.goto('/settings?section=audio');
  const before = await rows<StudyTime>(page, 'studyTime');
  await setting(page).fill('20');
  await page.clock.fastForward('05:00');
  await setting(page).focus();
  await page.keyboard.press('ArrowRight');
  await page.clock.fastForward('05:00');
  expect(await rows<StudyTime>(page, 'studyTime')).toEqual(before);
});

test('works from the keyboard and mouse without taking over exercise shortcuts', async ({
  page,
}) => {
  await addStarter(page);
  await startTyping(page);
  // Keyboard: Tab order follows the top bar; arrows, Home and End change it by 5%.
  await page.locator('.study-indicator').focus();
  await page.keyboard.press('Shift+Tab');
  await expect(slider(page)).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(slider(page)).toHaveValue('95');
  await page.keyboard.press('Home');
  await expect(slider(page)).toHaveValue('0');
  await page.keyboard.press('ArrowUp');
  await expect(slider(page)).toHaveValue('5');
  await page.keyboard.press('End');
  await expect(slider(page)).toHaveValue('100');

  const answer = page.getByLabel('Your answer');
  await answer.focus();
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
    await startTyping(page);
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
