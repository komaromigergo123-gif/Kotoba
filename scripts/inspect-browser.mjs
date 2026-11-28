import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
await mkdir('artifacts', { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 1100 } });
const page = await context.newPage();
page.on('dialog', (dialog) => dialog.accept());
const errors = [];
const consoleErrors = [];
const externalRequests = [];
await context.route('**/*', (route) => {
  if (new URL(route.request().url()).hostname === '127.0.0.1') return route.continue();
  externalRequests.push(route.request().url());
  return route.abort();
});
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => {
  if (m.type() === 'error') consoleErrors.push(m.text());
});
await page.goto('http://127.0.0.1:4173');
await page.getByRole('button', { name: 'Add starter collection', exact: true }).click();
await page.getByText('60 unpracticed', { exact: true }).waitFor();
const layouts = [];
const typography = [];
const viewports = [
  { width: 2560, height: 1440 },
  { width: 1920, height: 1080 },
  { width: 390, height: 844 },
];
async function capture(route, name) {
  await page.screenshot({
    path: `artifacts/${name}-${page.viewportSize().width}.png`,
    fullPage: true,
  });
  layouts.push({
    route,
    width: page.viewportSize().width,
    overflow: await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
  });
}
async function captureAll(route, name) {
  const previous = page.viewportSize();
  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    await capture(route, name);
  }
  await page.setViewportSize(previous);
}
for (const viewport of viewports) {
  await page.setViewportSize(viewport);
  for (const route of [
    '',
    'vocabulary',
    'packs',
    'sentences',
    'practice',
    'statistics',
    'history',
    'settings',
  ]) {
    await page.goto(`http://127.0.0.1:4173/${route}`);
    await page.locator('h1').waitFor();
    await capture(route, route || 'home');
  }
}
await page.setViewportSize({ width: 1440, height: 1100 });
await page.goto('http://127.0.0.1:4173/practice');
await page.locator('details.exercise-options > summary').click();
await page.locator('details.advanced-options > summary').click();
await page.locator('.config-exercise').first().waitFor();
for (const label of await page.locator('.config-exercise').all()) {
  await label
    .getByRole('checkbox')
    .setChecked((await label.locator('h3').textContent()) === 'Matching pairs');
}
await page.getByLabel('Question count').fill('6');
await page.getByLabel('Choose exercises adaptively').uncheck();
await page.getByRole('button', { name: 'Start practice', exact: true }).click();
await page
  .locator('.matching-board')
  .waitFor({ timeout: 5000 })
  .catch(async (error) => {
    await page.screenshot({ path: 'artifacts/inspection-blocked.png', fullPage: true });
    console.log(
      JSON.stringify({ errors, consoleErrors, text: await page.locator('main').innerText() }),
    );
    throw error;
  });
await captureAll('practice/matching', 'matching');
await page.setViewportSize({ width: 390, height: 844 });
await page.screenshot({ path: 'artifacts/matching-mobile.png', fullPage: true });
layouts.push({
  route: 'practice/active-matching',
  width: 390,
  overflow: await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
});
await page.locator('.japanese-card').first().click();
await page.locator('.matching-board>div').nth(1).locator('button').first().click();
await page.waitForFunction(() => document.querySelector('.match-card.matched, .incorrect-choice'));
await page.screenshot({ path: 'artifacts/feedback-mobile.png', fullPage: true });
await page.getByRole('button', { name: 'Exit', exact: true }).click();
await page.getByRole('heading', { name: 'Session results' }).waitFor();
await captureAll('practice/results', 'results');
await page.setViewportSize({ width: 1440, height: 1100 });
await page.getByRole('link', { name: 'Statistics', exact: true }).click();
await page.locator('.chart').first().waitFor();
await captureAll('statistics/checked-data', 'statistics-with-data');
await page.getByRole('link', { name: 'History', exact: true }).click();
await page.getByRole('button', { name: 'Review', exact: true }).waitFor();
await captureAll('history/checked-data', 'history-with-data');
await page.getByRole('link', { name: 'Settings', exact: true }).click();
await page.getByLabel('Theme', { exact: true }).selectOption('light');
await page.locator('html[data-theme=light]').waitFor();
await page.screenshot({ path: 'artifacts/settings-light.png', fullPage: true });
await page.reload();
await page.getByRole('heading', { name: 'Settings', exact: true }).waitFor();
await page.getByRole('link', { name: 'Home', exact: true }).click();
await page.getByRole('button', { name: 'Quick practice', exact: true }).waitFor();
await page.getByRole('link', { name: 'Sentences', exact: true }).click();
await page.getByRole('button', { name: 'Add optional contextual examples' }).click();
await page.locator('.sentence-card').first().waitFor();
await page.screenshot({ path: 'artifacts/sentences-authored-desktop.png', fullPage: true });
await page
  .locator('.sentence-card')
  .first()
  .getByRole('button', { name: 'Edit sentence', exact: true })
  .click();
await page.getByRole('button', { name: 'Preview questions', exact: true }).click();
await page.getByRole('heading', { name: 'Generated question preview' }).waitFor();
await page.screenshot({ path: 'artifacts/sentence-editor-preview.png', fullPage: true });
await page.getByRole('button', { name: 'Close', exact: true }).click();
await page.getByRole('link', { name: 'Practice', exact: true }).click();
await page.locator('details.exercise-options > summary').click();
await page.locator('details.advanced-options > summary').click();
await page.getByRole('button', { name: 'Recall assessment preset' }).click();
await page.screenshot({ path: 'artifacts/assessment-setup-desktop.png', fullPage: true });
await page.setViewportSize({ width: 390, height: 844 });
await page.screenshot({ path: 'artifacts/assessment-setup-mobile.png', fullPage: true });
layouts.push({
  route: 'assessment/setup',
  width: 390,
  overflow: await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
});
await page.getByLabel('Session type', { exact: true }).selectOption('practice');
for (const label of await page.locator('.config-exercise').all())
  await label
    .getByRole('checkbox')
    .setChecked((await label.locator('h3').textContent()) === 'Kanji reading');
await page.getByLabel('Choose exercises adaptively').uncheck();
await page.getByLabel('Question count', { exact: true }).fill('1');
await page.getByRole('button', { name: 'Start practice', exact: true }).click();
await page.getByLabel('Your answer').pressSequentially('hon');
await page.screenshot({ path: 'artifacts/japanese-input-mobile.png', fullPage: true });
layouts.push({
  route: 'practice/japanese-input',
  width: 390,
  overflow: await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
});
await page.getByLabel('Your answer').press('Enter');
await page.locator('.feedback').waitFor();
await page.screenshot({ path: 'artifacts/reading-feedback-mobile.png', fullPage: true });
await page.getByRole('button', { name: /See results/ }).click();
await page.goto('http://127.0.0.1:4173/practice');
await page.locator('details.exercise-options > summary').click();
await page.locator('details.advanced-options > summary').click();
await page.locator('.config-exercise').first().waitFor();
for (const label of await page.locator('.config-exercise').all())
  await label
    .getByRole('checkbox')
    .setChecked((await label.locator('h3').textContent()) === 'Mental recall');
await page.getByLabel('Choose exercises adaptively').uncheck();
await page.getByLabel('Question count', { exact: true }).fill('3');
await page.getByLabel('Maximum corrective retries per word').fill('0');
await page.getByRole('button', { name: 'Start practice', exact: true }).click();
for (let i = 0; i < 3; i++) {
  if (i === 0) await captureAll('practice/mental-hidden', 'mental-hidden');
  await page.getByRole('button', { name: /Reveal for self-assessment/ }).click();
  if (i === 0) await captureAll('practice/mental-revealed', 'mental-revealed');
  await page.getByRole('button', { name: i === 2 ? /Partially knew/ : /Knew it/ }).click();
}
await page.getByRole('heading', { name: 'Your answers', exact: true }).waitFor();
await captureAll('practice/mental-results', 'mental-results');
layouts.push({
  route: 'practice/mental-results',
  width: 390,
  overflow: await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
});

await page.goto('http://127.0.0.1:4173/practice');
await page.locator('details.exercise-options > summary').click();
await page.locator('details.advanced-options > summary').click();
for (const label of await page.locator('.config-exercise').all())
  await label
    .getByRole('checkbox')
    .setChecked((await label.locator('h3').textContent()) === 'Meaning in context');
await page.getByLabel('Choose exercises adaptively').uncheck();
await page.getByLabel('Question count', { exact: true }).fill('1');
await page.getByRole('button', { name: 'Start practice', exact: true }).click();
await page.locator('.question-prompt mark').first().waitFor();
await captureAll('practice/context', 'context-question');
await page.getByLabel('Your answer').fill('Synthetic inspection incorrect answer');
await page.getByRole('button', { name: 'Check answer', exact: true }).click();
await page.locator('.feedback').waitFor();
await captureAll('practice/context-feedback', 'context-feedback');
await page.getByRole('button', { name: /See results/ }).click();
await page.goto('http://127.0.0.1:4173/settings');
await page.getByLabel('Theme', { exact: true }).selectOption('dark');
await page.goto('http://127.0.0.1:4173/packs');
await page.getByRole('button', { name: 'Start learning', exact: true }).first().click();
await page.getByRole('button', { name: /Reveal word/ }).waitFor();
for (const viewport of viewports) {
  await page.setViewportSize(viewport);
  await capture('guided/discovery', 'guided-hidden');
}
await page.getByRole('button', { name: /Reveal word/ }).click();
await page.locator('.learning-meaning').waitFor();
for (const viewport of viewports) {
  await page.setViewportSize(viewport);
  await capture('guided/revealed', 'guided-revealed');
  const sizes = await page.evaluate(() =>
    Object.fromEntries(
      ['learning-reading', 'learning-meaning', 'learning-sentence', 'sentence-translation'].map(
        (name) => [
          name,
          parseFloat(getComputedStyle(document.querySelector('.recall-answer .' + name)).fontSize),
        ],
      ),
    ),
  );
  typography.push({ width: viewport.width, ...sizes });
  if (
    sizes['learning-reading'] < 24 ||
    sizes['learning-meaning'] < 24 ||
    sizes['learning-sentence'] < 20 ||
    sizes['sentence-translation'] < 16
  )
    throw new Error('Essential learning typography is too small: ' + JSON.stringify(sizes));
}
await page.goto('http://127.0.0.1:4173/packs');
await captureAll('packs/progress', 'packs-progress');
await page.goto('http://127.0.0.1:4173/vocabulary');
await page.getByRole('button', { name: 'Import', exact: true }).click();
await page.getByLabel('Vocabulary import file').setInputFiles({
  name: 'synthetic-inspection.csv',
  mimeType: 'text/csv',
  buffer: Buffer.from(
    'japanese,reading,meanings\n' + '\u5408\u56f3,\u3042\u3044\u305a,"[""signal""]"\n',
  ),
});
await page.locator('.import-preview').waitFor();
for (const viewport of viewports) {
  await page.setViewportSize(viewport);
  await capture('import/preview', 'import-preview');
}
await writeFile(
  'artifacts/browser-checks.json',
  JSON.stringify(
    { errors, consoleErrors, layouts, typography, externalRequests, externalNetworkBlocked: true },
    null,
    2,
  ),
);
console.log(
  JSON.stringify({
    errors,
    consoleErrors,
    layouts,
    typography,
    externalRequests,
    externalNetworkBlocked: true,
  }),
);
await browser.close();
