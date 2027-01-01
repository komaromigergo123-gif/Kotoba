import { expect, openSection, test } from './fixtures';
import { contained, seedAppearance, ten, useDesign } from './appearance-fixture';
import { designs } from '../src/appearance/presets';

for (const design of designs)
  for (const width of [390, 1440]) {
    test.describe(`${design} at ${width}`, () => {
      test.use({
        viewport: { width, height: width === 390 ? 844 : 1000 },
        hasTouch: width === 390,
      });
      test('instructions, lookup, feedback and pack results', async ({ page }) => {
        const capture = async (name: string) => {
          await page.evaluate(() => document.fonts.ready);
          await contained(page, name);
          if (process.env.KOTOBA_PICTURES)
            await page.screenshot({
              path: `${process.env.KOTOBA_PICTURES}/${design}-${width}-${name}.png`,
            });
        };
        await useDesign(page, design);
        await seedAppearance(page, { exercises: ten('sentence-completion') });
        await page.goto('/practice?session=active');
        const input = page.getByLabel('Your answer');
        await expect(input).toBeVisible();
        const queries: string[] = [];
        page.on('request', (req) => {
          if (req.url().includes('/jmdict/')) queries.push(req.url());
        });
        const lookup = page.getByRole('button', { name: 'Look up つかえる' });
        const instruction = page.locator('.exercise-instruction');
        await expect(instruction).toHaveText('Complete the sentence using the correct form.');
        await expect(page.locator('.question-area')).not.toContainText('correct form');
        const bar = page.locator(
          design === 'playback' ? '.session-tape' : '.exercise-progress progress',
        );
        const y = (await instruction.boundingBox())!.y;
        expect(y).toBeGreaterThan((await bar.boundingBox())!.y);
        expect(y).toBeLessThan((await page.locator('.question-prompt').boundingBox())!.y);
        await expect(lookup).toHaveCount(0);
        await capture('exercise');
        if (width === 390) {
          await input.focus();
          await page.setViewportSize({ width, height: 470 });
          await expect(input).toBeInViewport({ ratio: 1 });
          await expect(page.locator('.answer-language')).toBeInViewport({ ratio: 1 });
          await page.setViewportSize({ width, height: 844 });
        }
        await input.fill('つかえる');
        await page.getByRole('button', { name: /^Check answer/ }).click();
        await expect(page.locator('.feedback')).toBeVisible();
        await expect(lookup).toBeVisible();
        await capture('feedback');
        expect(queries).toHaveLength(0);
        await lookup.press('Enter');
        const dialog = page.getByRole('dialog', { name: 'Dictionary' });
        await expect(dialog).toContainText('仕える');
        await expect(dialog).toContainText('使える');
        await expect(dialog).toContainText('to be usable');
        expect(queries).toHaveLength(1);
        expect(queries[0]).toMatch(/\/jmdict\/[0-9-]+\/\d+.json$/);
        await capture('lookup');
        await page.keyboard.press('Escape');
        await expect(lookup).toBeFocused();
        await expect(input).toHaveValue('つかえる');
        await expect(page.locator('.feedback-incorrect')).toBeVisible();
        await expect(page.locator('.exercise-count')).toHaveText('4 / 10');
        await page.getByRole('button', { name: /^Undo/ }).click();
        await expect(input).toBeEnabled();
        await expect(lookup).toHaveCount(0);
        await page.goto('/practice?session=finished');
        await expect(page.locator('.session-results')).toBeVisible();
        await expect(page.getByText('Review mistakes')).toBeVisible();
        const buttons = await page
          .locator('.results-footer > .btn')
          .evaluateAll((nodes) => nodes.map((n) => n.getBoundingClientRect()));
        expect(buttons).toHaveLength(2);
        expect(buttons[0].y).toBe(buttons[1].y);
        expect(buttons[0].width).toBeCloseTo(buttons[1].width, 0);
        expect(buttons[0].height).toBe(buttons[1].height);
        await expect(page.locator('.session-preparation')).toContainText(
          '10 of 10 words remaining',
        );
        const lines = await page
          .locator('.session-preparation small')
          .evaluateAll((nodes) => nodes.map((n) => n.getBoundingClientRect()));
        expect(lines[1].top).toBeGreaterThan(lines[0].bottom);
        await capture('results');
        await page.goto('/packs');
        await expect(page.getByText('Last train home').first()).toBeVisible();
        await capture('packs');
        await page.goto('/packs/pack-train/overview');
        await expect(page.locator('.overview-readiness')).toBeVisible();
        await expect(page.locator('.overview-readiness')).toContainText('10 of 10 words remaining');
        await capture('overview');

        await page.goto('/settings?section=audio');
        await openSection(page, 'Advanced audio settings');
        const note = page.getByText(/Your browser and device decide/);
        await expect(note).toBeVisible();
        await note.evaluate((n) => n.scrollIntoView({ block: 'center' }));
        await capture('audio');
      });
    });
  }
