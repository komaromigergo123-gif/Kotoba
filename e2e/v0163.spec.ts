import type { Config, Session } from '../src/domain/models';
import { characters } from '../src/domain/characters';
import { examReadyFixture, rows, seedPack } from './exam-fixture';
import { confirmDialog, expect, test, type Page, type TestInfo } from './fixtures';

// v0.16.3 (owner issue #14): Home's two panels and the session-aware Continue learning hero.
// Every journey starts from seeded synthetic data; "Zelda" is only a synthetic pack name.

async function library(page: Page, config: Partial<Config> = {}, exam = false) {
  const data = examReadyFixture(12);
  // The fixture's evidence includes a scored Final exam; most journeys start without sessions.
  if (!exam) {
    data.sessions = [];
    data.attempts = [];
  } else data.sessions[0].endedAt = '2026-01-02T00:00:00.000Z';
  data.packs[0].name = 'Zelda';
  data.words.forEach((word, i) => (word.manuallyDifficult = i < 4));
  // One typed exercise, so Reveal answer is always available.
  Object.assign(data.settings.config, {
    packIds: [],
    exercises: ['ja-en-type'],
    adaptive: false,
    ...config,
  });
  await seedPack(page, data);
  return data;
}
const activeSessions = async (page: Page) =>
  (await rows<Session>(page, 'sessions')).filter((session) => session.status === 'active');
const hero = (page: Page) => page.locator('.learning-hero');

/** Answers the current question correctly, whatever exercise the session planned. */
async function answerOne(page: Page) {
  await page.locator('.question-area').first().waitFor();
  const [session] = await activeSessions(page);
  const q = session.questions[session.index];
  if (q.exercise === 'mental') {
    await page.getByRole('button', { name: /Check answer/ }).click();
    await page.getByRole('button', { name: /Knew it/ }).click();
  } else if (q.exercise === 'word-building') {
    const tiles = [...q.tiles!];
    for (const part of characters(q.expected[0])) {
      const index = tiles.indexOf(part);
      await page.locator('.word-building-tiles button').nth(index).click();
      tiles[index] = '';
    }
    await page.getByRole('button', { name: 'Check answer', exact: true }).click();
  } else if (q.exercise === 'matching') {
    await page.getByRole('button', { name: 'Reveal answer' }).first().click();
  } else if (q.choices.length) {
    await page
      .locator('.question-area')
      .getByRole('button')
      .filter({ hasText: q.choices.find((c) => c.id === q.targets[0].id)!.label })
      .first()
      .click();
  } else {
    await page.getByLabel('Your answer', { exact: true }).fill(q.expected[0]);
    await page.getByLabel('Your answer', { exact: true }).press('Enter');
  }
  if (q.exercise !== 'mental')
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect
    .poll(async () => (await rows<Session>(page, 'sessions')).find((s) => s.id === session.id))
    .not.toMatchObject({ index: session.index, status: 'active', feedback: undefined });
}

/** Desktop and phone captures in both themes, attached for review. */
async function capture(page: Page, info: TestInfo, name: string, ready = '.learning-hero') {
  for (const theme of ['light', 'dark'] as const) {
    await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
    for (const [label, size] of [
      ['desktop', { width: 1440, height: 900 }],
      ['phone', { width: 390, height: 844 }],
    ] as const) {
      await page.setViewportSize(size);
      await page.locator(ready).waitFor();
      const path = info.outputPath(`${name}-${label}-${theme}.png`);
      await page.screenshot({ path, fullPage: true, animations: 'disabled' });
      await info.attach(`${name}-${label}-${theme}`, { path, contentType: 'image/png' });
    }
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
}

test('Continue learning follows Zelda, then global Difficult words, across reload and Practice again', async ({
  page,
}, info) => {
  await library(page);
  await page.goto('/');
  // Exactly two panels: no session card and no shortcut row.
  await expect(page.locator('.home-overview > *')).toHaveCount(2);
  await expect(page.locator('.quick-actions, .last-session')).toHaveCount(0);
  await expect(hero(page)).toHaveAttribute('data-activity', 'pack');
  await expect(hero(page).getByRole('heading', { level: 3 })).toHaveText('Zelda');
  await hero(page).getByRole('button', { name: 'Practice', exact: true }).click();
  await answerOne(page);
  const [pack] = await activeSessions(page);
  await page.getByRole('button', { name: 'Save & exit' }).click();

  await page.goto('/');
  await expect(hero(page)).toHaveAttribute('data-activity', 'ongoing');
  await expect(hero(page).getByRole('heading', { level: 3 })).toHaveText('Zelda');
  await expect(hero(page)).toContainText('Pack practice');
  await expect(hero(page)).toContainText(/1 of \d+ questions/);
  await expect(page.getByRole('link', { name: /^Resume/ })).toHaveCount(1);
  await capture(page, info, 'home-ongoing-pack');

  // Switching to the library-wide Difficult words finishes Zelda's practice after one prompt.
  await page.goto('/practice');
  await page.getByRole('button', { name: /^Difficult words \(/ }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Finish session and practice difficult words', exact: true })
    .click();
  await answerOne(page);
  const [difficult] = await activeSessions(page);
  expect(difficult.id).toMatch(/^isolated-/);
  await page.getByRole('button', { name: 'Save & exit' }).click();

  // The hero follows the ongoing activity, not the previously active pack, also after reload.
  await page.goto('/');
  for (let i = 0; i < 2; i++) {
    await expect(hero(page)).toHaveAttribute('data-activity', 'ongoing');
    await expect(hero(page).getByRole('heading', { level: 3 })).toHaveText('Difficult words');
    await expect(hero(page).locator('.hero-identity p')).toHaveText('All vocabulary');
    await expect(hero(page)).toContainText(/1 of \d+ questions/);
    await page.reload();
  }
  await hero(page).getByRole('link', { name: 'Resume practice', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`session=${difficult.id}`));
  await page.locator('.question-area').waitFor();
  await page.getByRole('button', { name: 'Finish session' }).click();
  await confirmDialog(page);
  // Repeating Difficult words keeps circular arrows on its results.
  const primary = page.locator('[data-practice-primary]');
  await expect(primary.locator('svg.lucide-rotate-ccw')).toHaveCount(1);

  await page.goto('/');
  await expect(hero(page)).toHaveAttribute('data-activity', 'last');
  await expect(hero(page).getByRole('heading', { level: 3 })).toHaveText('Difficult words');
  await expect(hero(page).locator('.hero-identity p')).toHaveText('All vocabulary');
  await expect(hero(page).locator('.hero-last')).toContainText(/Last activity · Today .* · 1 word/);
  await expect(hero(page).getByRole('link', { name: 'View results' })).toBeVisible();
  await capture(page, info, 'home-last-difficult');
  await hero(page)
    .getByRole('button', { name: /^Practice difficult words \(\d+\)$/ })
    .click();
  await page.locator('.question-area').waitFor();
  await expect(page).toHaveURL(/from=home/);
  const [again] = await activeSessions(page);
  expect(again.id).toMatch(/^isolated-/);
  expect(again.id).not.toBe(difficult.id);
  expect(again.config.packIds).toEqual([]);

  // Zelda's finished practice continues the pack with a forward arrow on its results.
  await page.goto(`/packs/${pack.config.packIds[0]}/session?session=${pack.id}`);
  await expect(page.locator('[data-practice-primary] svg.lucide-arrow-right')).toHaveCount(1);
  await capture(page, info, 'pack-results', '.session-results');
});

test('the idle hero practices a custom selection again and never reruns a scored exam', async ({
  page,
}) => {
  await library(page, {}, true);
  // After a scored Final exam the hero continues the pack; it never begins another exam.
  await page.goto('/');
  await expect(hero(page)).toHaveAttribute('data-activity', 'last');
  await expect(hero(page).locator('.hero-last')).toContainText('Last activity Final exam');
  await expect(hero(page).getByRole('button', { name: /exam/i })).toHaveCount(0);
  await hero(page).getByRole('button', { name: 'Practice', exact: true }).click();
  await page.locator('.question-area').waitFor();
  const [continued] = await activeSessions(page);
  expect(continued.officialExam).toBeUndefined();
  expect(continued.config.mode).toBe('practice');
  await page.getByRole('button', { name: 'Finish session' }).click();
  await confirmDialog(page);
  await page.goto('/practice?activity=custom');
  const setup = page.getByRole('dialog', { name: 'Custom practice' });
  await setup.getByLabel('Question count').fill('1');
  await setup.getByRole('button', { name: /^Start/ }).click();
  await page.locator('.question-area').first().waitFor();
  const [custom] = await activeSessions(page);
  expect(custom.config.count).toBe(1);
  await answerOne(page);
  await expect(page.locator('.session-results')).toBeVisible();
  // A custom practice repeats with circular arrows.
  await expect(page.locator('[data-practice-primary] svg.lucide-rotate-ccw')).toHaveCount(1);
  // A seeded evidence session also has no pack IDs. Primary-key order is not recency.
  const finished = (await rows<Session>(page, 'sessions')).find((s) => s.id === custom.id)!;
  expect(finished.status).toBe('completed');
  expect(finished.config.packIds).toEqual([]);
  expect(finished.config.packActivity).toBeFalsy();
  await page.goto('/');
  await expect(hero(page)).toHaveAttribute('data-activity', 'last');
  await expect(hero(page).getByRole('heading', { level: 3 })).toHaveText('Custom practice');
  await hero(page).getByRole('button', { name: 'Practice again', exact: true }).click();
  await page.locator('.question-area').waitFor();
  const [again] = await activeSessions(page);
  expect(again.id).not.toBe(finished.id);
  expect(again.config.count).toBe(finished.config.count);
  expect(again.config.exercises).toEqual(finished.config.exercises);
});

test('first use offers the starter collection and phones stack Continue learning first', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(hero(page)).toHaveAttribute('data-activity', 'first');
  await expect(hero(page)).toContainText('Add the words you want to learn.');
  await hero(page).getByRole('button', { name: 'Add starter collection' }).click();
  await expect(hero(page).getByRole('button', { name: 'Start learning' })).toBeVisible();
  const [panel, today] = await Promise.all([
    hero(page).boundingBox(),
    page.locator('.today-panel').boundingBox(),
  ]);
  expect(today!.y).toBeGreaterThan(panel!.y + panel!.height);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
  ).toBeLessThanOrEqual(1);
  // Desktop: one row, Continue learning on the left, the pair centered in the workspace.
  await page.setViewportSize({ width: 1440, height: 900 });
  const [left, right, workspace] = await Promise.all([
    hero(page).boundingBox(),
    page.locator('.today-panel').boundingBox(),
    page.locator('.page-workspace').boundingBox(),
  ]);
  expect(left!.x + left!.width).toBeLessThan(right!.x);
  expect(Math.abs(left!.y - right!.y)).toBeLessThanOrEqual(1);
  const before = left!.x - workspace!.x;
  const after = workspace!.x + workspace!.width - (right!.x + right!.width);
  expect(Math.abs(before - after)).toBeLessThanOrEqual(2);
});
