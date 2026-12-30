import { expect, test } from './fixtures';
import {
  appearanceFixture,
  chosen,
  contained,
  open,
  seedAppearance,
  settings,
  useDesign,
} from './appearance-fixture';

// Every page and exercise of every design fits (issue #27). Synthetic data only.
const routes = [
  '/',
  '/practice',
  '/vocabulary',
  '/packs',
  '/packs/pack-train',
  '/packs/pack-train/overview',
  '/packs/pack-train/session?session=finished',
  '/statistics',
  settings,
  '/settings?section=learning',
  '/settings?section=data',
  '/settings?section=account',
];
for (const design of chosen)
  for (const [width, height] of [
    [360, 640],
    [430, 932],
    [820, 1180],
    [1280, 720],
    [2560, 1440],
  ] as const)
    test(`${design} ${width}×${height}: every page fits, also with long words and the largest text`, async ({
      page,
    }) => {
      test.setTimeout(120_000);
      await page.setViewportSize({ width, height });
      await useDesign(page, design, {
        studySize: 130,
        textSize: width < 400 ? 115 : 130,
        cat: true,
      });
      await seedAppearance(page, { fixture: appearanceFixture({ long: true }) });
      for (const path of routes) {
        await open(page, path);
        await contained(page, path);
      }
      for (const exercise of [
        'ja-en-choice',
        'ja-en-type',
        'word-building',
        'matching',
        'mental',
      ] as const) {
        const fixture = appearanceFixture({ long: true });
        await seedAppearance(page, { exercises: [exercise], fixture });
        await page.goto('/practice?session=active');
        await expect(page.locator('.question-area')).toBeVisible();
        await contained(page, exercise);
        await expect(page.getByRole('button', { name: 'Save & exit' })).toBeInViewport();
        await expect(
          page.getByRole('button', { name: 'Finish session' }).filter({ visible: true }).first(),
        ).toBeInViewport();
      }
    });
