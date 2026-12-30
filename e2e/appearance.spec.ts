import { expect, readTable, test } from './fixtures';
import {
  appearanceFixture,
  chosen,
  contained,
  open,
  root,
  seedAppearance,
  settings,
  ten,
  useDesign,
} from './appearance-fixture';
import { designNames, designs, type Design } from '../src/appearance/presets';
import type { Session } from '../src/domain/models';

// v0.18.0 (issue #27 phase 6): five designs over one application. Synthetic data only.
test('nobody’s appearance changes until they choose: Classic loads nothing of the designs', async ({
  page,
}) => {
  const loaded: string[] = [];
  page.on('request', (request) => loaded.push(request.url()));
  await seedAppearance(page);
  await open(page, '/');
  await expect(root(page)).toHaveAttribute('data-design', 'classic');
  await expect(page.locator('.home-overview .learning-hero')).toBeVisible();
  expect(
    await page.evaluate(() => [
      localStorage.getItem('kotoba.appearance'),
      document.documentElement.getAttribute('style'),
    ]),
  ).toEqual([null, null]);
  // The installed worker keeps the small files of every design for offline use; the page asks for none.
  const own = await page.evaluate(() =>
    performance.getEntriesByType('resource').map(({ name }) => name),
  );
  expect(
    own.filter((url) =>
      /DesignHome|SessionLog|\.woff2|(refined|cadence|paper|playback)-/.test(url),
    ),
  ).toEqual([]);
  expect(loaded.length).toBeGreaterThan(0);
  await open(page, settings);
  await expect(page.getByRole('button', { name: /^Classic/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});

test('a design is chosen, adjusted, kept over reloads and reset', async ({ page }) => {
  await seedAppearance(page);
  await open(page, settings);
  await page.getByRole('button', { name: /^Paper/ }).click();
  await expect(root(page)).toHaveAttribute('data-design', 'paper');
  await expect(root(page)).toHaveAttribute('data-theme', 'light');
  await expect(page.getByLabel('Theme', { exact: true })).toHaveValue('light');
  await page.getByLabel('Theme', { exact: true }).selectOption('oled');
  await expect(page.locator('body')).toHaveCSS('color', 'rgb(246, 245, 249)');
  await expect
    .poll(() => page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor))
    .toBe('rgb(0, 0, 0)');
  await expect(page.getByLabel(/^Background color/)).toBeDisabled();
  await page.getByLabel('Japanese font').selectOption('klee');
  await page.getByLabel(/^Study text/).fill('120');
  await page.getByLabel('Black cat on Home and results').uncheck();
  // Before the application starts, the first frame already has the chosen colors.
  await page.reload();
  await expect(root(page)).toHaveAttribute('data-design', 'paper');
  await expect(page.getByLabel(/^Study text/)).toHaveValue('120');
  // Every design keeps its own changes, and Classic none of them.
  await page.getByRole('button', { name: /^Classic/ }).click();
  await expect(root(page)).toHaveAttribute('data-theme', 'dark');
  expect(
    await page.evaluate(() => document.documentElement.getAttribute('style') || null),
  ).toBeNull();
  await page.getByRole('button', { name: /^Paper/ }).click();
  await expect(page.getByLabel('Japanese font')).toHaveValue('klee');
  await page.getByRole('button', { name: 'Reset Paper' }).click();
  await expect(page.getByLabel('Theme', { exact: true })).toHaveValue('light');
  await expect(page.getByLabel('Japanese font')).toHaveValue('mincho');
  await expect(page.getByLabel(/^Study text/)).toHaveValue('100');
  await expect(page.getByRole('button', { name: 'Reset Paper' })).toBeDisabled();
  // The library's own settings were never touched by any of it.
  const [saved] = await readTable<{ theme?: string }>(page, 'settings');
  expect(saved?.theme ?? 'dark').toBe('dark');
});

test('an unreadable accent is replaced for text and said so', async ({ page }) => {
  await useDesign(page, 'refined');
  await seedAppearance(page);
  await open(page, settings);
  await page.getByLabel('Accent color').fill('#1a1a22');
  await expect(page.getByText(/hard to read as text here/)).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.style.getPropertyValue('--accent')),
  ).toBe('#ffffff');
  await page.getByRole('button', { name: 'Lake' }).click();
  await expect(page.getByText(/hard to read as text here/)).toHaveCount(0);
});

test('switching the design keeps the exercise, the typed answer, the feedback and the place', async ({
  page,
  context,
}) => {
  await seedAppearance(page, { exercises: ten('ja-en-type') });
  await page.goto('/practice?session=active');
  await page.getByLabel('Your answer').fill('trans');
  // Another tab of this device chooses every design in turn while the answer is being typed.
  const other = await context.newPage();
  await open(other, settings);
  const session = async () =>
    (await readTable<Session>(page, 'sessions')).find(({ id }) => id === 'active')!;
  const before = await session();
  for (const design of [...chosen, 'classic'] as Design[]) {
    await other.getByRole('button', { name: new RegExp(`^${designNames[design][0]}`) }).click();
    await expect(root(page)).toHaveAttribute('data-design', design);
    await expect(page.getByLabel('Your answer')).toHaveValue('trans');
    await expect(page.locator('.exercise-count')).toHaveText('4 / 10');
    await expect(page).toHaveURL(/session=active/);
  }
  expect(await session()).toEqual(before);
  await page.bringToFront();
  await page.getByLabel('Your answer').fill('transfer');
  await page.getByRole('button', { name: /^Check answer/ }).click();
  await expect(page.locator('.feedback')).toContainText('Correct');
  for (const design of chosen) {
    await other.getByRole('button', { name: new RegExp(`^${designNames[design][0]}`) }).click();
    await expect(root(page)).toHaveAttribute('data-design', design);
    await expect(page.locator('.feedback')).toContainText('Correct');
  }
  // By way of Settings in this tab, the session waits exactly where it was.
  await open(page, settings);
  await page.getByRole('button', { name: /^Cadence/ }).click();
  await page.goBack();
  await expect(page.locator('.feedback')).toContainText('Correct');
  await page.getByRole('button', { name: /^Continue/ }).click();
  await expect(page.locator('.exercise-count')).toHaveText('5 / 10');
});

test('the accepted language looks different in every design while typing', async ({ page }) => {
  for (const design of designs) {
    await page.addInitScript(
      (value) => localStorage.setItem('kotoba.appearance', value),
      JSON.stringify({ design, changes: {} }),
    );
    const seen = new Set<string>();
    for (const [exercise, label] of [
      ['ja-en-type', 'Answer in English'],
      ['reading', 'Answer in kana'],
      ['sentence-completion', 'Answer in Japanese'],
    ] as const) {
      await seedAppearance(page, { exercises: ten(exercise) });
      await page.goto('/practice?session=active');
      const input = page.getByLabel('Your answer');
      await input.fill('a');
      await expect(page.getByText(label, { exact: true })).toBeVisible();
      seen.add(
        await input.evaluate((node) => {
          const style = getComputedStyle(node);
          return `${style.borderBottomColor} ${style.boxShadow}`;
        }),
      );
    }
    expect(seen.size, design).toBe(3);
  }
});

test('Playback’s log leaves out what the open question asks and is never shown in an exam', async ({
  page,
}) => {
  await useDesign(page, 'playback');
  await seedAppearance(page, { exercises: ten('ja-en-type') });
  await page.goto('/practice?session=active');
  const log = page.getByRole('complementary', { name: 'Session log' });
  await expect(log.getByRole('listitem')).toHaveCount(3);
  await expect(log).not.toContainText('乗り換え');
  await expect(page.locator('.session-tape i')).toHaveCount(10);
  await expect(page.locator('.session-tape i[data-state=missed]')).toHaveCount(1);
  await expect(
    page.getByRole('progressbar', { name: 'Type the meaning progress' }),
  ).toHaveAttribute('value', '4');
  await page.getByLabel('Your answer').fill('transfer');
  await page.getByRole('button', { name: /^Check answer/ }).click();
  await expect(log.getByRole('listitem')).toHaveCount(4);
  await expect(log.getByRole('listitem').first()).toContainText('乗り換え');
  // A question whose choices include practiced words hides their answers until it is answered.
  await seedAppearance(page, { exercises: ten('ja-en-choice') });
  await page.goto('/practice?session=active');
  await expect(page.locator('.answer-card')).toHaveCount(4);
  for (const choice of await page.locator('.answer-card').allInnerTexts())
    await expect(log).not.toContainText(
      choice
        .replace(/\s*\d$/, '')
        .replace(/^\d\s*/, '')
        .trim(),
    );
  // Exams keep both away.
  const fixture = appearanceFixture();
  const exam = fixture.make('active', ten('ja-en-type'), 10);
  Object.assign(exam.config, { mode: 'exam', feedbackMode: 'deferred', packActivity: undefined });
  fixture.sessions.push(exam);
  await seedAppearance(page, { fixture });
  await page.goto('/practice?session=active');
  await expect(page.locator('.question-area')).toBeVisible();
  await expect(log).toHaveCount(0);
  await expect(page.locator('.session-tape')).toHaveCount(0);
});

test('Playback shows the learner’s own sentences, or words when there are none', async ({
  page,
}) => {
  await useDesign(page, 'playback');
  const fixture = appearanceFixture();
  await seedAppearance(page, { fixture });
  await open(page, '/');
  await page.getByRole('button', { name: '改札の前で待ってるね。' }).click();
  await expect(page.locator('.playback-subtitle')).toContainText('改札の前で待ってるね。');
  await expect(page.locator('.playback-translation')).toHaveText(
    'I’ll wait in front of the ticket gate.',
  );
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const request = indexedDB.open('kotoba');
        request.onsuccess = () => {
          const tx = request.result.transaction('examples', 'readwrite');
          tx.objectStore('examples').clear();
          tx.oncomplete = () => (request.result.close(), resolve());
        };
      }),
  );
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Recent words' })).toBeVisible();
  await expect(page.locator('.playback-subtitle')).toContainText('終電');
});

test('a new library opens in every design', async ({ page }) => {
  for (const design of chosen) {
    await page.addInitScript(
      (value) => localStorage.setItem('kotoba.appearance', value),
      JSON.stringify({ design, changes: {} }),
    );
    await open(page, '/');
    await expect(root(page)).toHaveAttribute('data-design', design);
    await expect(page.getByRole('button', { name: 'Create pack' })).toBeVisible();
    await contained(page, design);
  }
});

test('Cadence continues with Enter from Home, never from a control', async ({ page }) => {
  await useDesign(page, 'cadence');
  await seedAppearance(page, { exercises: ten('ja-en-type') });
  await open(page, '/');
  await expect(page.locator('.cadence-term')).toBeVisible();
  await page.getByRole('button', { name: 'Next word' }).press('Enter');
  await expect(page).toHaveURL('/');
  await page.locator('body').click({ position: { x: 5, y: 500 } });
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/session=active/);
});

test('answer sounds are off by default, follow the result and stay out of exams', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const tones: number[] = [];
    Object.assign(window, { tones });
    const start = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (...args) {
      tones.push(this.frequency.value);
      return start.apply(this, args);
    };
  });
  const tones = () => page.evaluate(() => (window as unknown as { tones: number[] }).tones.length);
  const answer = async () => {
    await page.goto('/practice?session=active');
    await page.getByLabel('Your answer').fill('transfer');
    await page.getByRole('button', { name: /^(Check answer|Continue)/ }).click();
  };
  await seedAppearance(page, { exercises: ten('ja-en-type') });
  await answer();
  await expect(page.locator('.feedback')).toBeVisible();
  expect(await tones()).toBe(0);
  await open(page, settings);
  await page.getByLabel('Answer sounds').check();
  await seedAppearance(page, { exercises: ten('ja-en-type') });
  await answer();
  await expect(page.locator('.feedback')).toBeVisible();
  await expect.poll(tones).toBe(1);
  const fixture = appearanceFixture();
  const exam = fixture.make('active', ten('ja-en-type'), 10);
  exam.index = 3;
  Object.assign(exam.config, { mode: 'exam', feedbackMode: 'deferred', packActivity: undefined });
  fixture.sessions.push(exam);
  await seedAppearance(page, { fixture });
  await answer();
  await expect(page.locator('.exercise-count')).toHaveText('5 / 10');
  expect(await tones()).toBe(0);
});

test('an installed design opens offline with its typefaces', async ({ page, context }) => {
  await seedAppearance(page);
  await page.evaluate(async () => void (await navigator.serviceWorker.ready));
  await page.reload();
  await open(page, settings);
  await page.getByRole('button', { name: /^Paper/ }).click();
  await open(page, '/');
  await expect(page.locator('.paper-current .design-cat')).toBeVisible();
  const faces = () =>
    page.evaluate(async () => {
      await document.fonts.ready;
      return [...document.fonts]
        .filter(({ status }) => status === 'loaded')
        .map(({ family }) => family.replaceAll('"', ''));
    });
  await expect.poll(faces).toContain('Shippori Mincho');
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('.paper-current .design-cat')).toBeVisible();
  await expect.poll(faces).toContain('Shippori Mincho');
  await expect.poll(faces).toContain('Source Serif 4 Variable');
});

test('every design leads to every page and back from an exercise', async ({ page }) => {
  await seedAppearance(page, { exercises: ten('ja-en-type') });
  await open(page, settings);
  for (const design of designs) {
    await page.getByRole('button', { name: new RegExp(`^${designNames[design][0]}`) }).click();
    await expect(root(page)).toHaveAttribute('data-design', design);
    const menu = page.getByRole('navigation', { name: 'Main navigation' });
    for (const name of ['Home', 'Practice', 'Vocabulary', 'Packs', 'Statistics']) {
      await menu.getByRole('link', { name, exact: true }).click();
      await expect(page.locator('.main h1').first()).toHaveText(name);
    }
    await page.goto('/practice?session=active');
    await page.getByRole('button', { name: 'Save & exit' }).click();
    await expect(page.locator('.question-area')).toHaveCount(0);
    await expect(menu.getByRole('link', { name: 'Settings', exact: true })).toBeVisible();
    await menu.getByRole('link', { name: 'Settings', exact: true }).click();
    await expect(page.getByRole('button', { name: /^Classic/ })).toBeVisible();
  }
});
