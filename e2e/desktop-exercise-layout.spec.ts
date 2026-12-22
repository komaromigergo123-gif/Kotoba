import { test, expect, type Page } from './fixtures';
import { seed, setPhone } from './exercise-fixture';
import type { ExerciseId } from '../src/domain/models';

/** v0.14.3 (D13): direct Finish session in the header. v0.14.4 (D14): the desktop stage centers
 * the block together with the feedback its exercise type usually adds. */

type Geometry = {
  mainCenter: number;
  centers: number[];
  offset: number;
  below: number;
  feedback: number;
  promptTop: number;
};

/** The stage's own measurements: horizontal centers of the question, answering control and
 * feedback; space above the block (its offset) and below it down to the main padding. */
async function geometry(page: Page): Promise<Geometry> {
  return page.evaluate(() => {
    const box = (e: Element) => e.getBoundingClientRect();
    const main = document.querySelector('.main')!;
    const stage = document.querySelector('.exercise-stage')!;
    const style = getComputedStyle(stage);
    const parts = [
      ...document.querySelectorAll(
        '.question-area, .question-prompt, .answer-form, .answer-options, .matching-board, .recall-answer, .feedback',
      ),
    ];
    const bottom = Math.max(
      ...[...stage.querySelectorAll('*')]
        .map(box)
        .filter((r) => r.height)
        .map((r) => r.bottom),
    );
    return {
      mainCenter: box(main).x + box(main).width / 2,
      centers: parts.map((e) => box(e).x + box(e).width / 2),
      offset: parseFloat(style.paddingTop),
      below: innerHeight - parseFloat(getComputedStyle(main).paddingBottom) - bottom,
      feedback: parseFloat(style.getPropertyValue('--feedback-expected')),
      promptTop: box(document.querySelector('.question-area')!).top,
    };
  });
}

function expectCentered(g: Geometry) {
  for (const center of g.centers) expect(Math.abs(center - g.mainCenter)).toBeLessThan(1.5);
}

/** D14: the block and its anticipated feedback are centered together, so the space below the
 * unanswered block exceeds the space above by the expected feedback height; when both do not
 * fit, the block keeps the bounded top spacing. */
function expectBalanced(g: Geometry) {
  if (g.offset === 0) {
    expect(g.below).toBeLessThanOrEqual(g.feedback + 2);
    return;
  }
  expect(Math.abs(g.below - g.offset - g.feedback)).toBeLessThanOrEqual(2);
}

/** After submission the question and its feedback share the space: neither the empty space
 * above nor below dominates (the feedback height is content-dependent, so allow a band). */
function expectAnsweredBalance(before: Geometry, after: Geometry, height: number) {
  expect(Math.abs(after.offset - after.below)).toBeLessThan(height * 0.15);
  // Never the v0.14.2 top-aligned layout, never the bottom-heavy v0.14.3 centering.
  expect(before.offset).toBeGreaterThan(height * 0.05);
  expect(before.offset).toBeLessThan(before.below);
}

/** v0.14.11 (D26): feedback moves the question up only by what would otherwise run past the
 * bottom of the screen, down to no offset; when it fits, the question stays in place. */
function expectLiftAsNeeded(before: Geometry, after: Geometry) {
  const lift = before.promptTop - after.promptTop;
  expect(lift).toBeGreaterThanOrEqual(0);
  if (lift === 0) return;
  // Without the lift the end would sit `lift` lower: past the bottom, or the lift was needless.
  expect(after.below - lift).toBeLessThan(1);
  if (after.below < -1) expect(after.offset).toBe(0);
  else expect(after.below).toBeLessThanOrEqual(1);
}

async function submit(page: Page, exercise: ExerciseId) {
  if (exercise === 'matching') await page.getByRole('button', { name: /^Reveal answer/ }).click();
  else if (exercise === 'ja-en-choice') await page.locator('.answer-card').first().click();
  else if (exercise === 'mental') {
    await page.getByRole('button', { name: /^Check answer/ }).click();
    await expect(page.locator('.recall-ratings')).toBeVisible();
    return;
  } else {
    await page.getByLabel('Your answer').fill('Synthetic incorrect answer');
    await page.keyboard.press('Enter');
  }
  await expect(page.locator('.feedback')).toBeVisible();
}

const exercises: ExerciseId[] = [
  'ja-en-type',
  'sentence-completion',
  'matching',
  'ja-en-choice',
  'mental',
];
const viewports = [
  { width: 1280, height: 720 },
  { width: 1920, height: 1080 },
  { width: 2560, height: 1440 },
];

for (const [i, exercise] of exercises.entries())
  test(`desktop ${exercise} is centered below the header and stays in place after submission`, async ({
    page,
  }, info) => {
    const theme = i % 2 ? 'light' : 'dark';
    for (const viewport of viewports) {
      await page.setViewportSize(viewport);
      await seed(page, exercise, false, undefined, undefined, theme);
      await expect(page.locator('.question-area')).toBeVisible();
      const before = await geometry(page);
      expectCentered(before);
      expectBalanced(before);
      // The header stays at the top; the block starts below the progress bar.
      const bar = (await page.locator('.exercise-progress').boundingBox())!;
      expect(before.promptTop).toBeGreaterThanOrEqual(bar.y + bar.height - 1);
      if (viewport.height === 1440) expect(before.offset).toBeGreaterThan(100);
      await page.screenshot({
        path: info.outputPath(`${exercise}-${viewport.width}-${theme}.png`),
      });
      await submit(page, exercise);
      const after = await geometry(page);
      expectLiftAsNeeded(before, after);
      expectCentered(after);
      if (viewport.height >= 1080 && !['matching', 'mental'].includes(exercise))
        expectAnsweredBalance(before, after, viewport.height);
      // Feedback shows through Continue without scrolling on full-height desktops. At 720px a
      // block starts at the bounded top spacing, as before, and long feedback scrolls.
      if (
        viewport.height >= 1080 &&
        ['ja-en-type', 'sentence-completion', 'ja-en-choice'].includes(exercise)
      )
        await expect(
          page.locator('.feedback').getByRole('button', { name: /^Continue/ }),
        ).toBeInViewport({ ratio: 1 });
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
      ).toBeLessThanOrEqual(1);
      await page.screenshot({
        path: info.outputPath(`${exercise}-${viewport.width}-${theme}-submitted.png`),
        fullPage: true,
      });
    }
  });

test('the centered offset survives feedback and follows only viewport resizes', async ({
  page,
}) => {
  await page.setViewportSize(viewports[2]);
  await seed(page, 'ja-en-type');
  await expect(page.locator('.question-area')).toBeVisible();
  const large = (await geometry(page)).offset;
  await page.setViewportSize(viewports[1]);
  await seed(page, 'ja-en-type');
  await expect(page.locator('.question-area')).toBeVisible();
  const before = await geometry(page);
  await page.getByRole('button', { name: /^Show reading/ }).click();
  await submit(page, 'ja-en-type');
  expect((await geometry(page)).promptTop).toBe(before.promptTop);
  // A resize recomputes from the block as first shown, not from the feedback below it.
  await page.setViewportSize(viewports[2]);
  await expect.poll(async () => (await geometry(page)).offset).toBe(large);
  // Continue starts the next question with a fresh, centered block.
  await page.getByRole('button', { name: /^Continue/ }).click();
  await expect(page.locator('.feedback')).toHaveCount(0);
  const next = await geometry(page);
  expectCentered(next);
  expectBalanced(next);
});

test('a tall block keeps the bounded top spacing and scrolls on a short desktop', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await seed(page, 'matching');
  await expect(page.locator('.matching-board')).toBeVisible();
  expect((await geometry(page)).offset).toBe(0);
  await submit(page, 'matching');
  const continueButton = page.locator('.feedback').getByRole('button', { name: /^Continue/ });
  await continueButton.scrollIntoViewIfNeeded();
  await expect(continueButton).toBeInViewport({ ratio: 1 });
  await expect(page.locator('.exercise-header')).toBeInViewport();
});

test('Finish session is a direct header action on desktop and tablet, bottom action on phones', async ({
  page,
}) => {
  await seed(page, 'ja-en-type');
  const header = page.locator('.exercise-header');
  await expect(page.getByRole('button', { name: 'Session options' })).toHaveCount(0);
  const finish = header.getByRole('button', { name: 'Finish session', exact: true });
  await expect(finish).toBeVisible();
  await expect(header.getByRole('button', { name: 'Session history' })).toBeVisible();
  await expect(page.locator('.mobile-finish-session')).toBeHidden();
  // Cancel keeps the session and its partial answer.
  await page.getByLabel('Your answer').fill('partial');
  await finish.click();
  const dialog = page.locator('.confirm-dialog');
  await expect(dialog.getByRole('heading')).toHaveText('Finish this session?');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByLabel('Your answer')).toHaveValue('partial');
  // Tablet keeps the header action; phones use the bottom control within thumb reach.
  await page.setViewportSize({ width: 820, height: 1180 });
  await expect(finish).toBeVisible();
  expect(await page.locator('.exercise-stage').evaluate((e) => getComputedStyle(e).display)).toBe(
    'contents',
  );
  await setPhone(page);
  await expect(finish).toBeHidden();
  await expect(page.locator('.mobile-finish-session')).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await finish.click();
  await dialog.getByRole('button', { name: 'Finish session' }).click();
  await expect(page.getByRole('heading', { name: 'Session results' })).toBeVisible();
});
