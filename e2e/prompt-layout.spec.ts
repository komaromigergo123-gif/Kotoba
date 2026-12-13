import { test, expect, type Page } from './fixtures';
import { seed } from './exercise-fixture';
import type { ExerciseId } from '../src/domain/models';

// v0.14.12: a prompt word is centered in the exercise content on its own; its speaker hangs
// beside it, a long word wraps inside the content without clipping, and showing the reading
// never moves the word sideways.

const long = '国際連合安全保障理事会常任理事国';
type Geometry = { word: DOMRect; audio?: DOMRect; prompt: DOMRect; main: number; width: number };

async function geometry(page: Page): Promise<Geometry> {
  return page.evaluate(() => {
    const box = (selector: string) => document.querySelector(selector)?.getBoundingClientRect();
    const main = document.querySelector('.main')!;
    const style = getComputedStyle(main);
    const rect = main.getBoundingClientRect();
    const left = rect.x + parseFloat(style.paddingLeft);
    const right = rect.right - parseFloat(style.paddingRight);
    return {
      word: box('.question-prompt .prompt-word')!.toJSON(),
      audio: box('.question-prompt .prompt-audio .pronunciation-button')?.toJSON(),
      prompt: box('.question-prompt')!.toJSON(),
      main: (left + right) / 2,
      width: document.documentElement.scrollWidth - innerWidth,
    };
  });
}
const center = (r: { x: number; width: number }) => r.x + r.width / 2;

function expectCentered(g: Geometry) {
  // The word itself, not the word and speaker together, is centered in the content area.
  expect(Math.abs(center(g.word) - g.main)).toBeLessThanOrEqual(1.5);
  expect(g.width).toBe(0);
  if (!g.audio) return;
  // The speaker sits beside the word with room between them, inside the prompt.
  expect(g.audio.x).toBeGreaterThanOrEqual(g.word.x + g.word.width + 4);
  expect(g.audio.x + g.audio.width).toBeLessThanOrEqual(g.prompt.x + g.prompt.width + 1);
  expect(g.audio.y).toBeGreaterThanOrEqual(g.word.y - 1);
  expect(g.audio.y + g.audio.height).toBeLessThanOrEqual(g.word.y + g.word.height + 1);
}

for (const [label, width, height] of [
  ['desktop', 1440, 1000],
  ['tablet', 820, 1180],
  ['phone', 390, 844],
  ['narrow phone', 320, 568],
] as const)
  test.describe(label, () => {
    test.use({ viewport: { width, height } });
    for (const exercise of ['ja-en-choice', 'ja-en-type', 'en-ja-choice'] as ExerciseId[])
      for (const word of ['short', 'long'] as const)
        test(`${exercise} centers a ${word} prompt word apart from its speaker`, async ({
          page,
        }) => {
          await seed(
            page,
            exercise,
            false,
            undefined,
            undefined,
            undefined,
            word === 'long' ? long : undefined,
          );
          await expect(page.locator('.question-prompt .prompt-word')).toBeVisible();
          const before = await geometry(page);
          expectCentered(before);
          const show = page.getByRole('button', { name: /^Show reading/ });
          if (exercise !== 'en-ja-choice') {
            await show.click();
            await expect(page.locator('.question-prompt rt')).toBeVisible();
            const after = await geometry(page);
            expectCentered(after);
            // Showing the reading never moves the word sideways.
            expect(Math.abs(center(after.word) - center(before.word))).toBeLessThanOrEqual(1);
          }
        });
  });

test('a long word wraps inside a narrow phone with its speaker beside it', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await seed(page, 'ja-en-choice', false, undefined, undefined, undefined, long);
  await expect(page.locator('.question-prompt .prompt-word')).toContainText(long);
  const g = await geometry(page);
  expectCentered(g);
  // Wrapped onto several lines rather than clipped.
  expect(g.word.height).toBeGreaterThan(80);
});
