import { mkdirSync } from 'node:fs';
import {
  addChip,
  archiveOthers,
  chips,
  confirmDialog,
  customPractice,
  expect,
  readTable,
  test,
  type Locator,
  type Page,
} from './fixtures';
import type { Attempt, Example, Word } from '../src/domain/models';

// v0.17.0 (owner issue #22, editors): Back closes one level, unsaved drafts survive a reload, the
// duplicate comparison, one renderer for practice and previews, guided cues clear of the action
// bar, the hidden note's live draft, words written alike and kana answers. Synthetic data only.

const shots = process.env.KOTOBA_SHOTS ?? 'artifacts/v0170-editors';
mkdirSync(shots, { recursive: true });
const desktop = { width: 1440, height: 900 };
const t = '2024-01-01T00:00:00.000Z';
const word = (id: string, japanese: string, reading: string, meanings: string[], extra = {}) =>
  ({
    id,
    japanese,
    reading,
    meanings,
    readings: [],
    acceptedJapanese: [],
    notes: '',
    source: '',
    tags: [],
    packIds: ['pack-a'],
    createdAt: t,
    updatedAt: t,
    archived: false,
    ...extra,
  }) as Word;
const save = word('w-save', '救う', 'すくう', ['save (someone)', 'rescue'], {
  meaningDetails: [{ id: 'sense-save', meaning: 'save (someone)', acceptedAnswers: [] }],
  notes: 'Saved note',
});
const words = [
  save,
  word('w-water', '水', 'みず', ['water']),
  word('w-book', '本', 'ほん', ['book']),
  word('w-eat', '食べる', 'たべる', ['to eat']),
  word('w-dog', '犬', 'いぬ', ['dog']),
  word('w-ninki', '人気', 'にんき', ['popularity']),
  word('w-hitoke', '人気', 'ひとけ', ['sign of life']),
];
const blank = (id: string, before: string, surface: string, after: string, translation: string) =>
  ({
    id,
    japanese: before + surface + after,
    translation,
    vocabularyIds: ['w-save'],
    targetVocabularyId: 'w-save',
    targetSurface: surface,
    segments: [
      { text: before, blank: false, acceptedAnswers: [] },
      { text: surface, blank: true, acceptedAnswers: [surface] },
      { text: after, blank: false, acceptedAnswers: [] },
    ],
  }) as Example;
const hero = blank('ex-hero', '勇者は村人を', '救った', '。', 'The hero saved the villager.');
const cat = blank('ex-cat', '猫を', '救った', '。', 'I saved the cat.');

async function put(page: Page, rows: Record<string, unknown[]>) {
  await page.evaluate(
    (rows) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('kotoba');
        open.onsuccess = () => {
          const tx = open.result.transaction(Object.keys(rows), 'readwrite');
          for (const [table, list] of Object.entries(rows))
            for (const row of list) tx.objectStore(table).put(row);
          tx.oncomplete = () => {
            open.result.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    rows,
  );
}
async function seed(page: Page, examples: Example[] = [hero, cat], library = words) {
  await page.goto('/');
  await page.getByRole('heading', { name: 'Home', exact: true }).waitFor();
  await put(page, {
    packs: [{ id: 'pack-a', name: 'Pack A', description: '', starter: false }],
    words: library,
    examples,
  });
}
async function openEditWord(page: Page, japanese: string) {
  await page.goto('/vocabulary');
  await page.getByLabel('Search vocabulary').fill(japanese);
  await page
    .getByRole('button', { name: `Edit ${japanese}`, exact: true })
    .first()
    .click();
  await expect(page.getByRole('dialog', { name: 'Edit word' })).toBeVisible();
  return page.locator('.editor-dialog');
}
const storedWord = async (page: Page, id: string) =>
  (await readTable<Word>(page, 'words')).find((item) => item.id === id)!;
const storedExample = async (page: Page, id: string) =>
  (await readTable<Example>(page, 'examples')).find((item) => item.id === id);
const theme = async (page: Page, value: 'dark' | 'light') => {
  await page.evaluate((value) => (document.documentElement.dataset.theme = value), value);
  await page.waitForTimeout(250);
};
const both = async (page: Page, name: string) => {
  for (const value of ['dark', 'light'] as const) {
    await theme(page, value);
    await page.screenshot({ path: `${shots}/${name}-${value}.png` });
  }
};
const learning = async (page: Page) => {
  const counts: Record<string, number> = {};
  for (const table of ['attempts', 'sessions', 'studyTime', 'undoCheckpoints'])
    counts[table] = (await readTable(page, table)).length;
  return counts;
};
const title = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true });

/** The control and the 5 px ring around it are inside the window and under nothing. */
async function expectUnobscured(control: Locator) {
  await expect
    .poll(() =>
      control.evaluate((node) => {
        const r = node.getBoundingClientRect();
        const ring = 5;
        if (r.top < ring || r.bottom + ring > innerHeight) return 'outside the window';
        for (const selector of ['.dialog-header', '.editor-actions', '.editor-side']) {
          const cover = node.closest('.editor-dialog')?.querySelector(selector);
          if (!cover || cover.contains(node)) continue;
          const c = cover.getBoundingClientRect();
          if (
            c.width &&
            c.height &&
            r.left < c.right &&
            c.left < r.right &&
            r.top - ring < c.bottom - 0.5 &&
            c.top + 0.5 < r.bottom + ring
          )
            return `under ${selector}`;
        }
        // Every point a finger can hit belongs to the control.
        for (const x of [r.left + 3, r.left + r.width / 2, r.right - 3])
          for (const y of [r.top + 3, r.top + r.height / 2, r.bottom - 3]) {
            const hit = document.elementFromPoint(x, y);
            if (!hit || !(node.contains(hit) || hit.contains(node))) return `hit ${hit?.className}`;
          }
        return 'clear';
      }),
    )
    .toBe('clear');
}

test.beforeEach(async ({ page }) => {
  await page.route('https://*.supabase.co/**', (r) => r.abort());
});

test('35A browser Back closes one level at a time and asks before losing edits', async ({
  page,
}) => {
  await page.setViewportSize(desktop);
  await seed(page);
  await page.goto('/packs');
  await page.getByRole('link', { name: 'Vocabulary', exact: true }).first().click();
  await page.getByLabel('Search vocabulary').fill('救う');
  const open = page.getByRole('button', { name: 'Edit 救う', exact: true }).first();
  await open.click();
  const editor = page.locator('.editor-dialog');
  await editor.getByRole('button', { name: /^Edit sentence 勇者/ }).click();
  await editor.getByRole('button', { name: 'Change blank', exact: true }).click();
  await expect(editor.locator('.blank-picker')).toBeVisible();
  // The picker, the sentence, the word window: one step each, without leaving the page.
  await page.goBack();
  await expect(editor.locator('.blank-picker')).toHaveCount(0);
  await expect(title(page, 'Edit sentence')).toBeVisible();
  await page.goBack();
  await expect(title(page, 'Edit word')).toBeVisible();
  // A pending chip is an unsaved change; Back asks, a second Back cancels the question.
  await editor.getByRole('button', { name: 'Add meaning', exact: true }).click();
  await editor.getByRole('textbox', { name: 'New meaning' }).fill('salvage');
  await page.goBack();
  await expect(title(page, 'Discard changes?')).toBeVisible();
  await page.goBack();
  await expect(title(page, 'Discard changes?')).toHaveCount(0);
  await expect(title(page, 'Edit word')).toBeVisible();
  // Two Backs with nothing rendered between them never leave the page with an editor open.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const second = () => {
          addEventListener('popstate', () => resolve(), { once: true });
          history.back();
        };
        addEventListener('popstate', second, { once: true });
        history.back();
      }),
  );
  await expect(page).toHaveURL(/\/vocabulary$/);
  await expect(editor).toBeVisible();
  const question = title(page, 'Discard changes?');
  if (await question.isVisible())
    await page.locator('.confirm-dialog').getByRole('button', { name: 'Cancel' }).click();
  await page.goBack();
  await confirmDialog(page, 'Discard changes');
  await expect(editor).toHaveCount(0);
  await expect(page).toHaveURL(/\/vocabulary$/);
  await expect(page.getByLabel('Search vocabulary')).toHaveValue('救う');
  expect((await storedWord(page, 'w-save')).meanings).toEqual(save.meanings);
  // Closed in another way, the window leaves no dead step behind: Back leaves the page.
  await open.click();
  await expect(title(page, 'Edit word')).toBeVisible();
  await editor.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(editor).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(/\/packs/);
  await page.goForward();
  await expect(page).toHaveURL(/\/vocabulary$/);
});

test('35A nested edits: Cancel asks, Escape asks, Done keeps them; phones close the preview first', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seed(page);
  const editor = await openEditWord(page, '救う');
  await editor.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(editor.locator('.editor-preview')).toBeVisible();
  await page.goBack();
  await expect(editor.locator('.editor-main')).toBeVisible();
  await expect(title(page, 'Edit word')).toBeVisible();
  const row = editor.getByRole('button', { name: /^Edit sentence 勇者/ });
  await row.click();
  await editor.getByLabel('English translation').fill('The hero rescued the villager.');
  await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.locator('.confirm-dialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(editor.getByLabel('English translation')).toHaveValue(
    'The hero rescued the villager.',
  );
  await editor.getByLabel('English translation').press('Escape');
  await expect(title(page, 'Discard changes?')).toBeVisible();
  await page.locator('.confirm-dialog').getByRole('button', { name: 'Cancel' }).click();
  await editor.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(row).toContainText('The hero rescued the villager.');
  // Notes, tags & source asks too.
  await editor.getByRole('button', { name: /^Notes, tags & source/ }).click();
  await editor.getByLabel('Source').fill('A book');
  await page.goBack();
  await confirmDialog(page, 'Discard changes');
  await expect(title(page, 'Edit word')).toBeVisible();
  await editor.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(editor).toHaveCount(0);
  expect((await storedExample(page, 'ex-hero'))!.translation).toBe(
    'The hero rescued the villager.',
  );
  expect((await storedWord(page, 'w-save')).source).toBe('');
});

test('35A 47A a tab outdated by an update refuses to save and its draft survives the reload', async ({
  page,
}) => {
  await page.setViewportSize(desktop);
  await seed(page);
  const editor = await openEditWord(page, '救う');
  await editor.getByRole('button', { name: /^Notes, tags & source/ }).click();
  await editor.getByRole('textbox', { name: /^Note/ }).fill('Heroes do this.');
  await editor.getByRole('checkbox', { name: 'Hide note' }).uncheck();
  await editor.getByRole('button', { name: 'Done', exact: true }).click();
  // Another tab opens the library with a later version of Kotoba.
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const probe = indexedDB.open('kotoba');
        probe.onsuccess = () => {
          const { version } = probe.result;
          probe.result.close();
          const upgrade = indexedDB.open('kotoba', version + 10);
          upgrade.onsuccess = () => {
            upgrade.result.close();
            resolve();
          };
          upgrade.onerror = () => reject(upgrade.error);
        };
      }),
  );
  await expect(page.locator('.outdated-tab')).toBeVisible();
  await editor.getByRole('button', { name: 'Save changes', exact: true }).click();
  // Refused: the editor keeps the draft, and the stored word is as it was.
  await expect(editor.getByRole('button', { name: 'Save changes', exact: true })).toBeVisible();
  expect((await storedWord(page, 'w-save')).notes).not.toBe('Heroes do this.');
  await page.reload();
  const reopened = await openEditWord(page, '救う');
  await expect(reopened.getByText('Your unsaved changes were restored.')).toBeVisible();
  await reopened.getByRole('button', { name: /^Notes, tags & source/ }).click();
  await expect(reopened.getByRole('textbox', { name: /^Note/ })).toHaveValue('Heroes do this.');
  await expect(reopened.getByRole('checkbox', { name: 'Hide note' })).not.toBeChecked();
});

test('35A a reload keeps an unsaved word, sentence and new word; Save and discard forget them', async ({
  page,
}) => {
  await page.setViewportSize(desktop);
  await seed(page);
  let editor = await openEditWord(page, '救う');
  await addChip(editor, 'meaning', 'salvage');
  await editor.getByRole('button', { name: 'Add accepted answer', exact: true }).click();
  await editor.getByRole('textbox', { name: 'Accepted answer' }).fill('aid');
  await page.reload();
  editor = await openEditWord(page, '救う');
  await expect(editor.getByText('Your unsaved changes were restored.')).toBeVisible();
  await expect(chips(editor, 'English meanings')).toHaveText([
    'save (someone)',
    'rescue',
    'salvage',
  ]);
  await expect(editor.getByRole('textbox', { name: 'Accepted answer' })).toHaveValue('aid');
  await both(page, 'draft-restored-desktop');
  await editor.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(editor).toHaveCount(0);
  const saved = await storedWord(page, 'w-save');
  expect(saved.meanings).toEqual(['save (someone)', 'rescue', 'salvage']);
  expect(JSON.stringify(saved.meaningDetails)).toContain('aid');
  editor = await openEditWord(page, '救う');
  await expect(editor.locator('.draft-notice')).toHaveCount(0);
  // A new word with its new sentence.
  await editor.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'Add word', exact: true }).first().click();
  await editor.getByLabel('Japanese', { exact: true }).fill('試練');
  await editor.getByLabel('Reading', { exact: true }).fill('しれん');
  await addChip(editor, 'meaning', 'trial');
  await editor.getByRole('button', { name: 'Add sentence', exact: true }).click();
  await editor.getByLabel('Japanese sentence').fill('厳しい試練だ。');
  await editor.getByLabel('English translation').fill('It is a severe trial.');
  await editor.getByRole('button', { name: 'Done', exact: true }).click();
  await page.reload();
  await page.getByRole('button', { name: 'Add word', exact: true }).first().click();
  await expect(editor.getByRole('button', { name: /^Edit sentence 厳しい/ })).toBeVisible();
  await editor.getByRole('button', { name: 'Add word', exact: true }).click();
  await expect(editor).toHaveCount(0);
  const added = (await readTable<Word>(page, 'words')).find((w) => w.japanese === '試練')!;
  const sentence = (await readTable<Example>(page, 'examples')).find((e) =>
    e.vocabularyIds.includes(added.id),
  )!;
  expect(sentence.targetVocabularyId).toBe(added.id);
  expect(sentence.targetSurface).toBe('試練');
  // Changed since: nothing is applied without a choice.
  editor = await openEditWord(page, '水');
  await editor.getByLabel('Reading', { exact: true }).fill('みづ');
  await page.reload();
  await put(page, { words: [{ ...words[1], notes: 'Changed elsewhere' }] });
  editor = await openEditWord(page, '水');
  await expect(editor.getByLabel('Reading', { exact: true })).toHaveValue('みず');
  await editor.getByRole('button', { name: 'Restore my changes', exact: true }).click();
  await expect(editor.getByLabel('Reading', { exact: true })).toHaveValue('みづ');
  await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
  await confirmDialog(page, 'Discard changes');
  editor = await openEditWord(page, '水');
  await expect(editor.locator('.draft-notice')).toHaveCount(0);
});

test('text left in a chip or an input is saved by the button pressed next, never dropped', async ({
  page,
}) => {
  await page.setViewportSize(desktop);
  await seed(page);
  let editor = await openEditWord(page, '救う');
  await editor.getByRole('button', { name: 'Edit rescue', exact: true }).click();
  await editor.getByRole('textbox', { name: 'Edit rescue' }).fill('deliver');
  await editor.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(editor).toHaveCount(0);
  expect((await storedWord(page, 'w-save')).meanings).toEqual(['save (someone)', 'deliver']);
  editor = await openEditWord(page, '救う');
  // A refused edit keeps the window open with its reason.
  await editor.getByRole('button', { name: 'Edit deliver', exact: true }).click();
  await editor.getByRole('textbox', { name: 'Edit deliver' }).fill('save (someone)');
  await editor.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(editor.getByRole('alert').first()).toContainText('already a meaning');
  await editor.getByRole('textbox', { name: 'Edit deliver' }).press('Escape');
  await editor.getByRole('button', { name: /^Edit sentence 勇者/ }).click();
  await editor.getByRole('button', { name: 'Add accepted answer', exact: true }).click();
  await editor.getByRole('textbox', { name: 'Accepted answer' }).fill('すくった');
  await editor.getByRole('button', { name: 'Done', exact: true }).click();
  await editor.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(editor).toHaveCount(0);
  expect((await storedExample(page, 'ex-hero'))!.segments[1].acceptedAnswers).toEqual([
    '救った',
    'すくった',
  ]);
});

test('52A Add word compares with the existing entry and keeps the chosen additions', async ({
  page,
}) => {
  await page.setViewportSize(desktop);
  await seed(page);
  await page.goto('/vocabulary');
  await page.getByRole('button', { name: 'Add word', exact: true }).first().click();
  const editor = page.locator('.editor-dialog');
  await editor.getByLabel('Japanese', { exact: true }).fill('救う');
  await editor.getByLabel('Reading', { exact: true }).fill('すくう');
  await addChip(editor, 'meaning', 'rescue');
  await addChip(editor, 'meaning', 'deliver');
  await addChip(editor, 'accepted answer', 'help out');
  await editor.getByRole('button', { name: /^Notes, tags & source/ }).click();
  await editor.getByLabel('Notes', { exact: true }).fill('Typed note');
  await editor.getByRole('button', { name: 'Done', exact: true }).click();
  await editor.getByRole('button', { name: 'Add sentence', exact: true }).click();
  await editor.getByLabel('Japanese sentence').fill('人を救う。');
  await editor.getByLabel('English translation').fill('Save people.');
  await editor.getByRole('button', { name: 'Done', exact: true }).click();
  await editor.getByRole('button', { name: 'Add word', exact: true }).click();
  const candidate = editor.locator('.candidate');
  await expect(candidate).toHaveCount(1);
  await expect(candidate.locator('.candidate-saved')).toContainText('Saved note');
  const addition = (name: RegExp) => candidate.getByLabel(name);
  await expect(addition(/Meaning: deliver/)).toBeChecked();
  await expect(addition(/Accepted answer: help out/)).toBeChecked();
  await expect(addition(/Sentence: 人を救う。/)).toBeChecked();
  // Replacing a saved note is never the default.
  await expect(addition(/Note \(replaces the saved one\): Typed note/)).not.toBeChecked();
  await expect(candidate.getByText('rescue', { exact: true })).toHaveCount(0);
  await both(page, 'comparison-desktop');
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 760 });
    await both(page, `comparison-${width}`);
    expect(
      await editor.evaluate((node) => node.scrollWidth - node.clientWidth),
    ).toBeLessThanOrEqual(0);
  }
  await page.setViewportSize(desktop);
  // Back returns to the form with everything typed.
  await page.goBack();
  await expect(chips(editor, 'English meanings')).toHaveText(['rescue', 'deliver']);
  await editor.getByRole('button', { name: 'Add word', exact: true }).click();
  await addition(/Accepted answer: help out/).uncheck();
  await candidate.getByRole('button', { name: 'Use existing entry with 2 additions' }).click();
  await expect(editor).toHaveCount(0);
  const saved = await storedWord(page, 'w-save');
  expect(saved.meanings).toEqual(['save (someone)', 'rescue', 'deliver']);
  expect(saved.meaningDetails![0]).toEqual(save.meaningDetails![0]);
  expect(saved.notes).toBe('Saved note');
  expect((await readTable<Word>(page, 'words')).filter((w) => w.japanese === '救う')).toHaveLength(
    1,
  );
  const added = (await readTable<Example>(page, 'examples')).find(
    (e) => e.japanese === '人を救う。',
  )!;
  expect(added.vocabularyIds).toEqual(['w-save']);
  expect(added.targetVocabularyId).toBe('w-save');
});

test('26B 27A 28A strict matching; Accept once corrects one attempt, Always accept one blank', async ({
  page,
}) => {
  await page.setViewportSize(desktop);
  await seed(page, [hero], [save, words[1], words[2]]);
  // One question, always 救う: only it has a sentence.
  let setup = await customPractice(page, ['Sentence completion']);
  await setup.getByRole('button', { name: 'Start practice', exact: true }).click();
  await page.getByLabel('Your answer').fill('たすけた');
  await page.getByRole('button', { name: /^Check answer/ }).click();
  const feedback = page.locator('.feedback-incorrect');
  await expect(feedback.locator('.accept-scope')).toHaveText(
    'Always accept applies to this blank: 勇者は村人を救った。',
  );
  await expect(feedback.locator('.accept-scope mark')).toHaveText('救った');
  await both(page, 'accept-blank-desktop');
  await feedback.getByRole('button', { name: 'Accept once', exact: true }).click();
  await expect(page.locator('.feedback')).toContainText('Accepted manually');
  expect(await storedExample(page, 'ex-hero')).toEqual(hero);
  let attempts = await readTable<Attempt>(page, 'attempts');
  expect(attempts.map((a) => [a.result, a.automaticResult])).toEqual([['correct', 'incorrect']]);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(async () => (await readTable(page, 'attempts')).length).toBe(0);
  // Always: saved on that blank only, never on the word.
  await page.getByLabel('Your answer').fill('たすけた');
  await page.getByRole('button', { name: /^Check answer/ }).click();
  await feedback.getByRole('button', { name: 'Always accept “たすけた”', exact: true }).click();
  await expect(page.locator('.confirm-dialog')).toContainText(
    'Accepted from now on for this blank only: 勇者は村人を救った。',
  );
  await confirmDialog(page, 'Always accept');
  await expect(page.locator('.feedback')).toContainText('Accepted manually');
  expect((await storedExample(page, 'ex-hero'))!.segments[1].acceptedAnswers).toEqual([
    '救った',
    'たすけた',
  ]);
  const word = await storedWord(page, 'w-save');
  expect([word.meanings, word.meaningDetails, word.acceptedJapanese, word.readings]).toEqual([
    save.meanings,
    save.meaningDetails,
    [],
    [],
  ]);
  attempts = await readTable<Attempt>(page, 'attempts');
  expect(attempts).toHaveLength(1);
  // 救う asks “save (someone)”; “save” is wrong until it is configured.
  await page.goto('/practice');
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const open = indexedDB.open('kotoba');
        open.onsuccess = () => {
          const tx = open.result.transaction('sessions', 'readwrite');
          tx.objectStore('sessions').clear();
          tx.oncomplete = () => resolve();
        };
      }),
  );
  await put(page, { words: [1, 2].map((i) => ({ ...words[i], archived: true })) });
  await page.reload();
  setup = await customPractice(page, ['Type the meaning']);
  await setup.getByRole('button', { name: 'Start practice', exact: true }).click();
  await page.getByLabel('Your answer').fill('save');
  await page.getByRole('button', { name: /^Check answer/ }).click();
  await expect(feedback).toBeVisible();
  await expect(feedback.locator('.accept-scope')).toHaveText('Always accept applies to 救う.');
  await page.setViewportSize({ width: 320, height: 568 });
  await both(page, 'accept-word-320');
});

test('29A words written alike: the reading shows only where the meaning would be ambiguous', async ({
  page,
}) => {
  await page.setViewportSize(desktop);
  await seed(page, [], [words[5], words[6]]);
  let setup = await customPractice(page, ['Type the meaning'], { count: 2 });
  await setup.getByRole('button', { name: 'Start practice', exact: true }).click();
  const hint = page.locator('.prompt-disambiguation');
  await expect(hint).toHaveText(/(にんき|ひとけ)$/);
  await both(page, 'alike-typing-desktop');
  await page.setViewportSize({ width: 320, height: 568 });
  await both(page, 'alike-typing-320');
  await page.setViewportSize(desktop);
  // The other word's meaning is not this word's.
  const popular = (await hint.textContent())!.includes('にんき');
  await page.getByLabel('Your answer').fill(popular ? 'sign of life' : 'popularity');
  await page.getByRole('button', { name: /^Check answer/ }).click();
  await expect(page.locator('.feedback-incorrect .learning-meaning')).toHaveText(
    popular ? 'popularity' : 'sign of life',
  );
  await page.getByRole('button', { name: /^Finish session/ }).click();
  await confirmDialog(page, 'Finish session');
  // A Flashcard asks for the reading: it names the other word's reading, never its own.
  setup = await customPractice(page, ['Flashcards']);
  await setup.getByRole('button', { name: 'Start practice', exact: true }).click();
  await expect(hint).toHaveText(/^Not the word read (にんき|ひとけ)$/);
  const other = (await hint.textContent())!.includes('にんき') ? 'にんき' : 'ひとけ';
  const own = other === 'にんき' ? 'ひとけ' : 'にんき';
  await expect(page.locator('.question-area')).not.toContainText(own);
  await page.getByRole('button', { name: /^Check answer/ }).click();
  await expect(page.locator('.learning-reading')).toContainText(own);
  await expect(hint).toBeHidden();
});

test('30A 31A kana answers are suggested, edited, skipped and only then stored', async ({
  page,
}) => {
  await page.setViewportSize(desktop);
  await seed(page);
  await page.goto('/vocabulary');
  await page.getByRole('button', { name: 'Review kana answers (2)', exact: true }).click();
  const review = page.getByRole('dialog', { name: 'Review kana answers' });
  const rows = review.locator('.kana-review-list > li');
  await expect(rows).toHaveCount(2);
  await expect(rows.first().getByLabel('Kana spelling of 救った')).toHaveValue('すくった');
  await both(page, 'kana-review-desktop');
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 760 });
    await both(page, `kana-review-${width}`);
    expect(
      await review.evaluate((node) => node.scrollWidth - node.clientWidth),
    ).toBeLessThanOrEqual(0);
  }
  // Opening the list changed nothing.
  expect(await storedExample(page, 'ex-hero')).toEqual(hero);
  expect(await storedExample(page, 'ex-cat')).toEqual(cat);
  const first = (await rows.first().locator('.kana-review-sentence').textContent())!;
  const [accepted, skipped] = first === hero.japanese ? [hero, cat] : [cat, hero];
  await rows.first().getByRole('textbox').fill('救');
  await rows.first().getByRole('button', { name: 'Accept', exact: true }).click();
  await expect(rows.first().getByRole('alert')).toHaveText('Use kana only.');
  await rows.first().getByRole('textbox').fill('スクッタ');
  await rows.first().getByRole('button', { name: 'Accept', exact: true }).click();
  await expect(rows).toHaveCount(1);
  expect((await storedExample(page, accepted.id))!.segments[1].acceptedAnswers).toEqual([
    '救った',
    'スクッタ',
  ]);
  await rows.first().getByRole('button', { name: 'Skip', exact: true }).click();
  await expect(review.getByText('Nothing left to review.')).toBeVisible();
  expect(await storedExample(page, skipped.id)).toEqual(skipped);
  await page.reload();
  await page.getByRole('button', { name: 'Review kana answers', exact: true }).click();
  await review.getByRole('button', { name: 'Show skipped sentences (1)' }).click();
  await expect(rows).toHaveCount(1);
});

test('32A a new word is offered a reading and its only exact blank is preselected', async ({
  page,
}) => {
  await page.setViewportSize(desktop);
  await seed(page);
  await page.goto('/vocabulary');
  await page.getByRole('button', { name: 'Add word', exact: true }).first().click();
  const editor = page.locator('.editor-dialog');
  await editor.getByLabel('Japanese', { exact: true }).fill('たいせつ');
  const offer = editor.locator('.reading-suggestion');
  await expect(offer).toContainText('Suggested reading: たいせつ');
  // The bundled dictionary reads kanji; it is offered, never filled in.
  await editor.getByLabel('Japanese', { exact: true }).fill('学校');
  await expect(offer).toContainText('がっこう', { timeout: 30000 });
  await expect(editor.getByLabel('Reading', { exact: true })).toHaveValue('');
  await both(page, 'reading-suggestion-desktop');
  await offer.getByRole('button', { name: 'Use reading', exact: true }).click();
  await expect(editor.getByLabel('Reading', { exact: true })).toHaveValue('がっこう');
  await expect(offer).toHaveCount(0);
  await addChip(editor, 'meaning', 'school');
  await editor.getByRole('button', { name: 'Add sentence', exact: true }).click();
  const practice = editor.getByRole('switch', { name: 'Fill in the blank' });
  const sentence = editor.getByLabel('Japanese sentence');
  for (const [text, on] of [
    ['学校と学校。', 'false'],
    ['小学校です。', 'false'],
    ['学校へ行く。', 'true'],
  ] as const) {
    await sentence.fill(text);
    await expect(practice).toHaveAttribute('aria-checked', on);
  }
  await expect(editor.getByText('Suggested blank: 学校.')).toBeVisible();
  await both(page, 'suggested-blank-desktop');
});

test('77B a preview answers, reveals and restarts like practice and saves nothing', async ({
  page,
}) => {
  await page.setViewportSize(desktop);
  await seed(page, [{ ...hero, distractors: ['笑った', '走った'] }]);
  const before = await learning(page);
  const editor = await openEditWord(page, '救う');
  await editor.getByRole('button', { name: 'Preview', exact: true }).click();
  const preview = editor.locator('.editor-preview');
  const panel = preview.locator('.preview-panel');
  const select = preview.getByLabel('Exercise');
  const restart = preview.getByRole('button', { name: 'Restart preview', exact: true });
  await expect(preview).not.toContainText('not saved');
  // Restart preview is a named button in the header, outside the simulated exercise (v0.17.1).
  await expect(preview.locator('.editor-preview-heading .preview-restart')).toHaveCount(1);
  await expect(restart).toHaveText('Restart preview');
  const pristine = async () => expect(panel.locator('.feedback')).toHaveCount(0);

  await select.selectOption('introduction');
  await panel.getByRole('button', { name: 'Continue', exact: true }).click();
  await panel.getByRole('button', { name: 'Already familiar', exact: true }).click();
  await expect(panel.getByRole('button', { name: 'Already familiar' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(panel).not.toContainText('In practice this choice is saved');
  await restart.click();
  await expect(panel.getByRole('button', { name: 'Continue', exact: true })).toBeVisible();

  await select.selectOption('mental');
  await panel.getByRole('button', { name: 'Check answer', exact: true }).click();
  await panel.getByRole('button', { name: 'Knew it', exact: true }).click();
  await restart.click();
  await expect(panel.getByRole('button', { name: 'Check answer', exact: true })).toBeVisible();

  for (const [id, right, wrong] of [
    ['ja-en-type', 'rescue', 'save'],
    ['reading', 'すくう', 'たすける'],
    ['sentence-completion', '救った', 'すくわない'],
  ] as const) {
    await select.selectOption(id);
    for (const [value, outcome] of [
      [right, 'correct'],
      [wrong, 'incorrect'],
    ]) {
      await panel.getByLabel('Your answer').fill(value);
      await expect(panel.getByLabel('Your answer')).toHaveValue(value);
      await panel.getByRole('button', { name: 'Check answer', exact: true }).click();
      await expect(panel.locator(`.feedback-${outcome}`)).toBeVisible();
      await expect(panel.getByLabel('Your answer')).toBeDisabled();
      await restart.click();
      await pristine();
      await expect(panel.getByLabel('Your answer')).toHaveValue('');
    }
    await panel.getByRole('button', { name: 'Reveal answer', exact: true }).click();
    await expect(panel.locator('.feedback-revealed')).toContainText('Answer revealed');
    await restart.click();
    await pristine();
  }
  for (const id of ['ja-en-choice', 'en-ja-choice', 'sentence-choice']) {
    await select.selectOption(id);
    await panel.locator('.answer-card').first().click();
    await expect(panel.locator('.correct-choice')).toHaveCount(1);
    await restart.click();
    await expect(panel.locator('.correct-choice, .incorrect-choice')).toHaveCount(0);
  }
  await select.selectOption('word-building');
  for (const tile of ['救', 'う'])
    await panel
      .getByRole('group', { name: 'Character tiles' })
      .getByRole('button', { name: tile, exact: true })
      .first()
      .click();
  await panel.getByRole('button', { name: 'Check answer', exact: true }).click();
  await expect(panel.locator('.feedback-correct')).toBeVisible();
  await restart.click();
  await expect(
    panel.getByRole('group', { name: 'Constructed answer' }).getByRole('button'),
  ).toHaveCount(0);

  await select.selectOption('matching');
  const pairs = Object.fromEntries(words.map((w) => [w.japanese, w.meanings[0]]));
  const cards = panel.locator('.japanese-card');
  const total = await cards.count();
  await cards.first().click();
  const first = (await cards.first().locator('span').first().textContent())!;
  await panel
    .locator('.match-card:not(.japanese-card)')
    .filter({
      hasNotText: pairs[first] === 'popularity' ? /popularity|sign of life/ : pairs[first],
    })
    .first()
    .click();
  await expect(panel.getByRole('status')).toContainText('Incorrect pair. Try another pairing.');
  await panel.getByRole('button', { name: 'Reveal answer', exact: true }).click();
  await expect(panel.locator('.feedback-revealed')).toBeVisible();
  await panel.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(cards).toHaveCount(total);
  await restart.click();
  await expect(panel.locator('.matched, .submitted')).toHaveCount(0);
  await both(page, 'preview-matching-desktop');

  // The accepted answers stay outside the exercise and only while they are edited.
  await select.selectOption('ja-en-type');
  await expect(preview.locator('.preview-summary')).toHaveCount(0);
  await editor.getByRole('button', { name: 'Add accepted answer', exact: true }).click();
  await editor.getByRole('textbox', { name: 'Accepted answer' }).fill('save');
  await expect(preview.locator('.preview-summary')).toHaveText(
    /Accepted meanings\s*save \(someone\) \/ rescue \/ save/,
  );
  await expect(panel.locator('.preview-summary')).toHaveCount(0);
  await both(page, 'preview-accepted-desktop');
  await editor.getByLabel('Reading', { exact: true }).focus();
  // Nothing was recorded, and the word is as it was.
  expect(await learning(page)).toEqual(before);
  expect(await storedWord(page, 'w-save')).toEqual(save);
});

test('77B practice and its preview draw the same exercise', async ({ page }) => {
  await page.setViewportSize(desktop);
  await seed(page, [hero], [save]);
  const shape = (locator: Locator) =>
    locator.evaluate((node) => {
      const copy = node.cloneNode(true) as HTMLElement;
      copy
        .querySelectorAll('rt, kbd, .prompt-audio, .learning-reading-actions, .accept-answer')
        .forEach((n) => n.remove());
      // Practice adds only its own actions after the feedback.
      copy
        .querySelectorAll('.feedback-secondary, [data-practice-primary]')
        .forEach((n) => n.remove());
      return [...copy.querySelectorAll('p, .question-prompt, input, strong, blockquote')].map(
        (n) =>
          `${n.tagName}.${n.className.trim()}:${(n.textContent ?? '').replace(/\s+/g, ' ').trim()}`,
      );
    });
  const setup = await customPractice(page, ['Sentence completion']);
  await setup.getByRole('button', { name: 'Start practice', exact: true }).click();
  const practice = page.locator('.question-area');
  await expect(practice).toBeVisible();
  const instruction = await page.locator('.practice-active > .exercise-instruction').innerText();
  expect(instruction).toBe('Complete the sentence using the correct form.');
  const asked = await shape(practice);
  await page.getByLabel('Your answer').fill('ちがう');
  await page.getByRole('button', { name: /^Check answer/ }).click();
  await expect(page.locator('.feedback-incorrect')).toBeVisible();
  const answered = await shape(practice);
  await page.getByRole('button', { name: 'Edit word', exact: true }).click();
  const editor = page.locator('.editor-dialog');
  await editor.getByRole('button', { name: 'Preview', exact: true }).click();
  const panel = editor.locator('.preview-panel .question-area');
  await expect(editor.locator('.preview-panel > .exercise-instruction')).toHaveText(instruction);
  expect(await shape(panel)).toEqual(asked);
  await panel.getByLabel('Your answer').fill('ちがう');
  await panel.getByRole('button', { name: 'Check answer', exact: true }).click();
  await expect(panel.locator('.feedback-incorrect')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Look up ちがう' })).toBeVisible();
  expect(await shape(panel)).toEqual(answered);
});

test('36A 37A a hidden note is drafted live from its first letter, on phones above the keyboard', async ({
  page,
}) => {
  await seed(page, [hero]);
  for (const [width, height, keyboard] of [
    [320, 568, 300],
    [390, 844, 480],
  ] as const) {
    await page.setViewportSize({ width, height });
    const editor = await openEditWord(page, '水');
    for (const kind of ['word', 'sentence'] as const) {
      if (kind === 'word')
        await editor.getByRole('button', { name: /^Notes, tags & source/ }).click();
      else {
        await editor.getByRole('button', { name: 'Add sentence', exact: true }).click();
        await editor.getByLabel('Japanese sentence').fill('水を飲む。');
        await editor.getByLabel('English translation').fill('I drink water.');
      }
      const note = editor.getByLabel(kind === 'word' ? 'Notes' : 'Note (optional)', {
        exact: true,
      });
      await expect(editor.getByLabel('Hide note')).toBeChecked();
      await note.focus();
      // The keyboard opens: a shorter window.
      await page.setViewportSize({ width, height: keyboard });
      await note.pressSequentially('Tip');
      if (kind === 'sentence') {
        const heading = editor.getByRole('heading', { name: 'Add sentence', exact: true });
        await expect(heading).toBeVisible();
        expect(
          await heading.evaluate(
            (node) =>
              node.getBoundingClientRect().height / parseFloat(getComputedStyle(node).lineHeight),
          ),
        ).toBeLessThanOrEqual(2.1);
        await expect(editor.getByRole('button', { name: 'Preview', exact: true })).toBeVisible();
      }
      const draft = editor.locator('.feedback-preview .draft-note');
      await expect(draft).toHaveText('Tip');
      await expect(editor.locator('.note-hidden-cue')).toHaveText('Note hidden in practice');
      await expect
        .poll(() =>
          note.evaluate((node) => {
            const line = node.getBoundingClientRect().top + 10;
            const side = node.closest('.editor-frame')!.querySelector('.editor-side')!;
            return line >= side.getBoundingClientRect().bottom - 1 && line + 24 <= innerHeight;
          }),
        )
        .toBe(true);
      await both(page, `note-draft-${kind}-${width}`);
      // Two toggles: shown as practice shows it, then a draft again, the text unchanged.
      await page.setViewportSize({ width, height });
      const hide = editor.getByLabel('Hide note');
      await hide.uncheck();
      await expect(draft).toHaveCount(0);
      await expect(editor.locator('.feedback-preview')).toContainText('Tip');
      await hide.check();
      await expect(draft).toHaveText('Tip');
      await expect(note).toHaveValue('Tip');
      await editor.getByRole('button', { name: 'Done', exact: true }).click();
      await expect(editor.locator('.feedback-preview')).toHaveCount(0);
    }
    if (width === 320) {
      await editor.getByRole('button', { name: 'Close', exact: true }).click();
      await confirmDialog(page, 'Discard changes');
      continue;
    }
    await editor.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(editor).toHaveCount(0);
  }
  const saved = await storedWord(page, 'w-water');
  expect([saved.notes, saved.notesHidden]).toEqual(['Tip', true]);
  const sentence = (await readTable<Example>(page, 'examples')).find(
    (e) => e.japanese === '水を飲む。',
  )!;
  expect([sentence.explanation, sentence.explanationHidden]).toEqual(['Tip', true]);
  // In practice both stay hidden.
  await put(page, { words: words.slice(0, 1).map((w) => ({ ...w, archived: true })) });
  const setup = await customPractice(page, ['Sentence completion']);
  await setup.getByRole('button', { name: 'Start practice', exact: true }).click();
  await page.getByLabel('Your answer').fill('みず');
  await page.getByRole('button', { name: /^Check answer/ }).click();
  await expect(page.locator('.vocabulary-feedback')).toBeVisible();
  await expect(page.locator('.vocabulary-feedback')).not.toContainText('Tip');
});

test('every cue stays clear of the action bar, also at 320×568 and with the keyboard open', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await seed(page, [
    hero,
    {
      ...hero,
      id: 'ex-plain',
      japanese: '彼は人を救った。',
      segments: [],
      targetSurface: undefined,
      targetVocabularyId: undefined,
      vocabularyIds: ['w-book'],
    },
  ]);
  for (const [width, height] of [
    [320, 568],
    [390, 844],
    [390, 480],
    [844, 390],
  ]) {
    await page.setViewportSize({ width, height });
    const choose = async (editor: Locator, exercise: string) => {
      await editor.getByRole('button', { name: 'Preview', exact: true }).click();
      await editor.locator('.editor-preview').getByLabel('Exercise').selectOption(exercise);
    };
    let editor = await openEditWord(page, '救う');
    // Accepted answers take focus clear of the bar.
    await editor.getByRole('button', { name: 'Add accepted answer', exact: true }).click();
    await expectUnobscured(editor.getByRole('textbox', { name: 'Accepted answer' }));
    // A sentence without a blank, then no sentence at all.
    editor = await openEditWord(page, '本');
    await choose(editor, 'sentence-choice');
    const practice = editor.getByRole('switch', { name: 'Fill in the blank' });
    await expect(practice).toHaveClass(/cue-pulse/);
    await expectUnobscured(practice);
    editor = await openEditWord(page, '犬');
    await choose(editor, 'sentence-completion');
    const add = editor.locator('.add-sentence');
    await expect(add).toHaveClass(/cue-pulse/);
    await expect(editor.locator('.edit-cue')).toBeVisible();
    await expectUnobscured(add);
    // Hide note.
    await editor.getByRole('button', { name: /^Notes, tags & source/ }).click();
    await editor.getByLabel('Notes', { exact: true }).fill('Tip');
    await editor.locator('.note-hidden-cue').click();
    const hide = editor.locator('.hide-note');
    await expect(hide).toHaveClass(/cue-pulse/);
    await expectUnobscured(hide);
    await page.evaluate(() => sessionStorage.clear());
  }
  // Without another usable word: straight from the word to the open wrong-choice field.
  await archiveOthers(page, 'w-save');
  for (const [width, height] of [
    [320, 568],
    [390, 844],
    [390, 480],
    [844, 390],
  ]) {
    await page.setViewportSize({ width, height });
    const editor = await openEditWord(page, '救う');
    await editor.getByRole('button', { name: 'Preview', exact: true }).click();
    await editor.locator('.editor-preview').getByLabel('Exercise').selectOption('sentence-choice');
    const field = editor.locator('[data-edit="choice"] .chip-input');
    await expect(field).toHaveClass(/cue-pulse/);
    await expect(field).toHaveCSS('outline-style', 'solid');
    await expect(editor.getByRole('textbox', { name: 'Wrong choice' })).toBeFocused();
    await expectUnobscured(field);
    await both(page, `cue-choice-${width}x${height}`);
    // Back on the word with its preview selection.
    await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(title(page, 'Edit word')).toBeVisible();
    await page.evaluate(() => sessionStorage.clear());
  }
});
