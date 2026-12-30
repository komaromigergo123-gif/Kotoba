import { expect, test } from './fixtures';
import {
  appearanceFixture,
  chosen,
  contained,
  seedAppearance,
  ten,
  useDesign,
} from './appearance-fixture';
import { designs } from '../src/appearance/presets';

// Exercise positions, keyboard and long feedback in every design (issue #27). Synthetic data only.
for (const design of chosen)
  for (const [width, height] of [
    [390, 844],
    [1440, 1000],
  ] as const)
    test(`${design} ${width}×${height}: exercises start at one place and answers do not move`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      await useDesign(page, design);
      const starts: number[] = [];
      const answers: number[] = [];
      const top = (selector: string) =>
        page
          .locator(selector)
          .first()
          .evaluate((node) => node.getBoundingClientRect().top + scrollY);
      for (const exercise of [
        'ja-en-type',
        'reading',
        'ja-en-choice',
        'word-building',
        'mental',
        'sentence-completion',
      ] as const) {
        await seedAppearance(page, { exercises: ten(exercise) });
        await page.goto('/practice?session=active');
        await expect(page.locator('.question-prompt')).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        starts.push(await top('.question-prompt'));
        const answer = await top('.answer-form, .answer-options, .word-building, .recall-answer');
        answers.push(answer);
        if (exercise !== 'ja-en-type') continue;
        await page.getByLabel('Your answer').fill('transfer');
        await page.getByRole('button', { name: /^Check answer/ }).click();
        await expect(page.locator('.feedback')).toBeVisible();
        expect(await top('.answer-form')).toBeLessThanOrEqual(answer + 1);
        // Continue is reached without scrolling.
        await expect(page.getByRole('button', { name: /^Continue/ })).toBeInViewport({ ratio: 1 });
      }
      expect(Math.max(...starts) - Math.min(...starts)).toBeLessThanOrEqual(1);
      expect(Math.max(...answers) - Math.min(...answers)).toBeLessThanOrEqual(30);
    });

for (const design of designs)
  test(`${design}: an open phone keyboard and long feedback leave every action within reach`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await useDesign(page, design);
    const fixture = appearanceFixture({ long: true });
    // The long word is the first question, with a long note under its feedback.
    Object.assign(fixture.words[0], { notes: 'A long note about formal apologies. '.repeat(12) });
    for (const [exercise, label] of [
      ['ja-en-type', 'Answer in English'],
      ['reading', 'Answer in kana'],
    ] as const) {
      await seedAppearance(page, { exercises: [exercise], fixture });
      fixture.sessions.pop();
      await page.goto('/practice?session=active');
      const input = page.getByLabel('Your answer');
      await input.focus();
      // Android shrinks the page by the keyboard (interactive-widget=resizes-content).
      await page.setViewportSize({ width: 390, height: 470 });
      await expect(input).toBeInViewport({ ratio: 1 });
      await expect(page.getByText(label, { exact: true })).toBeInViewport({ ratio: 1 });
      await input.fill('zzz');
      const check = page.getByRole('button', { name: /^Check answer/ });
      await expect(check).toBeInViewport({ ratio: 1 });
      await contained(page, `${exercise} with keyboard`);
      await check.click();
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(page.locator('.feedback')).toBeVisible();
      const next = page.getByRole('button', { name: /^Continue/ });
      await expect(next).toBeInViewport({ ratio: 1 });
      await contained(page, `${exercise} feedback`);
      // Long feedback scrolls to its end above the actions, which stay where they are.
      const at = await next.boundingBox();
      await page.locator('.feedback > *').last().scrollIntoViewIfNeeded();
      await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
      expect(Math.abs((await next.boundingBox())!.y - at!.y)).toBeLessThanOrEqual(1);
      const end = await page.locator('.feedback').evaluate((n) => n.getBoundingClientRect().bottom);
      expect(end).toBeLessThanOrEqual(at!.y + 1);
    }
  });
