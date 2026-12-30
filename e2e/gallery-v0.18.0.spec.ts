import { expect, test, type Page } from './fixtures';
import { appearanceFixture, seedAppearance, useDesign } from './appearance-fixture';
import { designs, type Design } from '../src/appearance/presets';
import type { ExerciseId } from '../src/domain/models';

// Opt-in pictures of every design in the real application, beside the approved prototypes
// (docs/v0.18.0). Synthetic data only.
//   KOTOBA_GALLERY=<directory> npx playwright test e2e/gallery-v0.18.0.spec.ts
const out = process.env.KOTOBA_GALLERY!;
const only = process.env.KOTOBA_GALLERY_DESIGNS?.split(',') as Design[] | undefined;
const layouts = { desktop: [1440, 900], phone: [390, 844] } as const;
const ten = (exercise: ExerciseId): ExerciseId[] => Array.from({ length: 10 }, () => exercise);

async function shoot(page: Page, name: string) {
  await page.mouse.move(0, 0);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(250);
  await page.screenshot({
    path: `${out}/${name}.jpg`,
    type: 'jpeg',
    quality: 82,
    animations: 'disabled',
  });
}
for (const design of only ?? designs)
  for (const [layout, [width, height]] of Object.entries(layouts))
    test(`${design} ${layout}`, async ({ page }) => {
      test.skip(!out, 'Opt-in review gallery capture');
      test.setTimeout(240_000);
      await page.setViewportSize({ width, height });
      await useDesign(page, design);
      const name = (screen: string) => `${layout}-${design}-${screen}`;
      await seedAppearance(page);
      for (const [screen, path, ready] of [
        ['home', '/', 'Continue learning'],
        ['packs', '/packs', 'Last train home'],
        ['overview', '/packs/pack-train/overview', 'Last train home'],
        ['practice', '/practice', 'Practice'],
        ['library', '/vocabulary', '終電'],
        ['results', '/practice?session=finished', 'Session results'],
        ['stats', '/statistics', 'Statistics'],
        ['appearance', '/settings?section=appearance', 'Subtle animations'],
        ['backups', '/settings?section=data', 'Backups'],
        ['account', '/settings?section=account', 'Account'],
      ]) {
        await page.goto(path);
        await expect(page.getByText(ready).filter({ visible: true }).first()).toBeVisible();
        await expect(page.locator('.page-workspace h1').first()).toBeVisible();
        await shoot(page, name(screen));
      }
      for (const [screen, exercise, act] of [
        ['ja', 'ja-en-choice'],
        ['choice', 'sentence-choice'],
        ['meaning', 'ja-en-type'],
        ['reading', 'reading'],
        ['build', 'word-building'],
        ['sentence', 'sentence-completion'],
        ['match', 'matching'],
        ['flash', 'mental'],
        ['incorrect', 'ja-en-type', 'platform'],
        ['correct', 'ja-en-type', 'arrival'],
      ] as [string, ExerciseId, string?][]) {
        await seedAppearance(page, { exercises: ten(exercise), fixture: appearanceFixture() });
        await page.goto('/practice?session=active');
        await expect(page.locator('.question-area')).toBeVisible();
        if (act) {
          await page.getByLabel('Your answer').fill(screen === 'correct' ? 'transfer' : act);
          await page.getByRole('button', { name: /^Check answer/ }).click();
          await expect(page.locator('.feedback')).toBeVisible();
        }
        await shoot(page, name(screen));
      }
    });
