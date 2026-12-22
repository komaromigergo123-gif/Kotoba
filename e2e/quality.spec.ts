import { test, chips, confirmDialog, expect, fillWord, writtenText, type Page } from './fixtures';
import { refinementFixture } from './refinement-fixture';
import {
  defaultConfig,
  type ExerciseId,
  type Question,
  type Session,
  type Settings,
} from '../src/domain/models';
import { characters } from '../src/domain/characters';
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
  customize?: (question: Question) => void,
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
  customize?.(q);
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
  await page.goto(`/practice?session=${session.id}`);
  await page.locator('.question-area').waitFor();
  return session;
}
const errors = new WeakMap<Page, string[]>();
test.beforeEach(async ({ page }) => {
  const list: string[] = [];
  errors.set(page, list);
  page.on('pageerror', (error) => list.push(error.message));
});
test.afterEach(async ({ page }) => {
  expect(errors.get(page)).toEqual([]);
});

for (const exercise of [
  'reading',
  'ja-en-type',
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
    if (exercise === 'mental')
      await page.getByRole('button', { name: 'Check answer', exact: true }).click();
    else if (q.choices.length)
      await page
        .locator('.answer-card')
        .nth(q.choices.findIndex((c) => c.id === q.targets[0].id))
        .click();
    else {
      await page.getByLabel('Your answer').fill(q.expected[0]);
      await page.getByRole('button', { name: 'Check answer', exact: true }).click();
    }
    const content = page.locator('.vocabulary-feedback');
    await expect(content).toBeVisible();
    await expect(content.locator('> p').nth(0)).toHaveClass('learning-meaning');
    // v0.16.9 (D44): the word's own meanings everywhere, never a sentence's context meanings.
    await expect(content.locator('.learning-meaning')).toHaveText('eat / to eat');
    await expect(content.locator('.learning-reading')).toHaveCount(1);
    await expect(
      content
        .locator('.learning-reading')
        .getByRole('button', { name: 'Pronounce word', exact: true }),
    ).toBeVisible();
    // A context-meaning prompt is the sentence itself: it keeps its speaker on the retained
    // question and the feedback does not repeat it.
    await expect(
      (exercise === 'context-meaning' ? page.locator('.question-prompt') : content).getByRole(
        'button',
        { name: 'Pronounce sentence', exact: true },
      ),
    ).toBeVisible();
    if (exercise === 'context-meaning')
      await expect(content.locator('.learning-sentence')).toHaveCount(0);
    if (exercise === 'reading') await expect(content).not.toContainText('— eat / to eat.');
    if (exercise === 'context-meaning')
      await expect(content).toContainText('the form used in this sentence');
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
  await expect(
    page.getByRole('button', { name: 'Check answer', exact: true }).locator('kbd'),
  ).toHaveText('Ctrl+Enter / Alt+S');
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
  // v0.16.5: completed Session results offer no Undo, so the answer is undone after a reload
  // while its feedback is shown, with the custom binding.
  await page.reload();
  await expect(page.locator('.feedback-correct')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Undo/ })).toBeEnabled();
  await page.locator('h2').first().click();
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
  // Keyboard groups start with Check answer (PA-22); these checks use the Reveal answer row.
  const revealRow = page.locator('.shortcut-row').filter({ hasText: 'Reveal answer' });
  const edit = page.getByRole('button', { name: 'Edit Reveal answer', exact: true });
  await edit.click();
  await edit.press('Alt+q');
  await expect(revealRow).toContainText('Alt+Q');
  const binding = page
    .locator('.shortcut-row')
    .filter({ hasText: 'Reveal answer' })
    .getByRole('button', { name: 'Alt+Q', exact: true });
  await binding.click();
  await page.keyboard.press('Alt+w');
  await page.getByRole('button', { name: 'Remove Alt+W from Reveal answer', exact: true }).click();
  await expect(revealRow).not.toContainText('Alt+W');
  await edit.click();
  await edit.press('Alt+q');
  // The row renders stored settings; wait for the binding before reloading.
  await expect(revealRow).toContainText('Alt+Q');
  await page.reload();

  await expect(revealRow).toContainText('Alt+Q');
  await page.getByRole('button', { name: 'Edit Partially familiar', exact: true }).click();
  await page.getByRole('button', { name: 'Edit Partially familiar', exact: true }).press('3');
  await expect(page.getByRole('alert')).toContainText('Conflicting actions');
  expect((await rows<Settings>(page, 'settings'))[0].shortcuts?.partial).toBeUndefined();
  await expect(
    page.getByRole('button', { name: 'Remove 2 from Partially familiar' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Reset all to defaults', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(revealRow).not.toContainText('Alt+Q');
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
test('custom mental, choice and matching keys display their active bindings and retain context', async ({
  page,
}) => {
  await seed(
    page,
    'mental',
    {},
    {
      shortcuts: {
        reveal: ['KeyQ'],
        next: ['KeyN', 'Space'],
        unknown: ['KeyU'],
        partial: ['KeyI'],
        known: ['KeyK'],
      },
    },
  );
  await page.locator('h2').first().click();
  const check = page.getByRole('button', { name: 'Check answer', exact: true });
  await expect(check.locator('kbd')).toHaveText('N / Space');
  await page.keyboard.press('q');
  await page.keyboard.press('Enter');
  await expect(check).toBeVisible();
  await page.keyboard.press('n');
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
  await expect(page.locator('.answer-card kbd').nth(n - 1)).toHaveText('Alt+' + n);
  await page.keyboard.press('Alt+' + n);
  await expect(page.locator('.feedback-correct')).toBeVisible();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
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
  await page.getByRole('button', { name: 'Edit word', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Edit word' });
  await editor.getByRole('button', { name: 'Edit eat', exact: true }).click();
  await editor.getByRole('textbox', { name: 'Edit eat', exact: true }).fill('consume food');
  await editor.getByRole('textbox', { name: 'Edit eat', exact: true }).press('Enter');
  await expect(chips(editor, 'English meanings')).toHaveText(['consume food', 'to eat']);
  await page.keyboard.press('3');
  expect((await rows<Session>(page, 'sessions'))[0].feedback?.answer).toBe('eat');
  await editor.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(page.locator('.feedback .learning-meaning')).toHaveText('eat / to eat');
  expect((await rows<Session>(page, 'sessions'))[0].questions[0]).toEqual(s.questions[0]);
  await page.getByRole('button', { name: 'Edit sentence', exact: true }).click();
  const sentence = page.getByRole('dialog', { name: 'Edit sentence' });
  await sentence.getByLabel('English translation').fill('I consume bread.');
  await sentence.getByRole('button', { name: 'Save sentence', exact: true }).click();
  await expect(page.locator('.feedback')).toContainText('I eat bread.');
});
test('quick capture repeats, handles duplicate restoration and defaults to the launch pack', async ({
  page,
}) => {
  await seed(page, 'ja-en-type');
  await page.goto('/packs/folders');
  await page
    .getByRole('button', { name: 'Manage Synthetic refinement collection', exact: true })
    .click();
  await page.getByRole('dialog').getByRole('button', { name: 'Add word', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Add word' });
  const packs = editor.getByRole('button', { name: /^Packs & practice/ });
  await expect(packs).toContainText('Synthetic refinement collection');
  await fillWord(editor, '景色', 'けしき', ['scenery', 'view']);
  await editor.getByRole('button', { name: 'Save and add another', exact: true }).click();
  await expect(editor.getByLabel('Japanese', { exact: true })).toHaveValue('');
  await expect(packs).toContainText('Synthetic refinement collection');
  await fillWord(editor, '花', 'はな', ['flower']);
  await editor.getByRole('button', { name: 'Add word', exact: true }).click();
  await page.getByRole('button', { name: 'Restore existing entry', exact: true }).click();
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
  await page.goto('/packs/folders');
  await page
    .locator('.pack-card')
    .filter({ hasText: 'Synthetic 1-word pack' })
    .getByRole('button', { name: 'Start learning', exact: true })
    .click();
  await expect(
    page.getByRole('button', { name: 'Continue', exact: true }).locator('kbd'),
  ).toHaveText('Enter / Space');
  await page.keyboard.press('Space');
  // The final introduction keeps the ordinary three ratings (v0.14.5): no Start practice button,
  // and Enter or Space after the reveal no longer chooses Unfamiliar.
  const unfamiliar = page.getByRole('button', { name: /^Unfamiliar/ });
  await expect(unfamiliar).toBeEnabled();
  await expect(unfamiliar.locator('kbd')).toHaveText('1');
  await expect(page.getByRole('button', { name: 'Start practice', exact: true })).toHaveCount(0);
  await expect(page.getByText('Practice begins after this word.', { exact: true })).toBeVisible();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Space');
  await page.waitForTimeout(300);
  await expect(page.locator('.discovery-question')).toBeVisible();
  expect(
    ((await rows(page, 'packLearning')) as { groups: { introduced: object }[] }[])[0].groups[0]
      .introduced,
  ).toEqual({});
  await page.keyboard.press('1');
  await expect(
    page.locator('.practice-active .question-area:not(.discovery-question)'),
  ).toBeVisible();
  const introduced = (
    (await rows(page, 'packLearning')) as {
      groups: { introduced: Record<string, { familiarity?: string }> }[];
    }[]
  )[0].groups[0].introduced;
  expect(Object.values(introduced).map(({ familiarity }) => familiarity)).toEqual(['unfamiliar']);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(unfamiliar).toBeVisible();
  expect(await rows(page, 'attempts')).toHaveLength(0);
});
test('protected deferred assessments expose no editor, undo, quick capture or answer content', async ({
  page,
}) => {
  await seed(page, 'reading', { mode: 'assessment', feedbackMode: 'deferred' });
  await expect(page.locator('.vocabulary-feedback')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Quick add/ })).toHaveCount(0);
  await page.getByLabel('Your answer').fill('wrong');
  await page.getByRole('button', { name: 'Finish exam', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Practice exam results', exact: true }),
  ).toBeVisible();
  await expect(page.locator('.feedback')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Edit word' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toHaveCount(0);
});
test('native browser filesystem streams, handle persistence, retention and multi-tab locking in an isolated OPFS test directory', async ({
  page,
  context,
}) => {
  // This exercises native File System Access I/O; it does NOT verify the external-folder chooser.
  test.setTimeout(90000);
  await context.addInitScript(() => {
    Object.defineProperty(window, 'showDirectoryPicker', {
      configurable: true,
      value: async () =>
        (await navigator.storage.getDirectory()).getDirectoryHandle('kotoba-isolated-backup-test', {
          create: true,
        }),
    });
  });
  type Device = { key: string; value: { files: { name: string }[]; lastSuccess?: string } };
  const device = async () =>
    (await rows<Device>(page, 'deviceState')).find((r) => r.key === 'backups')?.value;
  await page.goto('/settings?section=data');
  // v0.16.6: setup writes and verifies a first backup, then turns automatic backups on.
  await page.getByRole('button', { name: 'Set up automatic backups', exact: true }).click();
  await expect(page.locator('.backup-auto')).toContainText('kotoba-isolated-backup-test');
  expect((await device())?.files).toHaveLength(1);
  await page.reload();
  await expect(page.locator('.backup-auto')).toContainText('kotoba-isolated-backup-test');
  // Another tab holding the backup lock makes a folder change wait, never interleave.
  const second = await context.newPage();
  await second.goto('/settings?section=data');
  await page.evaluate(() => {
    void navigator.locks.request(
      'kotoba-backup',
      () =>
        new Promise<void>((resolve) => Object.assign(window, { releaseBackupTestLock: resolve })),
    );
  });
  await second.getByRole('button', { name: 'Change folder', exact: true }).click();
  await expect(second.getByText('Saving a first backup…')).toBeVisible();
  await page.waitForTimeout(500);
  expect((await device())?.files).toHaveLength(1);
  await page.evaluate(() =>
    (window as unknown as { releaseBackupTestLock: () => void }).releaseBackupTestLock(),
  );
  await expect(second.getByText('Saving a first backup…')).toHaveCount(0);
  await second.close();
  const beforeFinalBackup = (await device())!.files[0].name;
  // Retention: an earlier saved schedule keeping 1 file, changed data and an old last backup
  // make the next automatic check write a new file and remove the older verified one.
  await page.evaluate(async () => {
    const open = indexedDB.open('kotoba');
    await new Promise((resolve) => (open.onsuccess = resolve));
    const tx = open.result.transaction(['settings', 'deviceState'], 'readwrite');
    const settings = tx.objectStore('settings');
    const get = settings.get('user');
    await new Promise((resolve) => (get.onsuccess = resolve));
    settings.put({
      ...get.result,
      animations: !get.result.animations,
      automaticBackups: { enabled: true, frequencyHours: 1, retain: 1 },
    });
    const backups = tx.objectStore('deviceState').get('backups');
    await new Promise((resolve) => (backups.onsuccess = resolve));
    tx.objectStore('deviceState').put({
      key: 'backups',
      value: { ...backups.result.value, lastSuccess: '2026-01-01T00:00:00.000Z' },
    });
    await new Promise((resolve) => (tx.oncomplete = resolve));
  });
  await page.reload();
  await expect
    .poll(async () => (await device())?.files[0]?.name, { timeout: 30000 })
    .not.toBe(beforeFinalBackup);
  await expect.poll(async () => (await device())?.files.length).toBe(1);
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
  // The second tab's folder change wrote one more verified file that its own list keeps.
  expect(files.entries.length).toBeGreaterThanOrEqual(1);
  expect(files.entries).toContain((await device())!.files[0].name);
  expect(files.backup.version).toBe(16); // current backup format
  expect(files.backup).not.toHaveProperty('deviceState');
});
test('unsupported folder backups retain manual downloads', async ({ page }) => {
  await page.addInitScript(() => {
    Reflect.deleteProperty(window, 'showDirectoryPicker');
  });
  await page.goto('/settings?section=data');
  await expect(page.getByText(/This browser can’t save backups to a folder/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download backup', exact: true })).toBeEnabled();
});

test('missing Web Locks leaves practice and manual backup round trips available', async ({
  page,
}) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'locks', { value: undefined }));
  const session = await seed(page, 'ja-en-type');
  await page.getByLabel('Your answer').fill(session.questions[0].expected[0]);
  await page.getByRole('button', { name: 'Check answer', exact: true }).click();
  await expect(page.locator('.feedback-correct')).toBeVisible();
  expect(await rows(page, 'attempts')).toHaveLength(1);
  expect(await rows(page, 'studyTime')).toHaveLength(0);
  await page.goto('/statistics');
  await expect(
    page.getByText('This browser needs Web Locks support to record study time.'),
  ).toBeVisible();
  await page.goto('/settings?section=data');
  await expect(page.getByText(/This browser can’t save backups to a folder/)).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download backup', exact: true }).click();
  await page.getByLabel('Restore backup file').setInputFiles((await (await download).path())!);
  await confirmDialog(page, 'Replace data & restore');
  await page.goto('/practice?session=quality-session');
  await expect(page.locator('.feedback-correct')).toBeVisible();
  expect(await rows(page, 'attempts')).toHaveLength(1);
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
  // v0.14.12: without Exam preparation, Accuracy and Study time are two equal cards in one row.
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
  await confirmDialog(page);
  await expect(page.getByRole('heading', { name: 'Session results', exact: true })).toBeVisible();
  await seed(page, 'ja-en-type', { mode: 'assessment', feedbackMode: 'deferred' });
  await page.locator('h2').first().click();
  await page.keyboard.press('r');
  await expect(page.locator('.feedback')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Reveal answer', exact: true })).toBeHidden();
  await page.getByRole('button', { name: 'Finish session', exact: true }).click();
  await confirmDialog(page);
  await expect(
    page.getByRole('heading', { name: 'Practice exam results', exact: true }),
  ).toBeVisible();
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

test.describe('mobile exercise polish', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 412, height: 892 } });

  test.beforeEach(async ({ page }) => {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { bottom: 24 } });
  });

  test('mental recall keeps its prompt steady and all ratings in reach', async ({ page }, info) => {
    await seed(page, 'mental', {}, {}, false, (q) => {
      q.example!.explanation = undefined;
    });
    const prompt = page.locator('.question-prompt');
    const before = (await prompt.boundingBox())!.y;
    const track = (await page.getByRole('progressbar').boundingBox())!;
    expect(before - track.y - track.height).toBeLessThan(112);
    await expect(page.locator('.exercise-count')).toHaveText('1 / 1');
    await page.screenshot({ path: info.outputPath('mental-unanswered-412.png') });
    await page.getByRole('button', { name: 'Check answer', exact: true }).tap();
    const ratings = page.locator('.recall-ratings').getByRole('button');
    await expect(ratings).toHaveText(['Did not know', 'Knew it'], {
      useInnerText: true,
    });
    expect((await prompt.boundingBox())!.y).toBe(before);
    for (const viewport of [
      { width: 412, height: 892 },
      { width: 360, height: 640 },
    ]) {
      await page.setViewportSize(viewport);
      for (const rating of await ratings.all()) {
        const box = (await rating.boundingBox())!;
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.y + box.height).toBeLessThanOrEqual(viewport.height - 24);
      }
      expect(await page.evaluate(() => scrollY)).toBe(0);
      await page.screenshot({ path: info.outputPath(`mental-revealed-${viewport.width}.png`) });
    }
    await ratings.last().tap();
    await expect(page.getByRole('heading', { name: 'Session results' })).toBeVisible();
  });

  test('long recall content wraps and scrolls on short phones', async ({ page }, info) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await seed(page, 'mental', {}, { theme: 'light' }, true, (q) => {
      q.prompt = '超長距離旅客輸送運行管理業務主任者';
      q.targets[0].japanese = q.prompt;
      q.example!.japanese =
        '駅の近くに住んでいる友だちと一緒に、新しくできたパン屋へ食べに行きました。'.repeat(3);
      q.example!.translation =
        'I went to eat at the new bakery with a friend who lives near the station.'.repeat(3);
      q.example!.explanation = undefined;
    });
    await page.getByRole('button', { name: 'Check answer', exact: true }).tap();
    await expect(page.locator('.learning-meaning')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
    await page.screenshot({ path: info.outputPath('mental-long-light.png'), fullPage: true });
    // The long content scrolls; the ratings stay in the action footer (v0.14.11).
    const knew = page.getByRole('button', { name: 'Knew it', exact: true });
    expect(
      await page.evaluate(() => document.documentElement.scrollHeight - innerHeight),
    ).toBeGreaterThan(0);
    await expect(knew).toBeInViewport({ ratio: 1 });
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    await expect(knew).toBeInViewport({ ratio: 1 });
    await knew.tap();
    await expect(page.getByRole('heading', { name: 'Session results' })).toBeVisible();
  });

  test('context keeps its speaker, answer and hints accessible through keyboard resizing and feedback', async ({
    page,
  }, info) => {
    await seed(page, 'context-meaning', {}, {}, false, (q) => {
      q.prompt = '変更した設定を保存する。';
      q.example!.japanese = q.prompt;
      q.example!.targetSurface = '保存';
      q.example!.translation = 'Save the changed settings.';
      q.example!.contextMeanings = ['save'];
      q.example!.explanation = undefined;
      q.targets[0].japanese = '保存';
      q.targets[0].reading = 'ほぞん';
      q.expected = ['save'];
    });
    const prompt = page.locator('.question-prompt');
    const before = (await prompt.boundingBox())!.y;
    const track = (await page.getByRole('progressbar').boundingBox())!;
    expect(before - track.y - track.height).toBeLessThan(112);
    const target = prompt.locator('mark');
    await expect(target).toHaveText('保存');
    await expect(page.getByText('Target expression:', { exact: false })).toHaveCount(0);
    const speaker = await prompt.getByRole('button', { name: 'Pronounce sentence' }).boundingBox();
    expect(speaker).not.toBeNull();
    expect(Math.abs(speaker!.y - (await target.boundingBox())!.y)).toBeLessThan(16);
    const input = page.getByRole('textbox', { name: 'Your answer' });
    await expect(input).not.toBeFocused();
    await expect(input).toHaveAccessibleDescription(/Answer for 保存/);
    for (const name of ['Check answer', 'Show reading', 'Reveal answer']) {
      const control = await page.getByRole('button', { name, exact: true }).boundingBox();
      expect(control!.height).toBeGreaterThanOrEqual(44);
      expect(control!.y + control!.height).toBeLessThan(892 - 24);
    }
    await page.screenshot({ path: info.outputPath('context-unanswered.png') });
    await input.tap();
    await page.setViewportSize({ width: 412, height: 420 });
    await expect(input).toBeFocused();
    await input.fill('save');
    const check = page.getByRole('button', { name: 'Check answer', exact: true });
    const checkBox = (await check.boundingBox())!;
    expect(checkBox.y + checkBox.height).toBeLessThan(420 - 24);
    await page.screenshot({ path: info.outputPath('context-keyboard-resized.png') });
    await check.tap();
    await expect(page.locator('.feedback-correct')).toBeVisible();
    await expect(page.getByRole('progressbar')).toHaveAttribute(
      'aria-valuetext',
      '1 of 1 completed',
    );
    await page.setViewportSize({ width: 412, height: 892 });
    // v0.14.1: the sentence stays as the question with its speaker; feedback adds only the
    // translation instead of repeating the sentence.
    // Compared as written: the context now carries readings (D22).
    await expect.poll(() => writtenText(prompt)).toMatch(/変更した設定を保存する。/);
    await expect(prompt.getByRole('button', { name: 'Pronounce sentence' })).toBeVisible();
    await expect(input).toBeDisabled();
    await expect(input).toHaveValue('save');
    await expect(page.locator('.feedback .learning-sentence')).toHaveCount(0);
    await expect(page.locator('.feedback .sentence-translation')).toHaveText(
      'Save the changed settings.',
    );
    await page.screenshot({ path: info.outputPath('context-feedback.png') });
  });

  test('counts follow-ups and names a context target when highlighting is unavailable', async ({
    page,
  }) => {
    await seed(page, 'context-meaning', {}, {}, false, (q) => {
      q.phase = 'followup';
      q.example!.targetSurface = undefined;
    });
    await expect(page.locator('.exercise-count')).toHaveText('1 / 1');
    await expect(page.locator('.question-prompt mark')).toHaveCount(0);
    await expect(page.getByText('Type the meaning of 食べる in this sentence.')).toBeVisible();
  });

  test('long sentence completion scrolls to the answer and keeps Finish session reachable', async ({
    page,
  }) => {
    const session = await seed(page, 'sentence-completion', {}, {}, false, (q) => {
      q.prompt =
        '駅の近くに住んでいる友だちと一緒に、新しくできたパン屋へ行きました。'.repeat(5) +
        'パンを＿＿。';
    });
    const input = page.getByRole('textbox', { name: 'Your answer' });
    const check = page.getByRole('button', { name: 'Check answer', exact: true });
    const finish = page.getByRole('button', { name: 'Finish session', exact: true });
    await expect(check).toBeDisabled();
    const disabledOpacity = await check.evaluate((button) =>
      Number(getComputedStyle(button).opacity),
    );
    await input.tap();
    await page.setViewportSize({ width: 412, height: 430 });
    await input.fill(session.questions[0].expected[0]);
    await check.scrollIntoViewIfNeeded();
    await expect(input).toBeFocused();
    await expect(check).toBeEnabled();
    await expect
      .poll(() => check.evaluate((button) => Number(getComputedStyle(button).opacity)))
      .toBeGreaterThan(disabledOpacity);
    await expect(check).toBeInViewport({ ratio: 1 });
    await expect(
      page.locator('.exercise-header').getByRole('button', { name: 'Finish session' }),
    ).toBeHidden();
    expect(await page.evaluate(() => scrollY)).toBeGreaterThan(0);
    await finish.scrollIntoViewIfNeeded();
    await expect(finish).toBeInViewport({ ratio: 1 });
    await check.tap();
    await expect(page.locator('.feedback-correct')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Continue', exact: true })).toBeVisible();
  });

  for (const ambiguous of [false, true]) {
    test(`Word building ${ambiguous ? 'with' : 'without'} a constructible equivalent`, async ({
      page,
    }, info) => {
      const equivalent = '選定';
      const session = await seed(page, 'word-building', {}, {}, false, (q) => {
        q.prompt = 'selection';
        q.targets[0].japanese = '選択';
        q.targets[0].meanings = ['selection'];
        q.targets[0].reading = 'せんたく';
        q.equivalents = [ambiguous ? equivalent : '選選'];
        q.expected = ['選択', ...(ambiguous ? [equivalent] : [])];
        q.tiles = ['選', '定', '法', '訳', '択', '本', '撰', '沢', '車', '書'];
        q.example = undefined;
      });
      const notice = page.getByText(
        'Several words share this meaning. Other valid answers are accepted.',
      );
      await expect(notice).toHaveCount(ambiguous ? 1 : 0);
      const tiles = page.locator('.word-building-tiles button');
      const first = (await tiles.first().boundingBox())!;
      const prompt = page.locator('.question-prompt');
      const clear = page.getByRole('button', { name: 'Clear answer', exact: true });
      await expect(clear).toBeDisabled();
      const disabledOpacity = await clear.evaluate((button) =>
        Number(getComputedStyle(button).opacity),
      );
      await page.screenshot({ path: info.outputPath('word-building.png') });
      for (const part of characters(ambiguous ? equivalent : '選択'))
        await tiles.nth(session.questions[0].tiles!.indexOf(part)).tap();
      await expect.poll(() => tiles.first().boundingBox()).toEqual(first);
      await expect(clear).toBeEnabled();
      await expect
        .poll(() => clear.evaluate((button) => Number(getComputedStyle(button).opacity)))
        .toBeGreaterThan(disabledOpacity);
      await page.getByRole('button', { name: 'Check answer', exact: true }).tap();
      await expect(page.locator('.feedback-correct > div > strong')).toHaveText(
        ambiguous
          ? 'Valid answer, but this question was testing 選択. No progress added.'
          : 'Correct',
      );
      await expect(prompt).toHaveText('selection');
      await expect(page.getByRole('group', { name: 'Your answer' })).toHaveText(
        ambiguous ? equivalent : '選択',
      );
      await expect(tiles).toHaveCount(0);
      if (ambiguous) await page.screenshot({ path: info.outputPath('word-building-feedback.png') });
    });
  }

  for (const exercise of ['matching', 'sentence-choice', 'introduction'] as const) {
    test(`${exercise} stays usable on the shared mobile stage`, async ({ page }, info) => {
      await page.setViewportSize({ width: 390, height: 844 });
      const {
        questions: [q],
      } = await seed(page, exercise);
      const primary =
        exercise === 'matching'
          ? page.locator('.match-card').first()
          : exercise === 'sentence-choice'
            ? page.locator('.answer-card').first()
            : page.getByRole('button', { name: /^Continue/ });
      const start = (await primary.boundingBox())!;
      expect(start.height).toBeGreaterThanOrEqual(44);
      expect(start.y + start.height).toBeLessThan(844 - 24);
      await page.screenshot({ path: info.outputPath(`${exercise}-unanswered.png`) });
      const choiceIndex = q.choices.findIndex((choice) => choice.id === q.targets[0].id);
      if (exercise === 'matching') {
        await primary.tap();
        expect(await primary.boundingBox()).toEqual(start);
        await page
          .locator('.matching-board > div')
          .nth(1)
          .getByRole('button')
          .nth(choiceIndex)
          .tap();
        await expect(primary).toHaveClass(/matched/);
        expect(await primary.boundingBox()).toEqual(start);
      } else if (exercise === 'sentence-choice') {
        const prompt = page.locator('.question-prompt');
        const top = (await prompt.boundingBox())!.y;
        await page.locator('.answer-card').nth(choiceIndex).tap();
        await expect(page.locator('.feedback-correct')).toBeVisible();
        expect((await prompt.boundingBox())!.y).toBe(top);
      } else {
        // PA-08: Continue reveals the word, then a familiarity rating records it.
        await primary.tap();
        await page.getByRole('button', { name: /^Unfamiliar/ }).tap();
        await expect(page.getByRole('heading', { name: 'Session results' })).toBeVisible();
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
      if (exercise !== 'introduction')
        await page.screenshot({ path: info.outputPath(`${exercise}-checked.png`) });
    });
  }

  test('results center labels and icons, including wrapped labels', async ({ page }, info) => {
    await seed(page, 'ja-en-type');
    // A manually marked word makes difficult-word practice available after the session.
    await page.evaluate(
      (id) =>
        new Promise<void>((resolve, reject) => {
          const open = indexedDB.open('kotoba');
          open.onsuccess = () => {
            const database = open.result;
            const tx = database.transaction('words', 'readwrite');
            const store = tx.objectStore('words');
            const request = store.get(id);
            request.onsuccess = () => store.put({ ...request.result, manuallyDifficult: true });
            tx.oncomplete = () => {
              database.close();
              resolve();
            };
            tx.onerror = () => reject(tx.error);
          };
          open.onerror = () => reject(open.error);
        }),
      'synthetic-eat',
    );
    await page.reload();
    await page.getByRole('button', { name: 'Finish session', exact: true }).tap();
    await confirmDialog(page);
    await expect(page.getByRole('heading', { name: 'Session results' })).toBeVisible();
    await expect(page.locator('.results-actions kbd:visible')).toHaveCount(0);
    for (const name of [/^New session/, /^Practice difficult words \(\d+\)$/]) {
      const button = page.getByRole('button', { name });
      const measure = () =>
        button.evaluate((element) => {
          const box = element.getBoundingClientRect();
          // The first label text, also inside a span that keeps a count beside it (v0.16.0).
          const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT, (node) =>
            node.textContent!.trim() && !node.parentElement!.closest('kbd, .shortcut-key')
              ? NodeFilter.FILTER_ACCEPT
              : NodeFilter.FILTER_SKIP,
          );
          const text = walker.nextNode()!;
          const range = document.createRange();
          range.selectNode(text);
          // The whole label, including a count such as (2) beside the text (v0.16.0).
          const whole = document.createRange();
          whole.setStartBefore(text.parentElement === element ? text : text.parentElement!);
          whole.setEndAfter(element.lastChild!);
          const label = whole.getBoundingClientRect();
          const icon = element.querySelector('svg')?.getBoundingClientRect();
          return {
            fontSize: parseFloat(getComputedStyle(element).fontSize),
            horizontalOffset: Math.abs(
              ((icon?.left ?? label.left) + label.right) / 2 - (box.left + box.right) / 2,
            ),
            verticalOffset: Math.abs((label.top + label.bottom - box.top - box.bottom) / 2),
            iconOffset: icon ? Math.abs((icon.top + icon.bottom - box.top - box.bottom) / 2) : 0,
            wraps: range.getClientRects().length > 1,
          };
        });
      const geometry = await measure();
      expect(geometry.fontSize).toBeGreaterThanOrEqual(15);
      expect(geometry.horizontalOffset).toBeLessThan(1.5);
      expect(geometry.verticalOffset).toBeLessThan(1.5);
      expect(geometry.iconOffset).toBeLessThan(1.5);
      if (typeof name !== 'string' && name.source.startsWith('^Practice')) {
        await button.evaluate((element) => {
          element.style.maxWidth = '136px';
        });
        const wrapped = await measure();
        expect(wrapped.wraps).toBe(true);
        expect(wrapped.horizontalOffset).toBeLessThan(1.5);
        expect(wrapped.verticalOffset).toBeLessThan(1.5);
        await button.evaluate((element) => {
          element.style.removeProperty('max-width');
        });
      }
    }
    await page.screenshot({ path: info.outputPath('results-buttons.png') });
  });
});
