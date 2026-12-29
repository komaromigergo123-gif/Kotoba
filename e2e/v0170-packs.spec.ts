import {
  test,
  addStarter,
  confirmDialog,
  customPractice,
  expect,
  openMore,
  readTable,
  type Locator,
  type Page,
} from './fixtures';
import { guidedFixture } from '../src/guided/fixture';
import { seedPack } from './exam-fixture';
import type { Example, Pack, Word } from '../src/domain/models';

// v0.17.0 packs, imports and everyday navigation (owner issue #22, decisions 48-58, 68-76).
// Synthetic data and emulated viewports only.
const phones = [
  { width: 320, height: 568 },
  { width: 360, height: 640 },
  { width: 390, height: 844 },
  { width: 425, height: 900 },
];
const packFixture = (count: number) => {
  const { settings, ...rest } = guidedFixture(count);
  return { ...rest, settings: { ...settings, config: { ...settings.config, maxRetries: 1 } } };
};
const noOverflow = async (page: Page) =>
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
  ).toBeLessThanOrEqual(0);
const setTheme = async (page: Page, theme: 'dark' | 'light') => {
  await page.goto('/settings?section=appearance');
  await page.getByLabel('Theme', { exact: true }).selectOption(theme);
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
};
const importFile = async (page: Page, name: string, text: string) =>
  page
    .getByRole('dialog', { name: 'Import' })
    .getByLabel('Import file')
    .setInputFiles({
      name,
      mimeType: 'text/plain',
      buffer: Buffer.from(text, 'utf8'),
    });

test.describe('first use', () => {
  test('empty Home offers Create pack and Import first, starter content second (68, 57)', async ({
    page,
  }) => {
    await page.goto('/');
    const hero = page.locator('.learning-hero');
    await expect(hero.locator('.btn-primary')).toHaveText('Create pack');
    await expect(hero.getByRole('link', { name: 'Import', exact: true })).toBeVisible();
    await expect(hero.getByRole('button', { name: 'Add starter collection' })).toHaveClass(
      /btn-ghost/,
    );
    await hero.getByRole('button', { name: 'Create pack' }).click();
    await page.getByLabel('Pack name').fill('First words');
    await page.getByRole('button', { name: 'Save pack' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'First words' })).toBeVisible();
    const card = page.locator('.pack-card');
    await expect(card.getByRole('button', { name: 'Add word', exact: true })).toBeVisible();
    // Import from the pack adds to this pack.
    await card.getByRole('link', { name: 'Import', exact: true }).click();
    await page.getByLabel('Or paste words').fill('食べる, たべる, to eat; to live on\n犬, , dog');
    await page.getByRole('button', { name: 'Preview words' }).click();
    await page.getByRole('button', { name: 'Preview import' }).click();
    const dialog = page.getByRole('dialog', { name: 'Import' });
    await expect(dialog.getByLabel('Add words to').locator('option:checked')).toHaveText(
      'First words',
    );
    // A kanji word without a reading asks for it instead of guessing.
    await expect(dialog.getByRole('button', { name: 'Confirm import' })).toBeDisabled();
    await dialog.getByLabel('Reading of 犬').fill('いぬ');
    await dialog.getByRole('button', { name: 'Use reading' }).click();
    await dialog.getByRole('button', { name: 'Confirm import' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(card).toContainText('2 words');
    await expect(card.getByRole('button', { name: 'Start learning' })).toBeVisible();
    const words = await readTable<Word>(page, 'words');
    expect(words.map((w) => [w.japanese, w.reading, w.meanings])).toEqual(
      expect.arrayContaining([
        ['食べる', 'たべる', ['to eat', 'to live on']],
        ['犬', 'いぬ', ['dog']],
      ]),
    );
    expect(await readTable<Pack>(page, 'packs')).toHaveLength(1);
  });
});

test.describe('the one Import window (48-52)', () => {
  test('a plain list maps its columns, links six exact matches and joins all eight', async ({
    page,
  }) => {
    await page.goto('/vocabulary');
    const row = (i: number) => `語${i}\tご${i === 0 ? 'ぜろ' : 'いち'.repeat(i)}\tword ${i}`;
    const run = async (lines: string[], pack: string) => {
      await page.getByRole('button', { name: 'Import', exact: true }).click();
      await importFile(page, 'list.txt', ['Word\tReading\tMeaning', ...lines].join('\n'));
      const dialog = page.getByRole('dialog', { name: 'Import' });
      await expect(dialog.getByLabel('The first row names the columns')).toBeChecked();
      await expect(dialog.getByLabel('Column 1 · Word')).toHaveValue('japanese');
      await expect(dialog.getByLabel('Column 2 · Reading')).toHaveValue('reading');
      await expect(dialog.getByLabel('Column 3 · Meaning')).toHaveValue('meaning');
      // A mapping without a meaning cannot continue and says why.
      await dialog.getByLabel('Column 3 · Meaning').selectOption('skip');
      await expect(dialog.getByRole('alert')).toHaveText(
        'Choose which column holds the English meaning.',
      );
      await dialog.getByLabel('Column 3 · Meaning').selectOption('meaning');
      await dialog.getByRole('button', { name: 'Preview import' }).click();
      await dialog.getByLabel('Pack name').fill(pack);
      return dialog;
    };
    const lines = Array.from({ length: 8 }, (_, i) => row(i));
    const first = await run(lines.slice(0, 6), 'Six');
    await first.getByRole('button', { name: 'Confirm import' }).click();
    await expect(first).toHaveCount(0);
    const second = await run(lines, 'Eight');
    await expect(second.locator('.import-outcome')).toContainText('8 words to Eight');
    await expect(second.locator('.import-outcome')).toContainText('2 words created');
    await expect(second.locator('.import-outcome')).toContainText(
      '6 words linked to your library · 6 exact matches',
    );
    await second.getByRole('button', { name: 'Confirm import' }).click();
    await expect(second).toHaveCount(0);
    const packs = await readTable<Pack>(page, 'packs');
    const words = await readTable<Word>(page, 'words');
    expect(words).toHaveLength(8);
    const eight = packs.find((pack) => pack.name === 'Eight')!;
    expect(words.filter((word) => word.packIds.includes(eight.id))).toHaveLength(8);
    // The import can be undone from Import, back to the six words.
    await page.getByRole('button', { name: 'Import', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Import' });
    await expect(dialog.locator('.import-last')).toContainText('Eight');
    await dialog.getByRole('button', { name: 'Undo import' }).click();
    await confirmDialog(page, 'Undo import');
    await expect(dialog.locator('.import-last')).toHaveCount(0);
    expect(await readTable<Word>(page, 'words')).toHaveLength(6);
    expect((await readTable<Pack>(page, 'packs')).map((pack) => pack.name)).toEqual(['Six']);
  });

  test('a spreadsheet update keeps omitted and blank values and clears only by choice', async ({
    page,
  }) => {
    await page.goto('/vocabulary');
    const open = async (csv: string) => {
      await page.getByRole('button', { name: 'Import', exact: true }).click();
      await importFile(page, 'words.csv', csv);
      return page.getByRole('dialog', { name: 'Import' });
    };
    let dialog = await open(
      'id,japanese,reading,meanings,notes,source,tags,notes_hidden\nsky,空,そら,sky; heavens,Private note,Lesson 1,nature; easy,true',
    );
    await dialog.getByRole('button', { name: 'Confirm import' }).click();
    await expect(dialog).toHaveCount(0);
    const saved = (await readTable<Word>(page, 'words'))[0];

    // Cancelling after a preview with removals changes nothing.
    dialog = await open('id,meanings,notes,tags\nsky,sky,,nature');
    await expect(dialog.locator('.import-changes')).toContainText('Removes Meanings: heavens');
    await expect(dialog.locator('.import-changes')).toContainText('Removes Tags: easy');
    await expect(dialog.getByText(/removes saved values from 1 entry/)).toBeVisible();
    await page.keyboard.press('Escape');
    expect((await readTable<Word>(page, 'words'))[0]).toEqual(saved);

    // Blank notes stay; the explicit choice shows and applies the removal.
    dialog = await open('id,notes,source\nsky,,Lesson 2');
    await expect(dialog.locator('.import-changes')).not.toContainText('Private note');
    await dialog.getByLabel('Notes · 1 entry').check();
    await expect(dialog.locator('.import-changes')).toContainText('Removes Notes: “Private note”');
    await dialog.getByLabel('Notes · 1 entry').uncheck();
    await expect(dialog.locator('.import-changes')).not.toContainText('Private note');
    await dialog.getByRole('button', { name: 'Confirm import' }).click();
    await expect(dialog).toHaveCount(0);
    expect((await readTable<Word>(page, 'words'))[0]).toMatchObject({
      meanings: ['sky', 'heavens'],
      notes: 'Private note',
      notesHidden: true,
      tags: ['nature', 'easy'],
      source: 'Lesson 2',
    });

    // An invalid row blocks the import until it is left out; the rest is imported.
    dialog = await open('japanese,reading,meanings\n海,うみ,sea\n山,,mountain');
    await expect(dialog.getByText('Add the reading.')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Confirm import' })).toBeDisabled();
    await dialog.getByRole('button', { name: 'Leave out 1 invalid row' }).click();
    await dialog.getByRole('button', { name: 'Confirm import' }).click();
    await expect(dialog).toHaveCount(0);
    expect((await readTable<Word>(page, 'words')).map((w) => w.japanese).sort()).toEqual(
      ['海', '空'].sort(),
    );
  });

  test('a full backup is named and not imported', async ({ page }) => {
    await page.goto('/packs');
    await page.getByRole('button', { name: 'Import', exact: true }).click();
    await importFile(page, 'kotoba.json', '{"format":"kotoba","version":16}');
    await expect(page.getByRole('dialog').getByRole('alert')).toContainText(
      'Restore it in Settings → Data & backups',
    );
  });
});

test('a shared pack leaves out hidden notes and inactive words unless asked (53, 54, 55)', async ({
  page,
}) => {
  const fixture = packFixture(5);
  fixture.words[0] = { ...fixture.words[0], notes: 'Secret word note', notesHidden: true };
  fixture.words[1] = { ...fixture.words[1], notes: 'Open word note', notesHidden: false };
  fixture.words[2] = { ...fixture.words[2], archived: true };
  const [pack] = fixture.packs;
  await seedPack(page, fixture);
  const readDownload = async (action: () => Promise<void>) => {
    const download = page.waitForEvent('download');
    await action();
    const { readFile } = await import('node:fs/promises');
    return readFile((await (await download).path())!, 'utf8');
  };
  const openExport = async () => {
    await page.goto(`/packs/${pack.id}`);
    await page.getByRole('button', { name: `Manage ${pack.name}` }).click();
    await page.getByRole('button', { name: 'Export pack', exact: true }).click();
    return page.getByRole('dialog', { name: 'Export pack' });
  };
  let dialog = await openExport();
  await expect(dialog).toContainText('4 words');
  await expect(dialog.getByLabel('Include hidden notes (1)')).not.toBeChecked();
  await expect(dialog.getByLabel('Include inactive words (1 archived)')).not.toBeChecked();
  const shared = await readDownload(() =>
    dialog.getByRole('button', { name: 'Export pack', exact: true }).click(),
  );
  expect(shared).toContain('Open word note');
  expect(shared).not.toContain('Secret word note');
  expect(JSON.parse(shared).vocabulary).toHaveLength(4);
  dialog = await openExport();
  await dialog.getByLabel('Include hidden notes (1)').check();
  await expect(dialog).toContainText('Anyone who opens the file can read them.');
  await dialog.getByLabel('Include inactive words (1 archived)').check();
  const full = JSON.parse(
    await readDownload(() =>
      dialog.getByRole('button', { name: 'Export pack', exact: true }).click(),
    ),
  );
  expect(full.vocabulary).toHaveLength(5);
  expect(JSON.stringify(full)).toContain('"notesHidden":true');

  // Spreadsheets say what they hold; hidden notes can be left out.
  await page.goto('/vocabulary');
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Export vocabulary' });
  await expect(sheet.getByRole('button', { name: /CSV/ })).toContainText(
    'Words only, without example sentences',
  );
  await expect(sheet.getByRole('button', { name: /XLSX/ })).toContainText(
    'Words and example sentences',
  );
  await sheet.getByLabel(/^Include hidden notes \(1\)/).uncheck();
  const csv = await readDownload(() => sheet.getByRole('button', { name: /CSV/ }).click());
  expect(csv).toContain('Open word note');
  expect(csv).not.toContain('Secret word note');
});

test('Packs lists every pack, filters by folder and tells same-name packs apart (56, 58)', async ({
  page,
}) => {
  await page.goto('/packs');
  await expect(page.getByText('No packs yet')).toBeVisible();
  await expect(page.getByLabel('Search packs')).toHaveCount(0);
  for (const name of ['Course one', 'Course two']) {
    await page.goto('/packs');
    await page.getByRole('button', { name: 'New folder' }).click();
    await page.getByLabel('Folder name').fill(name);
    await page.getByRole('button', { name: 'Save folder' }).click();
    await page
      .getByRole('navigation', { name: 'Folders' })
      .getByRole('link', { name, exact: true })
      .click();
    await page.getByRole('button', { name: 'New pack' }).click();
    await page.getByLabel('Pack name').fill('Basics');
    await page.getByRole('button', { name: 'Save pack' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Basics' })).toBeVisible();
  }
  await page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('link', { name: 'Packs' })
    .click();
  const cards = page.locator('.pack-card');
  // The main navigation retains Course two after visiting its pack details.
  const folderNav = page.getByRole('navigation', { name: 'Folders' });
  await expect(folderNav.getByRole('link', { name: 'Course two', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(cards).toHaveCount(1);
  await folderNav.getByRole('link', { name: 'All packs', exact: true }).click();
  await expect(cards).toHaveCount(2);
  await expect(page.getByText('Course one · 0 words')).toBeVisible();
  await page.getByLabel('Search packs').fill('course two');
  await expect(cards).toHaveCount(1);
  await page.getByLabel('Search packs').fill('nothing here');
  await expect(page.getByText('No matching packs')).toBeVisible();
  await page.getByRole('button', { name: 'Clear search' }).click();
  await expect(cards).toHaveCount(2);

  // Vocabulary's filter names both; Add word starts in the filtered pack and is remembered.
  await page.goto('/vocabulary');
  await expect(page.getByText('No words here yet')).toBeVisible();
  const filter = page.locator('.desktop-filters').getByLabel('Filter pack');
  await expect(filter.locator('option')).toHaveCount(3);
  expect((await filter.locator('option').allTextContents()).sort()).toEqual([
    'All packs',
    'Course one / Basics',
    'Course two / Basics',
  ]);
  await filter.selectOption({ label: 'Course two / Basics' });
  const add = async (japanese: string, reading: string, meaning: string) => {
    await page.getByRole('button', { name: 'Add word', exact: true }).first().click();
    const editor = page.getByRole('dialog', { name: 'Add word' });
    await editor.getByRole('textbox', { name: 'Japanese', exact: true }).fill(japanese);
    await editor.getByRole('textbox', { name: 'Reading', exact: true }).fill(reading);
    const sentence = editor.getByRole('button', { name: 'Add sentence' });
    await expect(sentence).toBeDisabled();
    await editor.getByRole('textbox', { name: 'New meaning' }).fill(meaning);
    // A typed first meaning is enough for Add sentence, before Enter or Add.
    await expect(sentence).toBeEnabled();
    await expect(editor.getByText('Course two / Basics')).toBeVisible();
    return editor;
  };
  let editor = await add('ねこ', 'ねこ', 'cat');
  await editor.getByRole('button', { name: 'Add sentence' }).click();
  await expect(page.getByLabel('Japanese sentence')).toBeVisible();
  await page.getByLabel('Japanese sentence').fill('ねこがいる。');
  await page.getByLabel('English translation').fill('There is a cat.');
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await editor.getByRole('button', { name: 'Add word', exact: true }).click();
  await expect(editor).toHaveCount(0);
  await page.reload();
  editor = await add('いぬ', 'いぬ', 'dog');
  await editor.getByRole('button', { name: 'Add word', exact: true }).click();
  await expect(editor).toHaveCount(0);
  const packs = await readTable<Pack>(page, 'packs');
  const folders = await readTable<{ id: string; name: string }>(page, 'folders');
  const two = packs.find(
    (pack) => folders.find((folder) => folder.id === pack.folderId)?.name === 'Course two',
  )!;
  for (const word of await readTable<Word>(page, 'words')) expect(word.packIds).toEqual([two.id]);
  expect((await readTable<Example>(page, 'examples'))[0].japanese).toBe('ねこがいる。');
  // No results are not an empty library.
  await page.getByLabel('Search vocabulary').fill('zzz');
  await expect(page.getByText('No matching words')).toBeVisible();
  await page.getByRole('button', { name: 'Show all words' }).click();
  await expect(page.locator('.word-link')).toHaveCount(2);
});

test('common bulk actions stay in view and only applicable ones are offered (76)', async ({
  page,
}) => {
  await addStarter(page);
  await page.goto('/vocabulary');
  await page.locator('.vocab-select input').first().check();
  const bulk = page.locator('.bulk');
  await expect(bulk.getByRole('button')).toHaveText([
    'Practice selected',
    'Add to pack',
    'Edit tags',
    'More actions',
    'Clear',
  ]);
  const more = async () => {
    await bulk.getByRole('button', { name: 'More actions' }).click();
    return page.getByRole('group', { name: 'More actions for the selection' });
  };
  await expect((await more()).getByRole('button')).toHaveText([
    'Familiarize selected',
    'Archive selected',
    'Permanently delete selected',
  ]);
  await page.getByRole('button', { name: 'Archive selected' }).click();
  await confirmDialog(page, 'Archive');
  await page.getByRole('button', { name: 'Show archived' }).click();
  await page.locator('.vocab-select input').first().check();
  await expect(bulk.getByRole('button', { name: 'Practice selected' })).toHaveCount(0);
  await expect((await more()).getByRole('button')).toHaveText([
    'Restore selected',
    'Permanently delete selected',
  ]);
});

test('Overview informs and edits: no launch anywhere, exclusion and reinstatement (69)', async ({
  page,
}) => {
  const fixture = packFixture(6);
  await seedPack(page, fixture);
  await page.goto(`/packs/${fixture.packs[0].id}/overview`);
  const panel = page.getByRole('tabpanel');
  for (const tab of ['Progress', 'Difficult', 'Exams', 'Excluded']) {
    await page.getByRole('tab', { name: new RegExp(`^${tab}`) }).click();
    await expect(panel.getByRole('button', { name: /practice|retake|start|resume/i })).toHaveCount(
      0,
    );
    await expect(panel.getByRole('link', { name: /practice|retake|start|resume/i })).toHaveCount(0);
  }
  await page.getByRole('tab', { name: /^Difficult/ }).click();
  await expect(panel).toContainText('use Practice difficult words on the pack card');
  await page.getByRole('tab', { name: 'Progress' }).click();
  await page.getByLabel('Search words').fill(fixture.words[0].japanese);
  await page.locator('.preparation-edit').first().click();
  await page.getByRole('button', { name: 'Exclude from practice' }).click();
  await confirmDialog(page, 'Exclude');
  await expect(page.locator('.overview-subtitle')).toContainText('5 words');
  await page.getByRole('tab', { name: /^Excluded/ }).click();
  await expect(panel.getByRole('heading', { name: 'Excluded words 1' })).toBeVisible();
  await panel.getByRole('button', { name: /^Restore/ }).click();
  await expect(page.locator('.overview-subtitle')).toContainText('6 words');
});

test.describe('phones', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test('one navigation row with More, four Overview tabs and no overflow (70, 71)', async ({
    page,
  }) => {
    const fixture = packFixture(6);
    await seedPack(page, fixture);
    for (const theme of ['dark', 'light'] as const) {
      await setTheme(page, theme);
      for (const viewport of phones) {
        await page.setViewportSize(viewport);
        await page.goto(`/packs/${fixture.packs[0].id}/overview`);
        const nav = page.locator('.sidebar nav > :is(a, button)');
        await expect(nav).toHaveText(['Home', 'Practice', 'Vocabulary', 'Packs', 'More']);
        const items = await nav.evaluateAll((nodes) =>
          nodes.map((node) => {
            const box = node.getBoundingClientRect();
            const range = document.createRange();
            range.selectNodeContents(node.lastChild!);
            return {
              top: box.top,
              bottom: box.bottom,
              left: box.left,
              right: box.right,
              text: range.getBoundingClientRect(),
              lines: range.getClientRects().length,
            };
          }),
        );
        expect(new Set(items.map((item) => item.top)).size).toBe(1);
        for (const [i, item] of items.entries()) {
          expect(item.lines).toBe(1);
          expect(item.bottom - item.top).toBeGreaterThanOrEqual(44);
          expect(item.right - item.left).toBeGreaterThanOrEqual(44);
          expect(item.text.left).toBeGreaterThanOrEqual(item.left);
          expect(item.text.right).toBeLessThanOrEqual(item.right);
          if (i) expect(item.left).toBeGreaterThanOrEqual(items[i - 1].right - 0.5);
        }
        const tabs = page.getByRole('tab');
        await expect(tabs).toHaveCount(4);
        const strip = page.locator('.overview-tabs');
        expect(await strip.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0);
        for (const tab of await tabs.all()) {
          const box = (await tab.boundingBox())!;
          expect(box.x).toBeGreaterThanOrEqual(0);
          expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
          expect(box.height).toBeGreaterThanOrEqual(44);
          expect(await tab.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0);
        }
        await expect(page.locator('.tab-count').first()).toBeHidden();
        await noOverflow(page);
        for (const route of ['/', '/packs', '/vocabulary', '/practice', '/statistics']) {
          await page.goto(route);
          await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
          await noOverflow(page);
        }
      }
    }
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/');
    const button = page.locator('.sidebar').getByRole('button', { name: 'More', exact: true });
    await button.click();
    const sheet = page.getByRole('dialog', { name: 'More' });
    await expect(sheet.getByRole('link')).toHaveText(['Statistics', 'Settings']);
    // Within thumb reach, directly above the navigation.
    const box = (await sheet.boundingBox())!;
    const bar = (await page.locator('.sidebar').boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(bar.y);
    expect(bar.y - (box.y + box.height)).toBeLessThan(24);
    await page.keyboard.press('Escape');
    await expect(button).toBeFocused();
    await openMore(page, 'Statistics');
    await expect(page.getByRole('heading', { name: 'Statistics', exact: true })).toBeVisible();
    await expect(button).toHaveClass('active');
  });

  test('no Keyboard settings or shortcut hints, in landscape too (74)', async ({ page }) => {
    await addStarter(page);
    for (const viewport of [
      { width: 390, height: 844 },
      { width: 844, height: 390 },
      { width: 932, height: 430 },
    ]) {
      await page.setViewportSize(viewport);
      await page.goto('/settings?section=keyboard');
      await expect(page).toHaveURL(/\/settings$/);
      const list = page.getByRole('navigation', { name: 'Settings sections' });
      await expect(list.getByRole('link')).toHaveText([
        'Appearance',
        'Study preferences',
        'Audio',
        'Data & backups',
        'Account',
        'About Kotoba',
      ]);
      await list.getByRole('link', { name: 'Study preferences' }).click();
      await expect(page.getByLabel('Word readings')).toBeVisible();
      await expect(page.locator('.settings-content')).not.toContainText(/Alt|shortcut/i);
      await page.getByRole('button', { name: 'Settings', exact: true }).click();
      await expect(list).toBeVisible();
      if (viewport.width > 600) {
        // Every destination fits the short sidebar.
        for (const link of await page.locator('.sidebar nav a').all()) {
          const box = (await link.boundingBox())!;
          expect(box.height).toBeGreaterThanOrEqual(44);
          expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
        }
      }
    }
    await page.setViewportSize({ width: 844, height: 390 });
    const setup = await customPractice(page, ['Type the meaning'], { count: 1 });
    await setup.getByRole('button', { name: 'Start practice', exact: true }).click();
    await expect(page.locator('.practice-active')).toBeVisible();
    await expect(page.locator('.practice-active kbd')).toHaveCount(0);
    // A connected keyboard still works with the saved bindings.
    const answer = page.getByLabel('Your answer');
    await answer.focus();
    await answer.pressSequentially('synthetic');
    await page.keyboard.press('Enter');
    await expect(page.locator('.feedback')).toBeVisible();
  });

  test('Import, export and bulk actions fit the narrowest phone', async ({ page }) => {
    await addStarter(page);
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/vocabulary');
    await page.getByRole('button', { name: 'Import', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Import' });
    const fits = async () =>
      expect(
        await dialog.evaluate((node) => node.scrollWidth - node.clientWidth),
      ).toBeLessThanOrEqual(0);
    await fits();
    await page.getByLabel('Or paste words').fill('雲,くも,cloud\n雪,ゆき,snow');
    await page.getByRole('button', { name: 'Preview words' }).click();
    await fits();
    await page.getByRole('button', { name: 'Preview import' }).click();
    await fits();
    const confirm = dialog.getByRole('button', { name: 'Confirm import' });
    await confirm.scrollIntoViewIfNeeded();
    expect((await confirm.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await confirm.click();
    await expect(dialog).toHaveCount(0);
    await noOverflow(page);
  });
});

test('desktop keeps Keyboard settings and shortcut hints (74)', async ({ page }) => {
  await addStarter(page);
  await page.goto('/settings?section=keyboard');
  await expect(page.locator('.shortcut-group').first()).toBeVisible();
  await expect(page.locator('.sidebar').getByRole('link', { name: 'Statistics' })).toBeVisible();
  await expect(page.locator('.sidebar').getByRole('button', { name: 'More' })).toHaveCount(0);
  const setup = await customPractice(page, ['Type the meaning'], { count: 1 });
  await setup.getByRole('button', { name: 'Start practice', exact: true }).click();
  await expect(page.locator('.practice-active kbd').first()).toBeVisible();
});

/** WCAG contrast of an element's text against its own background, as painted. */
const contrast = (locator: Locator) =>
  locator.evaluate((node) => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const context = canvas.getContext('2d', { willReadFrequently: true })!;
    const paint = (color: string, base: number[]) => {
      context.fillStyle = `rgb(${base.join(',')})`;
      context.fillRect(0, 0, 1, 1);
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
    };
    const chain: Element[] = [];
    for (let at: Element | null = node; at; at = at.parentElement) chain.unshift(at);
    let back = [255, 255, 255];
    for (const element of chain.slice(0, -1))
      back = paint(getComputedStyle(element).backgroundColor, back);
    const style = getComputedStyle(node);
    const surface = paint(style.backgroundColor, back);
    const ink = paint(style.color, surface);
    // Opacity blends the finished control with what lies behind it.
    const opacity = Number(style.opacity);
    const blend = (color: number[]) =>
      color.map((value, i) => value * opacity + back[i] * (1 - opacity));
    const luminance = (color: number[]) =>
      color
        .map((value) => value / 255)
        .map((value) => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4))
        .reduce((sum, value, i) => sum + value * [0.2126, 0.7152, 0.0722][i], 0);
    const [a, b] = [luminance(blend(ink)), luminance(blend(surface))].sort((x, y) => y - x);
    return (a + 0.05) / (b + 0.05);
  });

for (const theme of ['dark', 'light'] as const)
  test(`button text is readable at rest, on hover, pressed and focused (${theme})`, async ({
    page,
  }) => {
    await setTheme(page, theme);
    await page.goto('/packs');
    await page.addStyleTag({ content: '*{transition:none!important}' });
    const measured: Record<string, number> = {};
    for (const [name, button] of [
      ['primary', page.getByRole('button', { name: 'New pack' })],
      ['secondary', page.getByRole('button', { name: 'New folder' })],
    ] as const) {
      await page.mouse.move(0, 0);
      measured[`${name} rest`] = await contrast(button);
      await button.hover();
      measured[`${name} hover`] = await contrast(button);
      await page.mouse.down();
      measured[`${name} pressed`] = await contrast(button);
      // Release elsewhere, so the press is not a click.
      await page.mouse.move(0, 0);
      await page.mouse.up();
      await page.keyboard.press('Tab');
      await button.focus();
      measured[`${name} focus`] = await contrast(button);
      const outline = await button.evaluate((node) => {
        const style = getComputedStyle(node);
        return { style: style.outlineStyle, width: parseFloat(style.outlineWidth) };
      });
      expect(outline.style).toBe('solid');
      expect(outline.width).toBeGreaterThanOrEqual(2);
    }
    for (const [state, ratio] of Object.entries(measured))
      expect(ratio, `${theme} ${state}`).toBeGreaterThanOrEqual(4.5);
    // Disabled controls are exempt from the 4.5 minimum but stay legible.
    await page.getByRole('button', { name: 'Import', exact: true }).click();
    const disabled = page.getByRole('button', { name: 'Preview words' });
    await expect(disabled).toBeDisabled();
    measured.disabled = await contrast(disabled);
    expect(measured.disabled).toBeGreaterThanOrEqual(2);
    test.info().annotations.push({ type: 'contrast', description: JSON.stringify(measured) });
    console.log(theme, JSON.stringify(measured));
  });
