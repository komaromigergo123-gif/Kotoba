import {
  test,
  confirmDialog,
  expect,
  openMore,
  chromium,
  mockAudio,
  type Page,
  testOrigin,
} from './fixtures';
import { refinementFixture } from './refinement-fixture';
import { registry, seeded } from '../src/practice/exercises';
import { defaultConfig, exerciseIds, type ExerciseId, type Session } from '../src/domain/models';

async function seed(page: Page, exercise?: ExerciseId, long = false, kanaOnly = false, limit = 4) {
  const f = refinementFixture();
  if (long) {
    f.words[0].japanese = '日本語の語彙'.repeat(12);
    f.words[0].reading = 'にほんごのごい'.repeat(12);
    f.words[0].meanings = ['A long authored meaning ' + 'vocabulary'.repeat(35)];
    f.examples.push({
      id: 'long-example',
      japanese: '日本語の長い例文です。'.repeat(15),
      translation: 'An authored long sentence. '.repeat(20),
      vocabularyIds: [f.words[0].id],
      segments: [],
    });
  }
  if (kanaOnly) f.words[0].japanese = f.words[0].reading;
  f.words[0].notes = 'Game-context vocabulary; original practice sentence. Noun.';
  if (exercise) {
    const config = {
      ...defaultConfig,
      adaptive: false,
      exercises: [exercise],
      count: 2,
      maxRetries: 0,
    };
    const target = registry[exercise].eligible(f.words[0], f.words, f.examples)
      ? f.words[0]
      : f.words.find((w) => registry[exercise].eligible(w, f.words, f.examples))!;
    const q = registry[exercise].generate(
      target,
      f.words.filter((w) => !w.archived),
      seeded(2),
      config,
      limit,
      f.examples,
    );
    q.phase = 'initial';
    q.example ??= f.examples.find((e) => e.vocabularyIds.includes(f.words[0].id));
    const q2 =
      exercise === 'mental'
        ? registry[exercise].generate(
            f.words[1],
            f.words.filter((w) => !w.archived),
            seeded(3),
            config,
            4,
            f.examples,
          )
        : q;
    q2.phase = 'initial';
    f.sessions.push({
      id: 'synthetic-release',
      config,
      questions: exercise === 'mental' ? [q, q2] : [q],
      index: 0,
      status: 'active',
      seed: 2,
      resolved: [],
      hintedQuestionIds: [],
      planned: exercise === 'mental' ? 2 : q.targets.length,
      startedAt: f.words[0].createdAt,
    });
  }
  await page.goto('/');
  await page.getByRole('heading', { name: 'Home', exact: true }).waitFor();
  await page.evaluate(
    (f) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('kotoba');
        open.onsuccess = () => {
          const db = open.result,
            tx = db.transaction(
              ['words', 'packs', 'examples', 'sessions', 'attempts', 'settings'],
              'readwrite',
            );
          for (const name of ['words', 'packs', 'examples', 'sessions', 'attempts'] as const)
            for (const row of f[name]) tx.objectStore(name).put(row);
          tx.objectStore('settings').put(f.settings);
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    f,
  );
  await page.reload();
  return f;
}
async function rows<T>(page: Page, table: string): Promise<T[]> {
  return page.evaluate(
    (table) =>
      new Promise<T[]>((resolve, reject) => {
        const open = indexedDB.open('kotoba');
        open.onsuccess = () => {
          const db = open.result,
            tx = db.transaction(table),
            get = tx.objectStore(table).getAll();
          get.onsuccess = () => resolve(get.result);
          tx.oncomplete = () => db.close();
          tx.onerror = () => reject(tx.error);
        };
      }),
    table,
  );
}
async function noOverflow(page: Page, except?: string) {
  if (except) await page.addStyleTag({ content: `${except} { display: none !important; }` });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
  ).toBeLessThanOrEqual(1);
}
test.beforeEach(async ({ page }) => {
  await page.route('https://*.supabase.co/**', (r) => r.abort());
});
test('examples belong to vocabulary and old routes redirect without losing history', async ({
  page,
}) => {
  await seed(page);
  const before = await rows(page, 'attempts');
  await page.goto('/sentences');
  await expect(page.getByRole('heading', { name: 'Vocabulary', exact: true })).toBeVisible();
  await page.locator('.word-link').first().click();
  await page.getByRole('button', { name: 'Add sentence', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Add sentence' });
  await editor.getByLabel('Japanese sentence', { exact: true }).fill('自然な例文です。');
  await editor
    .getByLabel('English translation', { exact: true })
    .fill('This is a natural example.');
  await expect(editor.getByRole('switch', { name: 'Fill in the blank' })).toHaveAttribute(
    'aria-checked',
    'false',
  );
  await editor.getByRole('button', { name: 'Save sentence', exact: true }).click();
  // The saved sentence is shown with its readings (D22): matched around them.
  await expect(
    page
      .locator('.word-examples .sentence-text')
      .filter({ hasText: /^自然[ぁ-ゟ]*な例文[ぁ-ゟ]*です。$/ }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.goto('/history');
  await expect(page.getByRole('heading', { name: 'Statistics', exact: true })).toBeVisible();
  await expect(page.getByRole('navigation').getByRole('link')).toHaveCount(6);
  expect(await rows(page, 'attempts')).toEqual(before);
});
test('shared example removal preserves other associations and historical evidence', async ({
  page,
}) => {
  const fixture = await seed(page);
  const shared = {
    id: 'synthetic-shared-example',
    japanese: '共有の例文です。',
    translation: 'This is a shared example.',
    vocabularyIds: [fixture.words[0].id, fixture.words[1].id],
    segments: [],
  };
  await page.evaluate(
    (shared) =>
      new Promise<void>((resolve) => {
        const open = indexedDB.open('kotoba');
        open.onsuccess = () => {
          const db = open.result,
            tx = db.transaction('examples', 'readwrite');
          tx.objectStore('examples').put(shared);
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
        };
      }),
    shared,
  );
  const before = await rows(page, 'attempts');
  await page.goto('/vocabulary');
  await page.locator('.word-link').filter({ hasText: fixture.words[0].japanese }).click();
  // v0.16.7: a shared sentence is removed from this word in its sentence editor.
  await page.getByRole('button', { name: 'Edit sentence', exact: true }).click();
  await page.getByRole('button', { name: 'Remove sentence', exact: true }).click();
  await confirmDialog(page, 'Remove sentence');
  await expect
    .poll(
      async () =>
        (await rows<typeof shared>(page, 'examples')).find((e) => e.id === shared.id)
          ?.vocabularyIds,
    )
    .toEqual([fixture.words[1].id]);
  expect(await rows(page, 'attempts')).toEqual(before);
});
for (const width of [360, 390, 412, 430])
  test(`Android ${width}px immersive learning wraps, resizes, saves and resumes`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { bottom: 24 } });
    await seed(page, 'mental', true);
    await page.getByRole('link', { name: 'Resume practice', exact: true }).click();
    await expect(page.getByRole('navigation')).toBeHidden();
    await page.getByRole('button', { name: 'Check answer', exact: true }).click();
    await noOverflow(page);
    await page.getByRole('button', { name: /Mark .* as difficult/ }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'No', exact: true }).click();
    await page.getByRole('button', { name: /^Did not know/ }).click();
    await page.getByRole('button', { name: 'Check answer', exact: true }).click();
    await page.getByRole('button', { name: 'Save & exit', exact: true }).click();
    await expect(page.getByRole('navigation')).toBeVisible();
    // One row since v0.17.0: Statistics and Settings are behind More.
    await expect(page.locator('.sidebar nav > :is(a, button)')).toHaveCount(5);
    await page.getByRole('link', { name: 'Resume practice', exact: true }).click();
    await page.reload();
    await noOverflow(page);
    const saved = (await rows<Session>(page, 'sessions')).find(
      (s) => s.id === 'synthetic-release',
    )!;
    expect(saved.status).toBe('active');
    expect(saved.index).toBe(1);
    expect(saved.mentalRevealedIds).toContain(saved.questions[1].id);
    await page.setViewportSize({ width, height: 430 });
    await noOverflow(page);
    await page.setViewportSize({ width, height: 844 });
    await page.getByRole('button', { name: 'Save & exit', exact: true }).click();
    await openMore(page, 'Statistics');
    // The v0.12.0 statistics redesign replaced the "manually marked · counted once" summary
    // with per-word labels; the manually marked word must still appear exactly once.
    // v0.16.0: the list opens on demand from the count.
    await page
      .locator('.difficult-statistics')
      .getByRole('button', { name: /^View list/ })
      .click();
    // Combined: each word once, whatever its packs.
    const combined = page.getByRole('dialog').getByRole('radio', { name: 'Combined' });
    if (await combined.count()) await combined.check();
    await expect(
      page
        .getByRole('dialog', { name: 'Difficult words' })
        .locator('.difficult-list > li')
        .filter({ hasText: 'Marked difficult' }),
    ).toHaveCount(1);
    await page.keyboard.press('Escape');
    if (width === 390)
      await page.screenshot({ path: 'artifacts/v060-statistics-390.png', fullPage: true });
    await noOverflow(page);
    expect(errors).toEqual([]);
  });
test('A23: Statistics difficult-word rows wrap long unbroken meanings at 360px', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 844 });
  await seed(page, undefined, true);
  await page.evaluate(
    (id) =>
      new Promise<void>((resolve) => {
        const open = indexedDB.open('kotoba');
        open.onsuccess = () => {
          const tx = open.result.transaction('words', 'readwrite');
          const store = tx.objectStore('words');
          store.get(id).onsuccess = (e) =>
            store.put({ ...(e.target as IDBRequest).result, manuallyDifficult: true });
          tx.oncomplete = () => {
            open.result.close();
            resolve();
          };
        };
      }),
    refinementFixture().words[0].id,
  );
  await page.goto('/statistics');
  await page
    .locator('.difficult-statistics')
    .getByRole('button', { name: /^View list/ })
    .click();
  const row = page
    .getByRole('dialog', { name: 'Difficult words' })
    .locator('.difficult-list > li')
    .first();
  await expect(row).toBeVisible();
  await noOverflow(page);
  // The difficulty action stays whole and inside the row.
  const rowBox = (await row.boundingBox())!;
  const action = (await row.locator('.difficulty-toggle').boundingBox())!;
  expect(action.x + action.width).toBeLessThanOrEqual(rowBox.x + rowBox.width + 1);
  expect(action.width).toBeGreaterThanOrEqual(44);
});
test('typed, choice and matching exercises remain usable at Android width', async ({ browser }) => {
  for (const exercise of ['ja-en-type', 'ja-en-choice', 'matching'] as const) {
    const context = await browser.newContext({
      viewport: { width: 360, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    await mockAudio(context);
    const page = await context.newPage();
    await page.route('https://*.supabase.co/**', (r) => r.abort());
    await seed(page, exercise, true);
    await page.getByRole('link', { name: 'Resume practice', exact: true }).click();
    await expect(page.getByRole('navigation')).toBeHidden();
    if (exercise === 'ja-en-type') {
      await page.getByLabel('Your answer', { exact: true }).fill('synthetic incorrect answer');
      await page.setViewportSize({ width: 360, height: 430 });
      await page.getByRole('button', { name: /Check answer/ }).click();
      await expect(page.locator('.feedback')).toBeVisible();
      await page.setViewportSize({ width: 360, height: 844 });
    }
    await noOverflow(page);
    await context.close();
  }
});
test('installed standalone practice exits to normal navigation at target widths', async ({}, info) => {
  const context = await chromium.launchPersistentContext(info.outputPath('synthetic-pwa'), {
    ...info.project.use.launchOptions,
    channel: info.project.use.channel,
    args: ['--mute-audio'],
    headless: true,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  try {
    await mockAudio(context);
    await context.route('https://*.supabase.co/**', (r) => r.abort());
    const page = context.pages()[0];
    await seed(page, 'mental');
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
    const cdp = await context.browser()!.newBrowserCDPSession();
    await cdp.send('PWA.install', {
      manifestId: `${testOrigin}/`,
      installUrlOrBundleUrl: `${testOrigin}/`,
    });
    const newPage = context.waitForEvent('page');
    await cdp.send('PWA.launch', { manifestId: `${testOrigin}/` });
    const app = await newPage;
    for (const width of [360, 390, 412, 430]) {
      await app.setViewportSize({ width, height: 844 });
      await app.getByRole('link', { name: 'Resume practice', exact: true }).click();
      await expect(app.getByRole('navigation')).toBeHidden();
      await noOverflow(app);
      if (width === 390)
        await app.screenshot({ path: 'artifacts/v060-active-390.png', fullPage: true });
      await app.getByRole('button', { name: 'Save & exit', exact: true }).click();
      await expect(app.getByRole('navigation')).toBeVisible();
    }
  } finally {
    await context.close();
  }
});

for (const long of [false, true])
  for (const width of [360, 390, 412, 430, 1440])
    test(
      'matching geometry stays stable at ' + width + 'px' + (long ? ' with long text' : ''),
      async ({ page }, info) => {
        await page.setViewportSize({ width, height: 900 });
        const f = await seed(page, 'matching', long, false, 6);
        const q = f.sessions.find((s) => s.id === 'synthetic-release')!.questions[0];
        expect(q.targets).toHaveLength(6);
        await page.getByRole('link', { name: 'Resume practice', exact: true }).click();
        const left = page.locator('.japanese-card');
        const right = page.locator('.matching-board > div').nth(1).locator('.match-card');
        const boxes = () =>
          page.locator('.match-card').evaluateAll((cards) =>
            cards.map((card) => {
              const { x, y, width, height } = card.getBoundingClientRect();
              return { x, y: y + scrollY, width, height };
            }),
          );
        await expect(left).toHaveCount(6);
        const before = await boxes();
        await page.screenshot({ path: info.outputPath('before-match.png'), fullPage: true });
        await left.first().click();
        expect(await boxes()).toEqual(before);
        await right.nth(q.choices.findIndex((c) => c.id === q.targets[0].id)).click();
        await expect(left.first()).toHaveClass(/matched/);
        await page.screenshot({ path: info.outputPath('after-match.png'), fullPage: true });
        const after = await boxes();
        expect(after).toEqual(before);
        await expect(page.getByRole('button', { name: 'Edit word', exact: true })).toHaveCount(0);
        for (const word of await left.locator('[lang="ja"]').all()) {
          const text = await word.evaluate((el) => {
            const range = document.createRange();
            range.selectNodeContents(el);
            return {
              height: range.getBoundingClientRect().height,
              line: parseFloat(getComputedStyle(el).lineHeight),
            };
          });
          expect(text.height).toBeLessThanOrEqual(text.line + 1);
        }
        if (width < 600)
          expect(before[5].y + before[5].height - before[0].y).toBeLessThanOrEqual(480);
        await page.getByRole('button', { name: /Undo/ }).click();
        await expect(left.first()).not.toHaveClass(/matched/);
        expect(await boxes()).toEqual(before);
        await expect(page.getByRole('button', { name: 'Skip a pair', exact: true })).toBeHidden();
        await page.getByRole('button', { name: 'Reveal answer', exact: true }).click();
        await expect(left.first()).toBeDisabled();
        // The reveal's feedback may lift the board as a whole to fit the screen (D26), which both
        // v0.16.9 and this version do; its cards keep their size and places within it.
        const placed = (list: Awaited<ReturnType<typeof boxes>>) =>
          list.map((box) => ({ ...box, y: box.y - list[0].y }));
        const revealed = await boxes();
        expect(placed(revealed)).toEqual(placed(before));
        expect(revealed[0].y).toBeLessThanOrEqual(before[0].y);
        if (long) {
          const scroll = await left
            .first()
            .locator('[lang="ja"]')
            .evaluate((el) => {
              el.scrollLeft = el.scrollWidth;
              return { offset: el.scrollLeft, excess: el.scrollWidth - el.clientWidth };
            });
          expect(scroll.excess).toBeGreaterThan(0);
          expect(scroll.offset).toBeGreaterThan(0);
          const meaning = right
            .nth(q.choices.findIndex((c) => c.id === q.targets[0].id))
            .locator('.match-meaning');
          expect(
            await meaning.evaluate((el) => {
              el.scrollTop = el.scrollHeight;
              return el.scrollTop;
            }),
          ).toBeGreaterThan(0);
        }
        await noOverflow(page);
      },
    );

for (const width of [360, 390, 430, 1440])
  test(
    'v0.6.2 compact matching at ' + width + 'px keeps written forms and touch completion',
    async ({ page }, info) => {
      await page.setViewportSize({ width, height: 900 });
      await seed(page, 'matching', false, width === 390);
      await page.getByRole('link', { name: 'Resume practice', exact: true }).click();
      const session = (await rows<Session>(page, 'sessions')).find(
        (s) => s.id === 'synthetic-release',
      )!;
      const q = session.questions[0];
      const left = page.locator('.japanese-card');
      const right = page.locator('.matching-board > div').nth(1).locator('button');
      await expect(page.locator('.practice-active .keyboard-note')).toHaveCount(0);
      if (width === 1440) await expect(left.first().locator('kbd')).toHaveText('1');
      else await expect(page.locator('.matching-board kbd:visible')).toHaveCount(0);
      for (let i = 0; i < q.targets.length; i++) {
        await expect(left.nth(i).locator('[lang="ja"]')).toHaveText(q.targets[i].japanese);
        await expect(left.nth(i).locator('small')).toHaveCount(0);
      }
      if (width < 600) {
        const metrics = await right.first().evaluate((el) => ({
          font: parseFloat(getComputedStyle(el).fontSize),
          height: el.getBoundingClientRect().height,
        }));
        expect(metrics.font).toBeGreaterThanOrEqual(16);
        expect(metrics.height).toBeGreaterThanOrEqual(44);
        expect(metrics.height).toBeLessThan(70);
      }
      await noOverflow(page);
      await page.screenshot({
        path: info.outputPath('matching-' + width + '.png'),
        fullPage: true,
      });
      for (let i = 0; i < q.targets.length; i++) {
        await left.nth(i).click();
        await right.nth(q.choices.findIndex((c) => c.id === q.targets[i].id)).click();
        await expect(left.nth(i).locator('[lang="ja"]')).toHaveText(q.targets[i].japanese);
      }
      // The completed board keeps its written forms beside one compact result (v0.14.1).
      const done = page.locator('.matching-complete');
      await expect(done).toHaveText(/All pairs matched/);
      await noOverflow(page);
      await page.screenshot({
        path: info.outputPath('matching-complete-' + width + '.png'),
        fullPage: true,
      });
      // Continue sits in the action footer on phones (v0.14.11).
      await page.getByRole('button', { name: /^Continue/ }).click();
      await expect(
        page.getByRole('heading', { name: 'Session results', exact: true }),
      ).toBeVisible();
      await noOverflow(page);
    },
  );

for (const exercise of exerciseIds)
  test(
    'v0.6.2 mobile ' + exercise + ' has no hint actions or keyboard badges',
    async ({ page }, info) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await seed(page, exercise);
      await page.getByRole('link', { name: 'Resume practice', exact: true }).click();
      await expect(page.getByRole('button', { name: 'Hint', exact: true })).toHaveCount(0);
      await expect(page.locator('.hint')).toHaveCount(0);
      await expect(page.locator('.question-area')).not.toContainText(
        'Game-context vocabulary; original practice sentence.',
      );
      await expect(
        page.locator('kbd:visible, .key-hint:visible, .keyboard-note:visible'),
      ).toHaveCount(0);
      // Ordinary sessions replace retired Japanese-typing (en-ja-type) questions on resume.
      const current = async () =>
        (await rows<Session>(page, 'sessions')).find((s) => s.id === 'synthetic-release')!
          .questions[0];
      await expect.poll(async () => (await current()).exercise).not.toBe('en-ja-type');
      const question = await current();
      if (exercise === 'mental')
        await page.getByRole('button', { name: 'Check answer', exact: true }).click();
      else if (registry[question.exercise].render === 'typing') {
        await page.getByLabel('Your answer').fill(question.expected[0]);
        await page.getByRole('button', { name: 'Check answer', exact: true }).click();
      }
      await expect(
        page.locator('kbd:visible, .key-hint:visible, .keyboard-note:visible'),
      ).toHaveCount(0);
      await expect(page.locator('.question-area')).not.toContainText(
        'Game-context vocabulary; original practice sentence.',
      );
      if (exercise === 'mental' || exercise === 'ja-en-type')
        await page.screenshot({
          path: info.outputPath('mobile-feedback-' + exercise + '.png'),
          fullPage: true,
        });
      await noOverflow(page);
    },
  );

test('v0.6.2 landscape phone hides keyboard badges before and after feedback', async ({
  browser,
}) => {
  const context = await browser.newContext({
    viewport: { width: 844, height: 390 },
    isMobile: true,
    hasTouch: true,
  });
  await mockAudio(context);
  const page = await context.newPage();
  try {
    await seed(page, 'ja-en-type');
    await page.getByRole('link', { name: 'Resume practice', exact: true }).click();
    await expect(
      page.locator('kbd:visible, .key-hint:visible, .keyboard-note:visible'),
    ).toHaveCount(0);
    const session = (await rows<Session>(page, 'sessions')).find(
      (s) => s.id === 'synthetic-release',
    )!;
    await page.getByLabel('Your answer').fill(session.questions[0].expected[0]);
    await page.getByRole('button', { name: 'Check answer', exact: true }).click();
    await expect(
      page.locator('kbd:visible, .key-hint:visible, .keyboard-note:visible'),
    ).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Undo/ })).toBeVisible();
  } finally {
    await context.close();
  }
});
