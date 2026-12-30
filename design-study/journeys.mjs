import { chromium, expect } from '@playwright/test';
import assert from 'node:assert/strict';
const browser = await chromium.launch({
  executablePath: process.env.KOTOBA_TEST_CHROMIUM || undefined,
});
const base = 'http://127.0.0.1:5260/';
const errors = [];
async function open(width, height) {
  const page = await browser.newPage({
    viewport: { width, height },
    hasTouch: width < 600,
    isMobile: width < 600,
  });
  page.setDefaultTimeout(5000);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (req) => {
    if (!req.url().startsWith(base) && !req.url().startsWith('data:')) errors.push(req.url());
  });
  return page;
}
for (const [width, height] of [
  [390, 844],
  [1280, 720],
]) {
  const page = await open(width, height);
  const mobile = width < 600;
  const button = (name) => page.getByRole('button', { name });
  const click = (name) => button(name).first().click();
  const key = (k) => page.keyboard.press(k);
  const next = () => click(/^Continue/);
  const field = page.locator('#response');
  const counter = async (n, total = 10) => {
    await expect(page.locator('.counter')).toHaveText(n + ' / ' + total);
    const bar = page.getByRole('progressbar', { name: 'Question position' });
    await expect(bar).toHaveAttribute('aria-valuenow', String(n));
    await expect(bar).toHaveAttribute('aria-valuemax', String(total));
  };
  for (const design of 'ABCD') {
    const route = (screen, kind = 'ja') =>
      page.goto(base + 'app.html?' + new URLSearchParams({ screen, design, kind }));
    await route('practice');
    await click('Start practice');
    await counter(1);
    await click(/^Reveal answer/);
    await click(/Already familiar/);
    await click(/^Reveal answer/);
    await click(/Knew it/);
    await counter(3);
    if (mobile) await page.locator('.choices button').first().click();
    else await key('1');
    // Whichever option was chosen, undo brings back the board and its counter.
    await expect(page.locator('.verdict')).toBeVisible();
    await click(/^Undo/);
    await counter(3);
    await page.locator('.choices button').filter({ hasText: 'departure' }).click();
    await next();
    await page.locator('.choices button').filter({ hasText: '乗り換え' }).click();
    await next();
    await counter(5);
    await expect(field).toHaveAccessibleName('Answer in English');
    await field.fill('wo');
    await click('Save and exit');
    await click(/Resume session/);
    await expect(field).toHaveValue('wo');
    await field.fill('work');
    await key('Enter');
    await expect(page.locator('.verdict')).toContainText('Correct');
    await next();
    await counter(6);
    await expect(field).toHaveAccessibleName('Answer in kana');
    await field.focus();
    await field.evaluate((input) =>
      input.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          isComposing: true,
          bubbles: true,
          cancelable: true,
        }),
      ),
    );
    await expect(field).toBeVisible();
    await field.pressSequentially('maniau');
    await expect(field).toHaveValue('まにあう');
    await key('Enter');
    await next();
    await counter(7);
    for (const character of '見送る')
      await page.locator('.tiles button').filter({ hasText: character }).first().click();
    await click(/Check answer/);
    await expect(page.locator('.verdict')).toContainText('Correct');
    await next();
    await counter(8);
    const matches = {
      忘れ物: 'lost property',
      終電: 'last train',
      改札: 'ticket gate',
      出発: 'departure',
      乗り換え: 'transfer',
      効く: 'work',
      間に合う: 'make it in time',
      見送る: 'see someone off',
      切符: 'ticket',
      明日: 'tomorrow',
    };
    for (let i = 0; i < 4; i++) {
      const left = page.locator('.pairBoard button[lang]:enabled').first();
      const label = await left.innerText();
      await left.click();
      await page
        .locator('.pairBoard')
        .getByRole('button', { name: matches[label], exact: true })
        .click();
    }
    await next();
    await counter(9);
    await field.fill('きっぷ');
    await key('Enter');
    await next();
    await counter(10);
    await page.locator('.choices button').filter({ hasText: '明日' }).click();
    await next();
    await expect(page.locator('.score')).toHaveText('100%');
    await click(/Exercise history/);
    await expect(page.locator('.records article')).toHaveCount(10);
    await route('exercise', 'meaning');
    await field.fill('platform');
    await key('Enter');
    await expect(page.locator('.verdict')).toContainText('Incorrect');
    await next();
    await counter(5, 11);
    await click(/^Undo/);
    await counter(4);
    await click(/^Reveal answer/);
    await next();
    await counter(5, 11);
    await click('Finish session');
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
    await click('Finish session');
    await page.getByRole('dialog').getByRole('button', { name: 'Finish session' }).click();
    await expect(page.locator('.score')).toBeVisible();
    await route('exercise', 'en');
    await expect(page.locator('.sense')).toContainText('medicine');
    await expect(page.locator('.sense')).toContainText('働く');
    await click(/^Reveal answer/);
    await click('Edit word');
    await page.getByLabel(/Prompt hint for/).fill('About medication');
    await click('Save changes');
    await click(/^Undo/);
    await expect(page.locator('.sense')).toContainText('About medication');
    await route('exercise', 'sentence');
    if (mobile) {
      await field.focus();
      await page.setViewportSize({ width, height: 430 });
      await expect(field).toBeInViewport({ ratio: 0.98 });
      await expect(button(/Check answer/)).toBeInViewport();
      await page.setViewportSize({ width, height });
    }
    await click(/^Reveal answer/);
    await click('Edit sentence');
    await expect(page.getByRole('dialog')).toBeVisible();
    await click('Cancel');
    await route('appearance');
    await click('OLED');
    await expect(page.locator('.app')).toHaveCSS('background-color', 'rgb(0, 0, 0)');
    await click('Moss');
    await page.getByLabel('Japanese', { exact: true }).selectOption('2');
    await page.getByLabel('Compact lists').click();
    await page.reload();
    await expect(page.getByLabel('Japanese', { exact: true })).toHaveValue('2');
    await click('Reset to defaults');
    await expect(page.getByLabel('Japanese', { exact: true })).toHaveValue(
      design === 'C' ? '1' : '0',
    );
    await route('library');
    await page.locator('input[type=search]').fill('やくそく');
    await expect(page.locator('.word')).toHaveCount(1);
    await click('Edit 約束');
    await click('Cancel');
    await route('packs');
    await click('Overview');
    await expect(page.locator('.word')).toHaveCount(10);
    await route('stats');
    await page.getByLabel('Period').selectOption('1');
    await click(/Exercise history/);
    assert.deepEqual(await page.evaluate(async () => await indexedDB.databases()), []);
    console.log('passed', width, design);
  }
  await page.close();
}
const page = await open(1440, 900);
await page.goto(base);
const frame = page.frameLocator('iframe');
await expect(frame.locator('h1')).toHaveText('Home');
await page.getByLabel('Toggle black cat').click();
await expect(frame.locator('.cat')).toHaveCount(1);
await page.getByLabel('Toggle black cat').click();
await expect(frame.locator('.cat')).toHaveCount(0);
await page.getByLabel('Try exercise').selectOption('reading');
await frame.locator('#response').fill('かい');
await page.getByTitle('Paper', { exact: true }).click();
await expect(frame.locator('#response')).toHaveValue('かい');
await page.getByTitle('390 × 844').click();
await expect(frame.locator('.phoneActions .responses')).toBeVisible();
await page.getByText('Current', { exact: true }).click();
await expect(page.locator('section img')).toBeVisible();
assert(
  await page
    .locator('section img')
    .evaluate((img) => img.decode().then(() => img.naturalWidth === 390)),
);
await page.getByTitle('Playback', { exact: true }).click();
await page.getByTitle('1440 × 900').click();
await expect(frame.locator('.deskActions .responses')).toBeVisible();
await expect(frame.locator('#response')).toHaveValue('かい');
await page.getByLabel('Screen', { exact: true }).selectOption('appearance');
await expect(frame.getByRole('heading', { name: 'Appearance' })).toBeVisible();
await frame.locator('input[type=color]').first().fill('#0c1820');
await expect(frame.getByRole('status')).toContainText('contrast');
await frame.locator('input[type=color]').last().fill('#ffeedd');
await expect(frame.locator('.app')).toHaveCSS('background-color', 'rgb(255, 238, 221)');
await page.getByLabel('Screen', { exact: true }).selectOption('exercise');
await expect(frame.locator('.counter')).toHaveText('4 / 10');
await page.setViewportSize({ width: 360, height: 800 });
await page.getByTitle('1440 × 900').click();
await expect(frame.locator('.phoneActions .responses')).toBeVisible();
assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
await page.close();
const round = await open(390, 844);
await round.addInitScript(() => sessionStorage.setItem('study26-A', '{"mode":"retired"}'));
await round.goto(base + 'app.html?screen=exercise&kind=reading');
await round.locator('#response').pressSequentially('kaisatsu');
await round.keyboard.press('Enter');
await expect(round.locator('.recovery')).toContainText('Recovered');
await round.getByRole('button', { name: /^Undo/ }).click();
await expect(round.locator('.recovery')).toContainText('2/3');
await round.getByRole('button', { name: 'Convert romaji to kana' }).click();
await round.locator('#response').fill('kaisatsu');
await round.keyboard.press('Enter');
await expect(round.locator('.verdict')).toContainText('Incorrect');
await round.goto(base + 'app.html?screen=practice');
await round.getByRole('button', { name: 'Clear all' }).click();
await round.getByText('Japanese → English', { exact: true }).click();
await round.getByRole('button', { name: '5', exact: true }).click();
await round.getByRole('button', { name: 'Start practice' }).click();
await round.getByRole('button', { name: /Reveal answer/ }).click();
await round.getByRole('button', { name: /Continue/ }).click();
for (const label of ['ticket gate', 'departure', 'transfer', 'work', 'last train']) {
  if (label === 'last train') await expect(round.locator('.task')).toContainText('Retry');
  await round.locator('.choices').getByText(label, { exact: true }).click();
  await round.getByRole('button', { name: /Continue/ }).click();
}
await expect(round.locator('.score')).toHaveText('83%');
await browser.close();
assert.deepEqual(errors, []);
console.log('comparison passed');
