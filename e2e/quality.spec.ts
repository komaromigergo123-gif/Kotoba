import { test, expect, type Page } from './fixtures';
import { refinementFixture } from './refinement-fixture';
import { defaultConfig, type ExerciseId, type Session, type Settings } from '../src/domain/models';
import { registry, seeded } from '../src/practice/exercises';
import { guidedFixture } from '../src/guided/fixture';

async function rows<T>(page: Page, table: string): Promise<T[]> {
  return page.evaluate(
    (table) =>
      new Promise((resolve, reject) => {
        const request = indexedDB.open('kotoba');
        request.onsuccess = () => {
          const database = request.result;
          const tx = database.transaction(table);
          const get = tx.objectStore(table).getAll();
          get.onsuccess = () => resolve(get.result);
          tx.oncomplete = () => database.close();
          tx.onerror = () => reject(tx.error);
        };
      }),
    table,
  );
}
async function seed(
  page: Page,
  exercise: ExerciseId,
  overrides: Partial<Session['config']> = {},
  settings: Partial<Settings> = {},
  longMeaning = false,
) {
  const fixture = refinementFixture();
  fixture.sessions = [];
  fixture.attempts = [];
  const target = fixture.words.find((w) => w.id === 'synthetic-eat')!;
  if (longMeaning)
    target.meanings = [
      'Synthetic long authored definition: to consume food during a meal, including a deliberately detailed explanation for verifying natural text wrapping on narrow screens.',
    ];
  const config = {
    ...defaultConfig,
    adaptive: false,
    maxRetries: 0,
    count: exercise === 'matching' ? 4 : 1,
    exercises: [exercise],
    ...overrides,
  };
  const q = registry[exercise].generate(
    target,
    fixture.words.filter((w) => !w.archived),
    seeded(4),
    config,
    4,
    fixture.examples,
  );
  q.phase = 'initial';
  q.example ??= fixture.examples[0];
  if (exercise === 'reading') q.example.explanation = '食べる（たべる）— eat / to eat.';
  const session: Session = {
    id: 'quality-session',
    config,
    seed: 4,
    questions: [q],
    index: 0,
    status: 'active',
    resolved: [],
    hintedQuestionIds: [],
    planned: q.targets.length,
    startedAt: target.createdAt,
  };
  fixture.sessions = [session];
  fixture.settings = {
    ...fixture.settings,
    ...settings,
    config: {
      ...fixture.settings.config,
      ...settings.config,
      maxRetries: settings.config?.maxRetries ?? 0,
    },
  };
  await page.goto('/');
  await page.getByRole('heading', { name: 'Home', exact: true }).waitFor();
  await page.evaluate(
    (fixture) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('kotoba');
        request.onsuccess = () => {
          const database = request.result;
          const tx = database.transaction(
            ['words', 'packs', 'examples', 'sessions', 'attempts', 'settings'],
            'readwrite',
          );
          for (const table of ['words', 'packs', 'examples', 'sessions', 'attempts'] as const)
            for (const row of fixture[table]) tx.objectStore(table).put(row);
          tx.objectStore('settings').put(fixture.settings);
          tx.oncomplete = () => {
            database.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    fixture,
  );
  await page.goto('/practice');
  await page.locator('.question-area').waitFor();
  return session;
}
const errors = new WeakMap<Page, string[]>();
test.beforeEach(async ({ page }) => {
  const list: string[] = [];
  errors.set(page, list);
  page.on('pageerror', (error) => list.push(error.message));
  page.on('dialog', (dialog) => dialog.accept());
});
test.afterEach(async ({ page }) => {
  expect(errors.get(page)).toEqual([]);
});

for (const exercise of [
  'reading',
  'ja-en-type',
  'en-ja-type',
  'context-meaning',
  'sentence-completion',
  'ja-en-choice',
  'mental',
] as const) {
  test(`${exercise} revealed hierarchy, wrapping and desktop/mobile screenshots`, async ({
    page,
  }) => {
    const s = await seed(page, exercise);
    const q = s.questions[0];
    if (exercise === 'mental') await page.getByRole('button', { name: /Reveal answer/ }).click();
    else if (q.choices.length)
      await page
        .locator('.answer-card')
        .nth(q.choices.findIndex((c) => c.id === q.targets[0].id))
        .click();
    else {
      await page
        .getByLabel('Your answer')
        .fill(exercise === 'en-ja-type' ? 'wrong' : q.expected[0]);
      await page.getByRole('button', { name: 'Check answer', exact: true }).click();
    }
    const content = page.locator('.vocabulary-feedback');
    await expect(content).toBeVisible();
    await expect(content.locator('> p').nth(0)).toHaveClass('learning-meaning');
    await expect(content.locator('.learning-meaning')).toHaveText(
      exercise === 'context-meaning' || exercise === 'sentence-completion' ? 'eat' : 'eat / to eat',
    );
    await expect(content.locator('.learning-reading')).toHaveCount(1);
    await expect(content.getByRole('button', { name: 'Pronounce word', exact: true })).toHaveCount(
      ['reading', 'en-ja-type', 'context-meaning', 'sentence-completion'].includes(exercise)
        ? 1
        : 0,
    );
    await expect(
      content.getByRole('button', { name: 'Pronounce sentence', exact: true }),
    ).toBeVisible();
    if (exercise === 'reading') await expect(content).not.toContainText('— eat / to eat.');
    if (exercise === 'context-meaning')
      await expect(content).toContainText('authored surface form');
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
      expect(
        await content
          .locator('.learning-meaning')
          .evaluate((node) => parseFloat(getComputedStyle(node).fontSize)),
      ).toBeGreaterThanOrEqual(24);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await page.screenshot({ path: `artifacts/quality-${exercise}-${width}.png`, fullPage: true });
    }
  });
}
test('custom submit and multiple bindings preserve spaces, IME, undo and reload', async ({
  page,
}) => {
  await seed(
    page,
    'ja-en-type',
    {},
    { shortcuts: { submit: ['Ctrl+Enter', 'Alt+KeyS'], next: ['KeyN'], undo: ['Ctrl+KeyZ'] } },
  );
  const input = page.getByLabel('Your answer');
  await input.fill('to eat');
  await input.press('Enter');
  await expect(page.locator('.feedback')).toHaveCount(0);
  await input.dispatchEvent('compositionstart');
  await input.press('Control+Enter');
  await expect(page.locator('.feedback')).toHaveCount(0);
  await input.dispatchEvent('compositionend');
  await input.press('End');
  await input.press('Space');
  await expect(input).toHaveValue('to eat ');
  await input.press('Control+z');
  await expect(page.locator('.feedback')).toHaveCount(0);
  await input.fill('eat');
  await input.press('Alt+s');
  await expect(page.locator('.feedback-correct')).toBeVisible();
  await page.locator('h2').first().click();
  await page.keyboard.press('n');
  await expect(page.getByRole('heading', { name: 'Session results', exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeEnabled();
  await page.keyboard.press('Control+z');
  await expect(page.getByLabel('Your answer')).toBeVisible();
  expect(await rows(page, 'attempts')).toHaveLength(0);
  expect(await rows(page, 'corrections')).toHaveLength(1);
  await page.getByLabel('Your answer').fill('eat');
  await page.keyboard.press('Control+Enter');
  await expect(page.locator('.feedback-correct')).toBeVisible();
});
test('shortcut capture, conflicts, removals and reset persist', async ({ page }) => {
  await page.goto('/settings?section=keyboard');
  const edit = page.getByRole('button', { name: 'Edit Reveal answer', exact: true });
  await edit.click();
  await edit.press('Alt+q');
  await expect(edit.locator('..')).toContainText('Alt+Q');
  const binding = page
    .locator('.shortcut-row')
    .first()
    .getByRole('button', { name: 'Alt+Q', exact: true });
  await binding.click();
  await page.keyboard.press('Alt+w');
  await page.getByRole('button', { name: 'Remove Alt+W from Reveal answer', exact: true }).click();
  await expect(page.locator('.shortcut-row').first()).not.toContainText('Alt+W');
  await edit.click();
  await edit.press('Alt+q');
  await page.reload();

  await expect(page.locator('.shortcut-row').first()).toContainText('Alt+Q');
  await page.getByRole('button', { name: 'Edit Partially knew', exact: true }).click();
  await page.getByRole('button', { name: 'Edit Partially knew', exact: true }).press('3');
  await expect(page.getByRole('alert')).toContainText('Conflicting actions');
  expect((await rows<Settings>(page, 'settings'))[0].shortcuts?.partial).toBeUndefined();
  await expect(page.getByRole('button', { name: 'Remove 2 from Partially knew' })).toBeVisible();
  await page.getByRole('button', { name: 'Reset all to defaults', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.locator('.shortcut-row').first()).not.toContainText('Alt+Q');
  for (const key of ['Alt+R', 'Alt+Z', 'Alt+Shift+F'])
    await expect(page.getByRole('button', { name: key, exact: true })).toBeVisible();
});
test('long feedback wraps in both themes on mobile', async ({ page }) => {
  const s = await seed(page, 'ja-en-type', {}, {}, true);
  await page.getByLabel('Your answer').fill(s.questions[0].expected[0]);
  await page.getByRole('button', { name: 'Check answer', exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  for (const theme of ['dark', 'light']) {
    await page.evaluate((theme) => {
      document.documentElement.dataset.theme = theme;
    }, theme);
    await page.locator('.feedback').scrollIntoViewIfNeeded();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({ path: `artifacts/quality-long-${theme}-390.png`, fullPage: true });
  }
});
test('custom mental, choice and matching keys retain context without exercise hints', async ({
  page,
}) => {
  await seed(
    page,
    'mental',
    {},
    { shortcuts: { reveal: ['KeyQ'], unknown: ['KeyU'], partial: ['KeyI'], known: ['KeyK'] } },
  );
  await page.locator('h2').first().click();
  await page.keyboard.press('q');
  await expect(page.locator('.recall-answer')).toContainText('Knew it');
  await page.keyboard.press('k');
  await expect(page.getByRole('heading', { name: 'Session results', exact: true })).toBeVisible();
  // A new isolated document session replaces the finished synthetic session under the same fixture ID.
  const choice = await seed(
    page,
    'ja-en-choice',
    {},
    { shortcuts: Object.fromEntries([1, 2, 3, 4].map((n) => ['choice' + n, ['Alt+Digit' + n]])) },
  );
  const n =
    choice.questions[0].choices.findIndex((c) => c.id === choice.questions[0].targets[0].id) + 1;
  await expect(page.locator('.answer-card kbd')).toHaveCount(0);
  await page.keyboard.press('Alt+' + n);
  await expect(page.locator('.feedback-correct')).toBeVisible();
  await page.getByRole('button', { name: /See results/ }).click();
  const matching = await seed(
    page,
    'matching',
    {},
    {
      shortcuts: {
        ...Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => ['left' + n, ['Shift+Digit' + n]])),
        ...Object.fromEntries(
          [1, 2, 3, 4, 5, 6].map((n) => ['right' + n, ['Shift+Key' + String.fromCharCode(64 + n)]]),
        ),
      },
    },
  );
  const q = matching.questions[0];
  const right = q.choices.findIndex((c) => c.id === q.targets[0].id);
  await page.locator('h2').first().click();
  await page.keyboard.press('Shift+1');
  await expect(page.locator('.japanese-card').first()).toHaveClass(/selected/);
  await page.keyboard.press('Shift+' + String.fromCharCode(65 + right));
  await expect(page.locator('.japanese-card').first()).toHaveClass(/matched/);
});
test('edit during practice preserves feedback and updates future snapshots', async ({ page }) => {
  const s = await seed(page, 'ja-en-type');
  await page.getByLabel('Your answer').fill('eat');
  await page.getByRole('button', { name: 'Check answer', exact: true }).click();
  await page.getByRole('button', { name: 'Edit vocabulary', exact: true }).click();
  await page.getByLabel('English meanings · one per line *').fill('consume food\nto eat');
  await page.keyboard.press('3');
  expect((await rows<Session>(page, 'sessions'))[0].feedback?.answer).toBe('eat');
  await page.getByRole('button', { name: 'Save word', exact: true }).click();
  await expect(page.locator('.feedback .learning-meaning')).toHaveText('eat / to eat');
  expect((await rows<Session>(page, 'sessions'))[0].questions[0]).toEqual(s.questions[0]);
  await page.getByRole('button', { name: 'Edit example', exact: true }).click();
  await page.getByLabel('English translation').fill('I consume bread.');
  await page.getByRole('button', { name: 'Save sentence', exact: true }).click();
  await expect(page.locator('.feedback')).toContainText('I eat bread.');
});
test('quick capture repeats, handles duplicate restoration and defaults to the launch pack', async ({
  page,
}) => {
  await seed(page, 'ja-en-type');
  await page.goto('/packs');
  await page
    .getByRole('button', { name: 'Quick add to Synthetic refinement collection', exact: true })
    .click();
  await expect(page.getByLabel('Destination pack')).toHaveValue('synthetic-pack');
  await page.getByLabel('Japanese written form *').fill('景色');
  await page.getByLabel('Kana reading', { exact: true }).fill('けしき');
  await page.getByLabel('English meanings · one per line *').fill('scenery\nview');
  await page.getByRole('button', { name: 'Save and add another', exact: true }).click();
  await expect(page.getByLabel('Japanese written form *')).toHaveValue('');
  await expect(page.getByLabel('Destination pack')).toHaveValue('synthetic-pack');
  await page.getByLabel('Japanese written form *').fill('花');
  await page.getByLabel('Kana reading', { exact: true }).fill('はな');
  await page.getByLabel('English meanings · one per line *').fill('flower');
  await page.getByRole('button', { name: 'Save and close', exact: true }).click();
  await page.getByRole('button', { name: 'Restore & add to pack', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const words = await rows<{ id: string; archived: boolean }>(page, 'words');
  expect(words.find((w) => w.id === 'synthetic-archived')?.archived).toBe(false);
});
test('matching undo reverses one recorded pair', async ({ page }) => {
  const s = await seed(page, 'matching');
  const q = s.questions[0];
  const w = q.targets[0];
  await page.locator('.japanese-card').first().click();
  await page
    .locator('.matching-board > div')
    .nth(1)
    .locator('button')
    .nth(q.choices.findIndex((c) => c.id === w.id))
    .click();
  await expect(page.locator('.japanese-card').first()).toHaveClass(/matched/);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.locator('.japanese-card').first()).not.toHaveClass(/matched/);
  expect(await rows(page, 'attempts')).toHaveLength(0);
});
test('guided final discovery undo returns to the same group without familiarity evidence', async ({
  page,
}) => {
  const f = guidedFixture(1, false);
  await page.goto('/');
  await page.getByRole('heading', { name: 'Home', exact: true }).waitFor();
  await page.evaluate(
    (f) =>
      new Promise<void>((resolve) => {
        const r = indexedDB.open('kotoba');
        r.onsuccess = () => {
          const d = r.result;
          const t = d.transaction(['words', 'packs'], 'readwrite');
          for (const w of f.words) t.objectStore('words').put(w);
          for (const p of f.packs) t.objectStore('packs').put(p);
          t.oncomplete = () => {
            d.close();
            resolve();
          };
        };
      }),
    f,
  );
  await page.goto('/packs');
  await page
    .locator('.pack-card')
    .filter({ hasText: 'Synthetic 1-word pack' })
    .getByRole('button', { name: 'Start learning', exact: true })
    .click();
  await page.getByRole('button', { name: /Reveal word/ }).click();
  await expect(page.getByRole('button', { name: /New to me/ })).toBeEnabled();
  await page.keyboard.press('1');
  await expect(page.locator('.practice-active')).toBeVisible();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.getByRole('button', { name: /New to me/ })).toBeVisible();
  expect(await rows(page, 'attempts')).toHaveLength(0);
});
test('protected deferred assessments expose no editor, undo, quick capture or answer content', async ({
  page,
}) => {
  await seed(page, 'reading', { mode: 'assessment', feedbackMode: 'deferred' });
  await expect(page.locator('.vocabulary-feedback')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Quick add/ })).toHaveCount(0);
  await page.getByLabel('Your answer').fill('wrong');
  await page.getByRole('button', { name: 'Check answer', exact: true }).click();
  await expect(page.locator('.feedback')).toContainText('Answer saved');
  await expect(page.locator('.vocabulary-feedback')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Edit vocabulary' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toHaveCount(0);
});
test('native browser filesystem streams, handle persistence, retention and multi-tab locking in an isolated OPFS test directory', async ({
  page,
  context,
}) => {
  // This exercises native File System Access I/O; it does NOT verify the external-folder chooser.
  await page.addInitScript(() => {
    Object.defineProperty(window, 'showDirectoryPicker', {
      configurable: true,
      value: async () =>
        (await navigator.storage.getDirectory()).getDirectoryHandle('kotoba-isolated-backup-test', {
          create: true,
        }),
    });
  });
  await page.goto('/settings?section=data');
  await page.getByRole('button', { name: 'Choose backup folder', exact: true }).click();
  await expect(page.getByText('Folder: kotoba-isolated-backup-test')).toBeVisible();
  await page.getByLabel('Backups to retain').fill('1');
  await page.getByLabel('Enable automatic backups').click();
  await expect(page.getByLabel('Enable automatic backups')).toBeChecked();
  await expect
    .poll(
      async () =>
        (await rows<{ key: string; value: { files: unknown[] } }>(page, 'deviceState')).find(
          (r) => r.key === 'backups',
        )?.value.files.length,
      { timeout: 20000 },
    )
    .toBe(1);
  await page.getByRole('button', { name: 'Back up now', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Back up now', exact: true })).toBeEnabled();
  await expect(page.getByText('Backup saved.', { exact: true }).first()).toBeVisible();
  await page.reload();
  await expect(page.getByText('Folder: kotoba-isolated-backup-test')).toBeVisible();
  const second = await context.newPage();
  await second.goto('/settings?section=data');
  await page.evaluate(() => {
    void navigator.locks.request(
      'kotoba-backup',
      () =>
        new Promise<void>((resolve) => Object.assign(window, { releaseBackupTestLock: resolve })),
    );
  });
  await second.getByRole('button', { name: 'Back up now', exact: true }).click();
  await expect(
    second.getByText('Another Kotoba tab is backing up.', { exact: true }),
  ).toBeVisible();
  await page.evaluate(() =>
    (window as unknown as { releaseBackupTestLock: () => void }).releaseBackupTestLock(),
  );
  await second.close();
  await expect
    .poll(() =>
      page.evaluate(
        async () =>
          (await navigator.locks.query()).held?.some((lock) => lock.name === 'kotoba-backup') ??
          false,
      ),
    )
    .toBe(false);
  const beforeFinalBackup = (
    await rows<{ key: string; value: { files: { name: string }[] } }>(page, 'deviceState')
  ).find((r) => r.key === 'backups')!.value.files[0].name;
  await page.getByRole('button', { name: 'Back up now', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Back up now', exact: true })).toBeEnabled();
  await expect
    .poll(
      async () =>
        (
          await rows<{ key: string; value: { files: { name: string }[] } }>(page, 'deviceState')
        ).find((r) => r.key === 'backups')?.value.files[0]?.name,
    )
    .not.toBe(beforeFinalBackup);
  await expect
    .poll(
      async () =>
        (await rows<{ key: string; value: { files: unknown[] } }>(page, 'deviceState')).find(
          (r) => r.key === 'backups',
        )?.value.files.length,
    )
    .toBe(1);
  const files = await page.evaluate(async () => {
    const dir = await (
      await navigator.storage.getDirectory()
    ).getDirectoryHandle('kotoba-isolated-backup-test');
    const entries: string[] = [];
    for await (const [name] of (
      dir as unknown as { entries(): AsyncIterable<[string, FileSystemFileHandle]> }
    ).entries())
      entries.push(name);
    const file = await dir.getFileHandle(entries[0]);
    return { entries, backup: JSON.parse(await (await file.getFile()).text()) };
  });
  expect(files.entries).toHaveLength(1);
  expect(files.backup.version).toBe(8);
  expect(files.backup).not.toHaveProperty('deviceState');
});
test('unsupported folder backups retain manual downloads', async ({ page }) => {
  await page.addInitScript(() => {
    Reflect.deleteProperty(window, 'showDirectoryPicker');
  });
  await page.goto('/settings?section=data');
  await expect(page.getByText(/Folder backups are unavailable in this browser/)).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Download full backup', exact: true }),
  ).toBeEnabled();
});

test('reveal and repeat shortcuts preserve text entry, IME, dialogs and protected exams', async ({
  page,
}) => {
  await seed(page, 'ja-en-type');
  const input = page.getByLabel('Your answer');
  await input.focus();
  await page.keyboard.press('r');
  await expect(input).toHaveValue('r');
  await expect(page.locator('.feedback')).toHaveCount(0);
  await page.locator('h2').first().click();
  await page.locator('body').dispatchEvent('compositionstart');
  await page.keyboard.press('r');
  await expect(page.locator('.feedback')).toHaveCount(0);
  await page.locator('body').dispatchEvent('compositionend');
  await page.keyboard.press('r');
  await expect(page.locator('.feedback-revealed')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Session results', exact: true })).toBeVisible();
  await expect(page.getByText('Elapsed session time', { exact: true })).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText(/self-assess|self-rating/i);
  expect(
    await page
      .locator('.results-metrics')
      .evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length),
  ).toBe(2);
  await page.screenshot({ path: 'artifacts/v073-results-desktop.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('button', { name: /New session/ }).locator('kbd')).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: 'artifacts/v073-results-mobile.png', fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await expect(page.getByText('Not assessed', { exact: true })).toBeVisible();
  await expect(page.getByText('Answer details', { exact: true })).toHaveCount(0);
  await page.getByRole('heading', { name: 'Session results', exact: true }).click();
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Your answer')).toBeVisible();
  await expect
    .poll(
      async () =>
        (await rows<Session>(page, 'sessions')).filter((s) => s.status === 'active').length,
    )
    .toBe(1);
  await page.getByRole('button', { name: 'Finish session', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Session results', exact: true })).toBeVisible();
  await seed(page, 'ja-en-type', { mode: 'assessment', feedbackMode: 'deferred' });
  await page.locator('h2').first().click();
  await page.keyboard.press('r');
  await expect(page.locator('.feedback')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Reveal answer', exact: true })).toBeHidden();
  await page.getByRole('button', { name: 'Finish session', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Session results', exact: true })).toBeVisible();
  await seed(
    page,
    'ja-en-type',
    {},
    { shortcuts: { reveal: ['KeyQ', 'Alt+KeyQ'], repeat: ['KeyK'] } },
  );
  await expect(input).toBeFocused();
  await page.keyboard.press('q');
  await expect(input).toHaveValue('q');
  await page.keyboard.press('Alt+r');
  await expect(page.locator('.feedback')).toHaveCount(0);
  await page.keyboard.press('Alt+q');
  await expect(page.locator('.feedback-revealed')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Session results', exact: true })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Session results', exact: true })).toBeVisible();
  await page.keyboard.press('k');
  await expect(page.getByLabel('Your answer')).toBeVisible();
});
