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
await page.getByText('60 still to discover', { exact: true }).waitFor();
const layouts = [];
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
  await page.screenshot({ path: `artifacts/${route || 'home'}-desktop.png`, fullPage: true });
  layouts.push({
    route,
    width: 1440,
    overflow: await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
  });
}
await page.setViewportSize({ width: 390, height: 844 });
for (const route of ['', 'vocabulary', 'sentences', 'practice', 'statistics', 'settings']) {
  await page.goto(`http://127.0.0.1:4173/${route}`);
  await page.locator('h1').waitFor();
  await page.screenshot({ path: `artifacts/${route || 'home'}-mobile.png`, fullPage: true });
  layouts.push({
    route,
    width: 390,
    overflow: await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
  });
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
await page.screenshot({ path: 'artifacts/matching-desktop.png', fullPage: true });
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
await page.getByRole('heading', { name: 'A little more Japanese. All yours.' }).waitFor();
await page.screenshot({ path: 'artifacts/results-mobile.png', fullPage: true });
await page.setViewportSize({ width: 1440, height: 1100 });
await page.getByRole('link', { name: 'Statistics', exact: true }).click();
await page.locator('.chart').first().waitFor();
await page.screenshot({ path: 'artifacts/statistics-with-data.png', fullPage: true });
await page.getByRole('link', { name: 'History', exact: true }).click();
await page.getByRole('button', { name: 'Review', exact: true }).waitFor();
await page.screenshot({ path: 'artifacts/history-with-data.png', fullPage: true });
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
  await page.getByRole('button', { name: /Reveal for self-assessment/ }).click();
  await page.getByRole('button', { name: i === 2 ? /Partially knew/ : /Knew it/ }).click();
}
await page.getByRole('heading', { name: 'Your answers', exact: true }).waitFor();
await page.screenshot({ path: 'artifacts/mental-results-mobile.png', fullPage: true });
layouts.push({
  route: 'practice/mental-results',
  width: 390,
  overflow: await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
});
await writeFile(
  'artifacts/browser-checks.json',
  JSON.stringify(
    { errors, consoleErrors, layouts, externalRequests, externalNetworkBlocked: true },
    null,
    2,
  ),
);
console.log(
  JSON.stringify({
    errors,
    consoleErrors,
    layouts,
    externalRequests,
    externalNetworkBlocked: true,
  }),
);
await browser.close();
