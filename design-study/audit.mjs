// Run while the isolated comparison is listening. --capture refreshes curated stills.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const capture = process.argv.includes('--capture');
const root = fileURLToPath(new URL('.', import.meta.url));
const shots = root + 'public/gallery/';
const scratch = root + '../artifacts/review/';
mkdirSync(scratch, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.KOTOBA_TEST_CHROMIUM || undefined,
});
const problems = [];
let screens = 0;
const views = [
  'home',
  'packs',
  'overview',
  'practice',
  'intro',
  'flash',
  'ja',
  'en',
  'meaning',
  'reading',
  'build',
  'match',
  'sentence',
  'choice',
  'correct',
  'incorrect',
  'results',
  'appearance',
  'library',
  'edit',
  'stats',
  'history',
];
const sizes = [
  [360, 800],
  [390, 844],
  [412, 915],
  [1280, 720],
  [1440, 900],
  [2560, 1440],
];
for (const [width, height] of sizes) {
  const mobile = width <= 412;
  const save = width === 390 || width === 1440;
  const page = await browser.newPage({
    viewport: { width, height },
    hasTouch: mobile,
    isMobile: mobile,
    reducedMotion: 'reduce',
  });
  page.setDefaultTimeout(5000);
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('response', (r) => {
    if (r.status() >= 400 || !r.url().startsWith('http://127.0.0.1:5260')) problems.push(r.url());
  });
  for (const design of 'ABCD') {
    for (const opposite of save ? [false, true] : [false]) {
      const side = mobile ? 'phone' : 'desktop';
      await page.goto('http://127.0.0.1:5260/app.html?screen=appearance&design=' + design);
      if (opposite)
        await page
          .getByRole('button', { name: design === 'C' ? 'Dark' : 'Light', exact: true })
          .click();
      const points = [];
      for (const [index, name] of views.entries()) {
        const screen = index >= 4 && index <= 13 ? 'exercise' : name;
        await page.evaluate(
          async (change) => {
            window.postMessage({ change }, location.origin);
            await new Promise((resolve) => setTimeout(resolve, 10));
            await new Promise((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(resolve)),
            );
            await document.fonts.ready;
          },
          { design, screen, kind: screen === 'exercise' ? name : 'ja' },
        );
        await page
          .locator(
            screen === 'edit'
              ? 'dialog[open]'
              : ['exercise', 'correct', 'incorrect'].includes(screen)
                ? '.session'
                : '.page.' + screen,
          )
          .waitFor();
        const check = await page.evaluate(() => {
          const errors = new Set();
          const rect = (e) => e.getBoundingClientRect();
          const visible = (el) => el && el.getClientRects().length && el.clientWidth;
          const target = (el) =>
            el.getAttribute('aria-label') || el.innerText?.trim().slice(0, 32) || el.tagName;
          for (const el of document.querySelectorAll(
            'main, .scroll, dialog, .navigation, .wrap, .word, .stage, button, .checks, .settings, .choices, .definition, .sample, .fields',
          )) {
            if (!visible(el)) continue;
            if (el.scrollWidth > el.clientWidth + 3) errors.add('wide ' + target(el));
            if (el.matches('button')) {
              if (rect(el).height < 43.9 || rect(el).width < 43.9)
                errors.add('small ' + target(el));
              if (!el.innerText && !el.getAttribute('aria-label')) errors.add('unnamed');
            }
          }
          const find = (s) => document.querySelector(s);
          const word = find('.glyph'),
            response = find('.response');
          const footer = find('.responses');
          if (visible(footer)) {
            const scroller = rect(find('.scroll'));
            const primary = footer.querySelector('.primary');
            if (
              innerWidth <= 600 &&
              (rect(footer).bottom > innerHeight + 1 || rect(footer).top < scroller.bottom - 1)
            )
              errors.add('covered footer');
            if (primary && rect(primary).bottom > innerHeight + 1) errors.add('primary below fold');
            if (response && rect(response).bottom > scroller.bottom + 1 && !find('.feedback'))
              errors.add('response below fold');
            if (find('.deskActions .responses') && rect(footer).top < rect(response).bottom - 1)
              errors.add('actions before answer');
            if (
              find('.counter').textContent !== '4 / 10' ||
              find('[role=progressbar]').getAttribute('aria-valuenow') !== '4'
            )
              errors.add('progress');
          }
          return {
            errors: [...errors],
            center: word ? rect(word).y + rect(word).height / 2 : null,
            response: response && rect(response).y,
          };
        });
        if (check.errors.length) problems.push([width, design, name, opposite, check.errors]);
        if (['meaning', 'reading', 'ja', 'correct', 'incorrect'].includes(name))
          points.push([name, check.center, check.response]);
        if (save && capture)
          await page.screenshot({
            path: (opposite ? scratch : shots) + side + '-' + design + '-' + name + '.jpg',
            type: 'jpeg',
            quality: 90,
            caret: 'hide',
            animations: 'disabled',
          });
        screens++;
      }
      for (const i of [1, 2]) {
        const values = points.map((a) => a[i]);
        if (Math.max(...values) - Math.min(...values) > 8)
          problems.push([width, design, 'movement', points]);
      }
      if (width === 390 && !opposite) console.log(design, JSON.stringify(points));
    }
  }
  console.log(width, screens);
  await page.close();
}
await browser.close();
console.log('Views', screens, 'problems', problems.length);
if (problems.length) {
  console.log(JSON.stringify(problems));
  process.exitCode = 1;
}
