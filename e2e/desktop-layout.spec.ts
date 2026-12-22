import { test, expect, type Page } from './fixtures';
import { refinementFixture } from './refinement-fixture';
import { exercises, seeded } from '../src/practice/exercises';
import type { Session } from '../src/domain/models';

async function install(page: Page, fixture: ReturnType<typeof refinementFixture>) {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
  await page.evaluate(
    (f) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('kotoba');
        request.onsuccess = () => {
          const database = request.result;
          const names = ['words', 'packs', 'sessions', 'attempts', 'examples', 'settings'] as const;
          const tx = database.transaction([...names], 'readwrite');
          for (const name of names) {
            tx.objectStore(name).clear();
            const rows = name === 'settings' ? [f.settings] : f[name];
            for (const row of rows) tx.objectStore(name).put(row);
          }
          tx.oncomplete = () => {
            database.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    fixture,
  );
}
async function contained(page: Page) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
  ).toBeLessThanOrEqual(1);
}
async function centered(page: Page) {
  const main = (await page.locator('.main').boundingBox())!;
  const content = (await page.locator('.page-workspace').boundingBox())!;
  expect(Math.abs(content.x + content.width / 2 - main.x - main.width / 2)).toBeLessThan(2);
}

// A focused visual sample, plus geometry checks at all requested desktop sizes.
// Every fixture lives only in Playwright's isolated profile; audio is mocked by fixtures.ts.
test('desktop pages and every exercise retain readable desktop and mobile layouts', async ({
  page,
}, info) => {
  test.setTimeout(120000);
  const fixture = refinementFixture();
  fixture.words[0].japanese = '国際連合教育科学文化機関';
  fixture.words[0].meanings = [
    'United Nations Educational, Scientific and Cultural Organization with a deliberately long synthetic translation',
  ];
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await install(page, fixture);
  const viewports = [
    { width: 1280, height: 720 },
    { width: 1920, height: 1080 },
    { width: 2560, height: 1440 },
  ];
  const routes = ['', 'practice', 'vocabulary', 'packs', 'statistics', 'settings'];
  for (const [i, viewport] of viewports.entries()) {
    await page.setViewportSize(viewport);
    for (const route of routes) {
      await page.goto('/' + route);
      await expect(page.locator('.page-heading h1')).toBeVisible();
      await centered(page);
      await contained(page);
      if (i === 1 || (i === 0 && route === 'practice') || (i === 2 && route === 'packs'))
        await page.screenshot({
          path: info.outputPath(`${route || 'home'}-${viewport.width}.png`),
          fullPage: true,
        });
    }
  }
  await page.getByLabel('Theme', { exact: true }).selectOption('light');
  await page.goto('/vocabulary');
  await expect(page.locator('.word-link').first()).toBeVisible();
  await page.screenshot({ path: info.outputPath('vocabulary-light-2560.png') });
  await page.locator('.word-link').first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.screenshot({ path: info.outputPath('word-dialog-light.png') });
  await page.getByRole('button', { name: 'Close', exact: true }).click();

  for (const [i, exercise] of exercises.entries()) {
    const f = refinementFixture();
    f.settings.theme = i % 2 ? 'light' : 'dark';
    if (['matching', 'ja-en-type'].includes(exercise.id)) {
      f.words[0].japanese = fixture.words[0].japanese;
      f.words[0].meanings = fixture.words[0].meanings;
    }
    const target =
      exercise.id.startsWith('sentence') || exercise.id === 'context-meaning'
        ? f.words[2]
        : f.words[0];
    const q = exercise.generate(target, f.words, seeded(42), f.settings.config, 6, f.examples);
    const session: Session = {
      id: 'desktop-review',
      config: { ...f.settings.config, exercises: [exercise.id], adaptive: false, maxRetries: 0 },
      questions: [q],
      seed: 42,
      startedAt: target.createdAt,
      status: 'active',
      index: 0,
      resolved: [],
      hintedQuestionIds: [],
      planned: q.targets.length,
    };
    f.sessions = [session];
    await install(page, f);
    await page.setViewportSize(viewports[i % 3]);
    await page.goto('/practice?session=desktop-review');
    await expect(page.locator('.question-area')).toBeVisible();
    await expect(page.getByRole('list', { name: 'Group learning steps' })).toHaveCount(0);
    await centered(page);
    await contained(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator('.exercise-header')).toBeInViewport();
    await expect(page.getByRole('heading', { name: exercise.name, exact: true })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeHidden();
    await contained(page);
    await page.setViewportSize(viewports[i % 3]);
    // The desktop stage re-centers on the resize event after leaving the phone layout (D13).
    await expect(page.locator('.exercise-stage')).toHaveAttribute('style', /--stage-offset/);
    const prompt = page.locator('.question-prompt');
    // Measure once the resized layout has settled: two frames without movement.
    if (await prompt.count())
      await expect
        .poll(() =>
          prompt.evaluate(async (node) => {
            const top = () => node.getBoundingClientRect().top;
            const first = top();
            for (let i = 0; i < 2; i++) await new Promise((next) => requestAnimationFrame(next));
            return top() === first;
          }),
        )
        .toBe(true);
    const before = (await prompt.count()) ? await prompt.boundingBox() : null;
    if (exercise.render === 'matching') {
      const cards = page.locator('.match-card');
      const initial = await cards.first().boundingBox();
      // Short desktops use 82 px cards beneath Voice audio (D21, v0.14.8).
      expect(initial!.height).toBe(viewports[i % 3].height <= 780 ? 82 : 88);
      await page.locator('.japanese-card').first().click();
      expect(await cards.first().boundingBox()).toEqual(initial);
      await page.locator('.matching-board > div').nth(1).getByRole('button').first().click();
      expect(await cards.first().boundingBox()).toEqual(initial);
    } else if (exercise.render === 'typing') {
      await page.getByLabel('Your answer').fill('Synthetic incorrect answer');
      await page.getByRole('button', { name: 'Check answer', exact: true }).click();
      await expect(page.locator('.feedback')).toBeVisible();
    } else if (exercise.render === 'choice') {
      await page.locator('.answer-card').first().click();
      await expect(page.locator('.feedback')).toBeVisible();
    } else if (exercise.render === 'mental') {
      await page.getByRole('button', { name: 'Check answer', exact: true }).click();
      await expect(page.locator('.learning-meaning')).toBeVisible();
    }
    // Every exercise keeps its question in place after submission (v0.14.1).
    if (before) expect((await prompt.boundingBox())!.y).toBe(before.y);
    await page.screenshot({
      path: info.outputPath(`${exercise.id}-${viewports[i % 3].width}.png`),
      fullPage: true,
    });
  }
  // Guided discovery uses the same desktop stage, including long content on reveal.
  const guided = refinementFixture();
  guided.sessions = [];
  guided.attempts = [];
  guided.words.forEach((w) => {
    w.familiarity = undefined;
  });
  guided.words[0].japanese = fixture.words[0].japanese;
  await install(page, guided);
  await page.setViewportSize(viewports[0]);
  await page.goto('/packs/folders');
  await page.getByRole('button', { name: 'Start learning', exact: true }).first().click();
  await expect(page.getByRole('list', { name: 'Group learning steps' })).toBeVisible();
  // Pack and group context is one quiet, untruncated header line (D13); the title names the group.
  const headerDetails = page.locator('.exercise-header-details');
  await expect(headerDetails).toHaveText(/^.+ · \d+ \/ \d+ introduced · \d+ \/ \d+ in pack$/);
  await expect(headerDetails).not.toContainText('Group');
  expect(await headerDetails.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.locator('.learning-meaning')).toBeVisible();
  await centered(page);
  await contained(page);
  await page.screenshot({ path: info.outputPath('guided-1280.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await contained(page);
  await expect(page.locator('.sidebar')).toBeHidden();
  await page.screenshot({ path: info.outputPath('guided-mobile.png'), fullPage: true });
  await page.getByRole('button', { name: 'Save & exit', exact: true }).click();
  await page.goto('/settings?section=appearance');
  await page.getByLabel('Theme', { exact: true }).selectOption('light');
  await page.goto('/vocabulary');
  await expect(page.locator('.word-link').first()).toBeVisible();
  await contained(page);
  await page.screenshot({ path: info.outputPath('vocabulary-mobile-light.png'), fullPage: true });
  expect(errors).toEqual([]);
});
