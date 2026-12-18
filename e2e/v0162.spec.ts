import type { Config, Session } from '../src/domain/models';
import { examReadyFixture, rows, seedPack } from './exam-fixture';
import { expect, test, type Page } from './fixtures';

// v0.16.2 (owner issue #13): one conflict dialog per launch and the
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

async function startQuickPractice(page: Page) {
  await page.goto('/practice');
  await page
    .locator('.practice-overview')
    .getByRole('button', { name: 'Start practice', exact: true })
    .click();
  await page.locator('.question-area').waitFor();
  return (await activeSessions(page))[0];
}

// v0.16.3 (issue #14) superseded Home's session card: the Continue learning hero now shows the
// ongoing or last activity (e2e/v0163.spec.ts).

test('Difficult words during an unfinished practice asks once and honours each choice', async ({
  page,
}) => {
  await library(page);
  const paused = await startQuickPractice(page);
  await page.getByRole('button', { name: 'Save & exit' }).click();

  for (const [route, open] of [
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
