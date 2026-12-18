import type { Config, Session } from '../src/domain/models';
import { examReadyFixture, rows, seedPack } from './exam-fixture';
import { confirmDialog, expect, test, type Page } from './fixtures';

// v0.16.2 (owner issue #13): Home's latest session, one conflict dialog per launch, and the
// icon-only difficulty flag. Every journey starts from seeded synthetic data.

async function library(page: Page, config: Partial<Config> = {}) {
  const data = examReadyFixture(12);
  data.attempts = [];
  data.sessions = [];
  data.words.forEach((word, i) => (word.manuallyDifficult = i < 4));
  Object.assign(data.settings.config, { packIds: [], ...config });
  await seedPack(page, data);
  return data;
}
const sessions = (page: Page) => rows<Session>(page, 'sessions');
const activeSessions = async (page: Page) =>
  (await sessions(page)).filter((session) => session.status === 'active');
const dialogs = (page: Page) => page.getByRole('dialog');
const card = (page: Page) => page.locator('.last-session');

async function startQuickPractice(page: Page) {
  await page.goto('/');
  await page.locator('.quick-actions').getByRole('button', { name: 'Quick practice' }).click();
  await page.locator('.question-area').waitFor();
  return (await activeSessions(page))[0];
}

test('Home shows the unfinished session first, then the last finished one after reload', async ({
  page,
}) => {
  // One typed exercise, so Reveal answer is always available.
  await library(page, { exercises: ['ja-en-type'], adaptive: false });
  await page.goto('/');
  // A library without sessions shows no session card.
  await expect(page.locator('.learning-hero')).toBeVisible();
  await expect(card(page)).toHaveCount(0);

  const paused = await startQuickPractice(page);
  await page.getByRole('button', { name: 'Reveal answer' }).first().click();
  await page.getByRole('button', { name: 'Save & exit' }).click();
  await page.goto('/');
  await expect(card(page)).toHaveAttribute('data-active', 'true');
  await expect(card(page).getByRole('heading')).toHaveText('Unfinished session');
  await expect(card(page)).toContainText('Practice · All vocabulary');
  await expect(card(page)).toContainText(/1 of \d+ questions answered/);
  await page.reload();
  const resume = card(page).getByRole('link', { name: 'Resume practice', exact: true });
  await expect(resume).toBeVisible();
  // On a phone the unfinished session sits directly under the hero, Resume above the navigation.
  await page.setViewportSize({ width: 390, height: 844 });
  const [hero, unfinished, today, button, nav] = await Promise.all([
    page.locator('.learning-hero').boundingBox(),
    card(page).boundingBox(),
    page.locator('.today-panel').boundingBox(),
    resume.boundingBox(),
    page.locator('.sidebar').boundingBox(),
  ]);
  expect(unfinished!.y).toBeGreaterThan(hero!.y + hero!.height);
  expect(today!.y).toBeGreaterThan(unfinished!.y + unfinished!.height);
  expect(button!.y + button!.height).toBeLessThanOrEqual(nav!.y);
  expect(button!.height).toBeGreaterThanOrEqual(44);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
  ).toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 1280, height: 720 });
  // Exactly one Resume control on Home.
  await expect(page.getByRole('link', { name: 'Resume practice', exact: true })).toHaveCount(1);
  await resume.click();
  await expect(page).toHaveURL(new RegExp(`session=${paused.id}$`));
  await page.locator('.question-area').waitFor();

  await page.getByRole('button', { name: 'Finish session' }).click();
  await confirmDialog(page);
  await expect(page.locator('.session-results')).toBeVisible();
  await page.goto('/');
  await page.reload();
  await expect(card(page)).not.toHaveAttribute('data-active');
  await expect(card(page).getByRole('heading')).toHaveText('Last session');
  await expect(card(page)).toContainText('Practice · All vocabulary');
  await expect(card(page)).toContainText(/Today .* · 1 word/);
  await card(page).getByRole('link', { name: 'View results' }).click();
  await expect(page).toHaveURL(new RegExp(`session=${paused.id}$`));
  await expect(page.locator('.session-results')).toBeVisible();
});

test('Difficult words during an unfinished practice asks once and honours each choice', async ({
  page,
}) => {
  await library(page);
  const paused = await startQuickPractice(page);
  await page.getByRole('button', { name: 'Save & exit' }).click();

  for (const [route, open] of [
    [
      '/',
      (p: Page) =>
        p
          .locator('.quick-actions')
          .getByRole('button', { name: /^Difficult words \(/ })
          .click(),
    ],
    ['/practice', (p: Page) => p.getByRole('button', { name: /^Difficult words \(/ }).click()],
  ] as const) {
    await page.goto(route);
    // Cancel keeps the ongoing session.
    await open(page);
    await expect(dialogs(page)).toHaveCount(1);
    await dialogs(page).getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(dialogs(page)).toHaveCount(0);
    expect((await activeSessions(page)).map(({ id }) => id)).toEqual([paused.id]);
    // Resume restores it.
    await open(page);
    await expect(dialogs(page)).toHaveCount(1);
    await dialogs(page).getByRole('button', { name: 'Resume practice', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`session=${paused.id}$`));
    await expect(dialogs(page)).toHaveCount(0);
    await page.getByRole('button', { name: 'Save & exit' }).click();
  }

  // Finishing starts difficult-word practice once, without a second prompt.
  await page.goto('/practice');
  await page.getByRole('button', { name: /^Difficult words \(/ }).click();
  await dialogs(page)
    .getByRole('button', { name: 'Finish session and practice difficult words', exact: true })
    .click();
  await page.locator('.question-area').waitFor();
  await expect(dialogs(page)).toHaveCount(0);
  const [difficult] = await activeSessions(page);
  expect(difficult.id).toMatch(/^isolated-/);
  expect(await activeSessions(page)).toHaveLength(1);
  const all = await sessions(page);
  expect(all.find(({ id }) => id === paused.id)?.status).toBe('completed');
  expect(all.filter(({ id }) => id.startsWith('isolated-'))).toHaveLength(1);

  // Switching to another ordinary practice asks once and starts exactly one session.
  await page.getByRole('button', { name: 'Save & exit' }).click();
  await page.goto('/practice');
  await page.getByRole('button', { name: 'Start practice', exact: true }).click();
  await expect(dialogs(page)).toHaveCount(1);
  await dialogs(page)
    .getByRole('button', { name: 'Finish session and start new practice', exact: true })
    .click();
  await page.locator('.question-area').waitFor();
  await expect(dialogs(page)).toHaveCount(0);
  const after = await sessions(page);
  expect(after).toHaveLength(all.length + 1);
  expect(after.filter(({ status }) => status === 'active')).toHaveLength(1);
  expect(after.find(({ id }) => id === difficult.id)?.status).toBe('completed');
});

test('difficulty flags colour only the icon and keep their target', async ({ page }) => {
  await library(page);
  await page.goto('/vocabulary');
  const marked = page.locator('.difficulty-toggle[aria-pressed="true"]').first();
  const plain = page.locator('.difficulty-toggle[aria-pressed="false"]').first();
  await expect(marked).toBeVisible();
  await page.mouse.move(0, 0);
  const style = (locator: typeof marked) =>
    locator.evaluate((node) => {
      const css = getComputedStyle(node);
      return { background: css.backgroundColor, color: css.color };
    });
  const [on, off] = [await style(marked), await style(plain)];
  expect(on.background).toBe(off.background);
  expect(on.color).not.toBe(off.color);
  const box = (await marked.boundingBox())!;
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(31);
  await marked.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(marked).toBeFocused();
  const outline = await marked.evaluate((node) => getComputedStyle(node).outlineStyle);
  const shadow = await marked.evaluate((node) => getComputedStyle(node).boxShadow);
  expect(outline !== 'none' || shadow !== 'none').toBe(true);
});
