import { mkdirSync } from 'node:fs';
import {
  addChip,
  chips,
  confirmDialog,
  expect,
  fillWord,
  readTable,
  test,
  type Locator,
  type Page,
} from './fixtures';
import {
  defaultConfig,
  type Config,
  type Example,
  type Session,
  type Word,
} from '../src/domain/models';
import { registry, seeded } from '../src/practice/exercises';

// v0.16.7 (owner issue #19): the word editor with two flat English lists and example sentence
// rows, the sentence editor that replaces it, focused views and one live preview. Synthetic data.

const shots = process.env.KOTOBA_SHOTS ?? 'artifacts/v0167';
mkdirSync(shots, { recursive: true });
const desktop = { width: 1440, height: 900 };
const t = '2024-01-01T00:00:00.000Z';
const packId = 'pack-editors';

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
    packIds: [packId],
    createdAt: t,
    updatedAt: t,
    archived: false,
    ...extra,
  }) as Word;
const sukuu = word('w-sukuu', '救う', 'すくう', ['save (someone)', 'rescue'], {
  meaningDetails: [
    { id: 'sense-save', meaning: 'save (someone)', acceptedAnswers: ['save'] },
    { id: 'sense-rescue', meaning: 'rescue', acceptedAnswers: ['save', 'to save'] },
  ],
});
const yusha = word('w-yusha', '勇者', 'ゆうしゃ', ['hero', 'brave hero'], {
  meaningDetails: [
    { id: 'sense-hero', meaning: 'hero', acceptedAnswers: [] },
    { id: 'sense-brave', meaning: 'brave hero', acceptedAnswers: [] },
  ],
});
const words = [
  sukuu,
  yusha,
  word('w-water', '水', 'みず', ['water']),
  word('w-book', '本', 'ほん', ['book']),
  word('w-eat', '食べる', 'たべる', ['to eat']),
  word('w-dog', '犬', 'いぬ', ['dog']),
  word('w-cat', '猫', 'ねこ', ['cat']),
];
const single: Example = {
  id: 'ex-sukuu',
  japanese: '勇者は村人を救った。',
  translation: 'The hero saved the villager.',
  vocabularyIds: ['w-sukuu'],
  targetVocabularyId: 'w-sukuu',
  targetSurface: '救った',
  meaningId: 'sense-rescue',
  segments: [
    { text: '勇者は村人を', blank: false, acceptedAnswers: [] },
    { text: '救った', blank: true, acceptedAnswers: ['救った', 'すくった'] },
    { text: '。', blank: false, acceptedAnswers: [] },
  ],
  distractors: ['食べた', '飲んだ'],
  explanation: 'The past form of 救う.',
};
const hero: Example = {
  id: 'ex-hero',
  japanese: '人々は勇者の帰りを待つ。',
  translation: 'The people await the hero’s return.',
  vocabularyIds: ['w-yusha'],
  targetVocabularyId: 'w-yusha',
  targetSurface: '勇者',
  contextMeanings: ['hero', 'brave hero'],
  segments: [
    { text: '人々は', blank: false, acceptedAnswers: [] },
    { text: '勇者', blank: true, acceptedAnswers: ['勇者', 'ゆうしゃ'] },
    { text: 'の帰りを待つ。', blank: false, acceptedAnswers: [] },
  ],
};
// A historical sentence with two blanks, which the editor keeps exactly (protected mode).
const legacy: Example = {
  id: 'ex-legacy',
  japanese: '水と本',
  translation: 'Water and book',
  vocabularyIds: ['w-water', 'w-book'],
  segments: [
    { text: '水', blank: true, acceptedAnswers: ['水', 'みず'] },
    { text: 'と', blank: false, acceptedAnswers: [] },
    { text: '本', blank: true, acceptedAnswers: ['本', 'ほん'] },
  ],
  tiles: ['水', '本'],
};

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

async function seed(page: Page, extra: Record<string, unknown[]> = {}) {
  await page.goto('/');
  await page.getByRole('heading', { name: 'Home', exact: true }).waitFor();
  await put(page, {
    packs: [{ id: packId, name: 'Pack 03', description: '', starter: false }],
    words,
    examples: [single, hero, legacy],
    ...extra,
  });
}

/** Learning records an editor or its preview must never write. */
async function learningRecords(page: Page) {
  const counts: Record<string, number> = {};
  for (const table of ['attempts', 'sessions', 'studyTime', 'packLearning', 'undoCheckpoints'])
    counts[table] = (await readTable(page, table)).length;
  return counts;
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

const saved = async (page: Page, id: string) =>
  (await readTable<Word>(page, 'words')).find((w) => w.id === id)!;
const example = async (page: Page, id: string) =>
  (await readTable<Example>(page, 'examples')).find((e) => e.id === id);

const theme = async (page: Page, value: 'dark' | 'light') => {
  await page.evaluate((value) => (document.documentElement.dataset.theme = value), value);
  await page.waitForTimeout(250);
};

/** One editor, at most one preview and one visible action bar, without horizontal overflow. */
async function oneOfEach(page: Page) {
  expect(await page.locator('.editor-dialog').count()).toBe(1);
  expect(await page.locator('.editor-preview:visible').count()).toBeLessThanOrEqual(1);
  expect(await page.locator('.editor-actions:visible').count()).toBeLessThanOrEqual(1);
  expect(
    await page
      .locator('.editor-dialog')
      .evaluate((dialog) => dialog.scrollWidth <= dialog.clientWidth + 1),
  ).toBe(true);
}

/**
 * Controls never touch: visible controls of the fields, and of the action bar, keep a gap (the
 * sticky action bar may cover fields scrolled beneath it).
 */
async function noTouchingControls(editor: Locator) {
  for (const area of ['.editor-fields', '.editor-actions', '.dialog-header']) {
    const boxes = await editor
      .locator(area)
      .locator('button:visible, input:visible, textarea:visible, select:visible')
      .evaluateAll((nodes) =>
        nodes
          .filter((node) => !node.closest('.preview-panel, .blank-characters, .chip'))
          .map((node) => node.getBoundingClientRect())
          .map(({ x, y, width, height }) => ({ x, y, width, height })),
      );
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i];
        const b = boxes[j];
        const overlap =
          a.x < b.x + b.width - 1 &&
          b.x < a.x + a.width - 1 &&
          a.y < b.y + b.height - 1 &&
          b.y < a.y + a.height - 1;
        expect(overlap, JSON.stringify([area, a, b])).toBe(false);
      }
  }
}

/** Select text in the sentence with the keyboard: `length` characters ending `left` before the end. */
async function select(sentence: Locator, left: number, length: number) {
  await sentence.focus();
  await sentence.press('End');
  for (let i = 0; i < left; i++) await sentence.press('ArrowLeft');
  for (let i = 0; i < length; i++) await sentence.press('Shift+ArrowLeft');
}

test.beforeEach(async ({ page }) => {
  await page.route('https://*.supabase.co/**', (r) => r.abort());
});

test('Edit word: two flat lists, untouched save, the 救う table and Always accept in the preview', async ({
  page,
}) => {
  const audio: string[] = [];
  page.on('request', (request) => {
    if (/japanese-audio|speech/.test(request.url())) audio.push(request.url());
  });
  await page.setViewportSize(desktop);
  await seed(page);
  const before = await learningRecords(page);
  let editor = await openEditWord(page, '救う');
  // Opens directly on the fields; no preview until asked, no permanent notes.
  await expect(editor.getByLabel('Japanese', { exact: true })).toHaveValue('救う');
  await expect(editor.getByLabel('Reading', { exact: true })).toHaveValue('すくう');
  await expect(chips(editor, 'English meanings')).toHaveText(['save (someone)', 'rescue']);
  // Each answer once, although “save” is stored with both meanings.
  await expect(chips(editor, 'Other accepted answers')).toHaveText(['save', 'to save']);
  await expect(editor.locator('.editor-preview')).toHaveCount(0);
  await expect(editor.getByText(/Also accept for/)).toHaveCount(0);
  await expect(editor.getByRole('button', { name: /^Packs & practice/ })).toContainText('Pack 03');
  // The example row: Japanese with the practiced text accented, English below.
  const row = editor.getByRole('button', { name: /^Edit sentence 勇者は村人を救った/ });
  await expect(row.locator('mark.practiced')).toHaveText('救った');
  await expect(row).toContainText('The hero saved the villager.');
  await oneOfEach(page);
  for (const value of ['dark', 'light'] as const) {
    await theme(page, value);
    await page.screenshot({ path: `${shots}/word-desktop-${value}.png` });
  }
  // An untouched save changes no answer association.
  await editor.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(editor).toHaveCount(0);
  const untouched = await saved(page, 'w-sukuu');
  expect({ ...untouched, updatedAt: t }).toEqual(sukuu);

  editor = await openEditWord(page, '救う');
  await addChip(editor, 'accepted answer', 'rescue (someone)');
  await expect(chips(editor, 'Other accepted answers')).toHaveText([
    'save',
    'to save',
    'rescue (someone)',
  ]);
  // A duplicate or a meaning is refused with a short reason; Escape cancels the entry only.
  await addChip(editor, 'accepted answer', 'Save');
  await expect(editor.getByRole('alert')).toHaveText('“Save” is already accepted.');
  await editor.getByRole('textbox', { name: 'Accepted answer' }).press('Escape');
  await expect(page.getByRole('dialog', { name: 'Edit word' })).toBeVisible();
  // The preview: closed, then one dropdown; a field edit selects its exercise.
  await editor.getByRole('button', { name: 'Preview', exact: true }).click();
  const preview = editor.locator('.editor-preview');
  await expect(preview).toHaveCount(1);
  await expect(preview.getByRole('tab')).toHaveCount(0);
  const select = preview.getByLabel('Exercise');
  await expect(select.locator('option')).toHaveText([
    'Introduction',
    'Matching pairs',
    'Japanese → English',
    'English → Japanese',
    'Type the meaning',
    'Type the reading',
    'Word building',
    'Flashcards',
    'Sentence typing',
    'Sentence choice',
    // v0.16.9: After answering is a preview mode.
    'After answering',
  ]);
  const form = await editor.locator('.editor-main').boundingBox();
  const side = await preview.boundingBox();
  expect(side!.x).toBeGreaterThan(form!.x + form!.width);
  await addChip(editor, 'accepted answer', 'to rescue');
  await expect(select).toHaveValue('ja-en-type');
  await expect(preview.locator('.preview-summary')).toContainText(
    'save (someone) / save / rescue / to save / rescue (someone) / to rescue',
  );
  await preview.getByLabel('Your answer').fill('save someone');
  await preview.getByRole('button', { name: 'Check answer' }).click();
  await expect(preview.locator('.feedback-incorrect')).toBeVisible();
  for (const value of ['dark', 'light'] as const) {
    await theme(page, value);
    await page.screenshot({ path: `${shots}/word-preview-desktop-${value}.png` });
  }
  await preview.getByRole('button', { name: 'Always accept “save someone”' }).click();
  await expect(chips(editor, 'Other accepted answers')).toContainText(['save someone']);
  await preview.getByLabel('Your answer').fill('save someone');
  await preview.getByRole('button', { name: 'Check answer' }).click();
  await expect(preview.locator('.feedback-correct')).toBeVisible();
  // The reverse cue is unchanged: a meaning, never an accepted answer.
  await select.selectOption('en-ja-choice');
  await expect(preview.locator('.question-prompt')).toHaveText(/^(save \(someone\)|rescue)$/);
  // A manual choice is respected after another edit. While the reading is edited, a preview that
  // shows it appears (v0.16.8); the learner's choice returns when editing ends.
  await editor.getByLabel('Reading', { exact: true }).fill('すくう ');
  await expect(select).toHaveValue('reading');
  await editor.getByLabel('Reading', { exact: true }).fill('すくう');
  await editor.getByRole('heading', { name: 'Preview' }).click();
  await expect(select).toHaveValue('en-ja-choice');
  await oneOfEach(page);
  // Previewing wrote nothing and requested no audio.
  expect(await learningRecords(page)).toEqual(before);
  expect(audio).toEqual([]);
  await editor.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(editor).toHaveCount(0);
  const after = await saved(page, 'w-sukuu');
  expect(after.meanings).toEqual(sukuu.meanings);
  expect(after.meaningDetails).toEqual([
    ...sukuu.meaningDetails!,
    {
      id: 'word-answers',
      meaning: 'Other accepted answers',
      acceptedAnswers: ['rescue (someone)', 'to rescue', 'save someone'],
    },
  ]);
  expect(await example(page, single.id)).toEqual(single);
  expect(await learningRecords(page)).toEqual(before);
});

test('meanings: rename, make first, remove with explicit consequences; cancel keeps everything', async ({
  page,
}) => {
  await page.setViewportSize(desktop);
  await seed(page);
  let editor = await openEditWord(page, '救う');
  // Cancel after edits asks first and stores nothing.
  await addChip(editor, 'meaning', 'help');
  await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
  await confirmDialog(page, 'Discard changes');
  await expect(editor).toHaveCount(0);
  expect(await saved(page, 'w-sukuu')).toEqual(sukuu);

  editor = await openEditWord(page, '救う');
  await editor.getByRole('button', { name: 'Edit rescue', exact: true }).click();
  const input = editor.getByRole('textbox', { name: 'Edit rescue', exact: true });
  await input.fill('rescue (from danger)');
  await editor.getByRole('button', { name: 'Make first', exact: true }).click();
  await expect(chips(editor, 'English meanings')).toHaveText([
    'rescue (from danger)',
    'save (someone)',
  ]);
  // Removing a meaning names the answer only it holds and its linked sentence.
  await editor.getByRole('button', { name: 'Remove rescue (from danger)', exact: true }).click();
  const confirm = page.locator('.confirm-dialog');
  await expect(confirm).toContainText('“to save” stays in Other accepted answers.');
  await expect(confirm).toContainText('One sentence uses this meaning');
  await confirm.getByRole('button', { name: 'Cancel', exact: true }).click();
  await editor.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(editor).toHaveCount(0);
  const renamed = await saved(page, 'w-sukuu');
  expect(renamed.meanings).toEqual(['rescue (from danger)', 'save (someone)']);
  expect(renamed.meaningDetails).toEqual([
    { id: 'sense-rescue', meaning: 'rescue (from danger)', acceptedAnswers: ['save', 'to save'] },
    { id: 'sense-save', meaning: 'save (someone)', acceptedAnswers: ['save'] },
  ]);
  // The linked sentence keeps its meaning.
  expect((await example(page, single.id))!.meaningId).toBe('sense-rescue');

  editor = await openEditWord(page, '救う');
  await editor.getByRole('button', { name: 'Remove rescue (from danger)', exact: true }).click();
  await confirmDialog(page, 'Remove meaning');
  await expect(chips(editor, 'Other accepted answers')).toHaveText(['save', 'to save']);
  await editor.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(editor).toHaveCount(0);
  const removed = await saved(page, 'w-sukuu');
  expect(removed.meanings).toEqual(['save (someone)']);
  expect(removed.meaningDetails).toEqual([
    { id: 'sense-save', meaning: 'save (someone)', acceptedAnswers: ['save'] },
    { id: 'word-answers', meaning: 'Other accepted answers', acceptedAnswers: ['to save'] },
  ]);
});

test('focused views: Packs & practice, Other spellings & readings, Notes, tags & source', async ({
  page,
}) => {
  await page.setViewportSize(desktop);
  await seed(page, {
    packs: [
      { id: packId, name: 'Pack 03', description: '', starter: false },
      { id: 'pack-other', name: 'Pack 04', description: '', starter: false },
    ],
  });
  const editor = await openEditWord(page, '救う');
  const packs = editor.getByRole('button', { name: /^Packs & practice/ });
  await packs.click();
  await expect(page.getByRole('dialog', { name: 'Packs & practice' })).toBeVisible();
  await editor.getByLabel('Pack 04').check();
  // Cancel returns to the word without the change, after asking (v0.17.0).
  await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
  await confirmDialog(page, 'Discard changes');
  await expect(page.getByRole('dialog', { name: 'Edit word' })).toBeVisible();
  await expect(packs).toHaveText(/Pack 03$/);
  await expect(packs).toBeFocused();
  await packs.click();
  await editor.getByLabel('Pack 04').check();
  await editor.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(packs).toContainText('Pack 03, Pack 04');
  await editor.getByRole('button', { name: /^Other spellings & readings/ }).click();
  await addChip(editor, 'variant', '掬う');
  await addChip(editor, 'reading', 'すくう ');
  await expect(editor.getByRole('alert')).toHaveText('Already accepted.');
  await editor.getByRole('textbox', { name: 'Alternate reading' }).fill('すくお');
  await editor.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(editor.getByRole('button', { name: /^Other spellings & readings/ })).toContainText(
    '掬う, すくお',
  );
  await editor.getByRole('button', { name: /^Notes, tags & source/ }).click();
  await editor.getByLabel('Notes').fill('Written 救う when saving people.');
  await editor.getByLabel('Source').fill('Synthetic source');
  await editor.getByRole('button', { name: 'Done', exact: true }).click();
  await editor.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(editor).toHaveCount(0);
  const after = await saved(page, 'w-sukuu');
  expect(after.packIds).toEqual([packId, 'pack-other']);
  expect(after.acceptedJapanese).toEqual(['掬う']);
  expect(after.readings).toEqual(['すくお']);
  expect(after.notes).toBe('Written 救う when saving people.');
  expect(after.source).toBe('Synthetic source');
  expect(after.meaningDetails).toEqual(sukuu.meaningDetails);
});

test('sentence editor: the 勇者 example, blank picker, accepted answers, choices and the note', async ({
  page,
}) => {
  await page.setViewportSize(desktop);
  await seed(page);
  const before = await learningRecords(page);
  const editor = await openEditWord(page, '勇者');
  await addChip(editor, 'meaning', 'champion');
  await editor.getByRole('button', { name: /^Edit sentence 人々は勇者/ }).click();
  await expect(page.getByRole('dialog', { name: 'Edit sentence' })).toBeVisible();
  // The sentence replaces the word view; one action bar.
  await expect(editor.getByLabel('Japanese', { exact: true })).toHaveCount(0);
  await expect(editor.getByLabel('Japanese sentence')).toHaveValue('人々は勇者の帰りを待つ。');
  await expect(editor.locator('.sentence-backdrop mark')).toHaveText('勇者');
  await expect(editor.getByRole('switch', { name: 'Fill in the blank' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await expect(chips(editor, 'Accepted when typing')).toHaveText(['勇者', 'ゆうしゃ']);
  // v0.16.9: one screen; no After answering row or per-sentence meanings.
  await expect(editor.getByRole('button', { name: /^After answering/ })).toHaveCount(0);
  await expect(editor.getByText('Meaning shown after answering')).toHaveCount(0);
  await oneOfEach(page);
  for (const value of ['dark', 'light'] as const) {
    await theme(page, value);
    await page.screenshot({ path: `${shots}/sentence-desktop-${value}.png` });
  }
  // An edit before the blank keeps it on the same text.
  const sentence = editor.getByLabel('Japanese sentence');
  await sentence.fill('村の人々は勇者の帰りを待つ。');
  await expect(editor.locator('.sentence-backdrop mark')).toHaveText('勇者');
  // Change blank: tap the first and last character.
  await editor.getByRole('button', { name: 'Change blank', exact: true }).click();
  const picker = editor.locator('.blank-picker');
  await picker.getByRole('button', { name: '帰', exact: true }).click();
  await picker.getByRole('button', { name: 'り', exact: true }).click();
  await expect(picker.locator('.blank-result')).toHaveText('村の人々は勇者の＿＿＿を待つ。');
  for (const value of ['dark', 'light'] as const) {
    await theme(page, value);
    await page.screenshot({ path: `${shots}/blank-picker-desktop-${value}.png` });
  }
  await picker.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(editor.locator('.sentence-backdrop mark')).toHaveText('勇者');
  // Multiple choice: the correct choice with a check, up to three wrong choices.
  await editor.getByRole('button', { name: 'Add multiple choice', exact: true }).click();
  await addChip(editor, 'wrong choice', '王様');
  await addChip(editor, 'wrong choice', '魔王');
  await addChip(editor, 'wrong choice', 'ゆうしゃ');
  await expect(editor.getByRole('alert')).toHaveText(
    'A wrong choice must differ from the accepted answers.',
  );
  await editor.getByRole('textbox', { name: 'Wrong choice' }).fill('村人');
  await editor.getByRole('textbox', { name: 'Wrong choice' }).press('Enter');
  await expect(chips(editor, 'Multiple choice')).toHaveText(['勇者', '王様', '魔王', '村人']);
  await expect(editor.getByRole('button', { name: 'Add wrong choice' })).toHaveCount(0);
  await editor.getByRole('button', { name: 'Preview', exact: true }).click();
  const preview = editor.locator('.editor-preview');
  await expect(preview.getByLabel('Exercise')).toHaveValue('sentence-choice');
  await expect(preview.getByLabel('Exercise').locator('option')).toHaveText([
    'Example',
    'Sentence typing',
    'Sentence choice',
    'After answering',
  ]);
  await expect(preview.locator('.answer-card')).toHaveCount(4);
  for (const value of ['dark', 'light'] as const) {
    await theme(page, value);
    await page.screenshot({ path: `${shots}/choices-preview-desktop-${value}.png` });
  }
  // Removing every wrong choice returns to typing only.
  for (const value of ['王様', '魔王', '村人'])
    await editor.getByRole('button', { name: `Remove ${value}`, exact: true }).click();
  await expect(editor.getByRole('button', { name: 'Add multiple choice' })).toBeVisible();
  await addChip(editor, 'accepted answer', 'ユウシャ');
  // The note on the same screen (v0.16.9); a new note starts hidden, unchecked shows it.
  const note = editor.getByLabel('Note (optional)');
  await expect(editor.getByLabel('Hide note')).toBeChecked();
  await note.fill('勇者 is a literary word.');
  await editor.getByLabel('Hide note').uncheck();
  await editor.getByRole('button', { name: 'Done', exact: true }).click();
  // Back on the word with its draft: the new meaning is still there.
  await expect(page.getByRole('dialog', { name: 'Edit word' })).toBeVisible();
  await expect(chips(editor, 'English meanings')).toHaveText(['hero', 'brave hero', 'champion']);
  expect(await example(page, hero.id)).toEqual(hero);
  await editor.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(editor).toHaveCount(0);
  const edited = (await example(page, hero.id))!;
  expect(edited.japanese).toBe('村の人々は勇者の帰りを待つ。');
  expect(edited.segments).toEqual([
    { text: '村の人々は', blank: false, acceptedAnswers: [] },
    { text: '勇者', blank: true, acceptedAnswers: ['勇者', 'ゆうしゃ', 'ユウシャ'] },
    { text: 'の帰りを待つ。', blank: false, acceptedAnswers: [] },
  ]);
  expect(edited.distractors).toBeUndefined();
  expect(edited.meaningId).toBeUndefined();
  expect(edited.explanation).toBe('勇者 is a literary word.');
  expect(edited.explanationHidden).toBe(false);
  expect(edited.contextMeanings).toEqual(hero.contextMeanings);
  expect((await saved(page, 'w-yusha')).meanings).toEqual(['hero', 'brave hero', 'champion']);
  expect(await learningRecords(page)).toEqual(before);
});

test('new sentence: example only, then a conjugated and a repeated blank; delete and legacy', async ({
  page,
}) => {
  await page.setViewportSize(desktop);
  await seed(page);
  let editor = await openEditWord(page, '救う');
  await editor.getByRole('button', { name: 'Add sentence', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Add sentence' })).toBeVisible();
  await expect(editor.getByRole('switch', { name: 'Fill in the blank' })).toBeDisabled();
  await editor.getByLabel('Japanese sentence').fill('人を救う仕事。');
  await editor.getByLabel('English translation').fill('Work that saves people.');
  // The only exact place of the word is preselected for review (v0.17.0); off is an example only.
  const practice = editor.getByRole('switch', { name: 'Fill in the blank' });
  await expect(practice).toHaveAttribute('aria-checked', 'true');
  await expect(editor.locator('.sentence-backdrop mark')).toHaveText('救う');
  await practice.click();
  await expect(practice).toHaveAttribute('aria-checked', 'false');
  await editor.getByRole('button', { name: 'Done', exact: true }).click();
  // A repeated word: the picker chooses the occurrence; it never moves silently.
  await editor.getByRole('button', { name: 'Add sentence', exact: true }).click();
  await editor.getByLabel('Japanese sentence').fill('救うと言って、救う。');
  await editor.getByLabel('English translation').fill('Said it would save, and saved.');
  await editor.getByRole('switch', { name: 'Fill in the blank' }).click();
  await expect(editor.locator('.edit-cue')).toHaveText('Select the characters you want to hide.');
  const picker = editor.locator('.blank-picker');
  await picker.getByRole('button', { name: '救', exact: true }).nth(1).click();
  await picker.getByRole('button', { name: 'う', exact: true }).nth(1).click();
  await picker.getByRole('button', { name: 'Use selection', exact: true }).click();
  await expect(editor.locator('.sentence-backdrop mark')).toHaveText('救う');
  await editor.getByRole('button', { name: 'Done', exact: true }).click();
  // A conjugated form by selecting text and Hide selection.
  await editor.getByRole('button', { name: 'Add sentence', exact: true }).click();
  const sentence = editor.getByLabel('Japanese sentence');
  await sentence.fill('彼は子供を救った。');
  await editor.getByLabel('English translation').fill('He saved the child.');
  await select(sentence, 1, 3);
  await editor.getByRole('button', { name: 'Hide selection', exact: true }).click();
  await expect(editor.locator('.sentence-backdrop mark')).toHaveText('救った');
  // The kana of the inflected blank is suggested, stored only on confirmation (v0.17.0).
  await expect(editor.getByLabel('Kana spelling of 救った')).toHaveValue('すくった');
  await expect(chips(editor, 'Accepted when typing')).toHaveText(['救った']);
  await editor.getByRole('button', { name: 'Accept this too', exact: true }).click();
  await expect(chips(editor, 'Accepted when typing')).toHaveText(['救った', 'すくった']);
  // Editing inside the blank removes it with a clear message.
  await sentence.fill('彼は子供を救いた。');
  await expect(editor.getByRole('status')).toHaveText(
    'The blank was edited. Choose the blank again.',
  );
  await editor.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(editor.getByRole('alert')).toContainText('Choose the blank');
  await sentence.fill('彼は子供を救った。');
  await select(sentence, 1, 3);
  await editor.getByRole('button', { name: 'Hide selection', exact: true }).click();
  await editor.getByRole('button', { name: 'Done', exact: true }).click();
  // Delete the stored sentence (staged until Save changes).
  await editor.getByRole('button', { name: /^Edit sentence 勇者は村人を救った/ }).click();
  await editor.getByRole('button', { name: 'Delete sentence', exact: true }).click();
  await confirmDialog(page, 'Delete sentence');
  await expect(
    editor.getByRole('button', { name: /^Edit sentence 勇者は村人を救った/ }),
  ).toHaveCount(0);
  expect(await example(page, single.id)).toEqual(single);
  await editor.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(editor).toHaveCount(0);
  const all = await readTable<Example>(page, 'examples');
  expect(all.find((e) => e.id === single.id)).toBeUndefined();
  const basic = all.find((e) => e.japanese === '人を救う仕事。')!;
  expect(basic.segments).toEqual([]);
  expect(basic.targetVocabularyId).toBeUndefined();
  const repeated = all.find((e) => e.japanese === '救うと言って、救う。')!;
  expect(repeated.segments.map((s) => s.text)).toEqual(['救うと言って、', '救う', '。']);
  const conjugated = all.find((e) => e.japanese === '彼は子供を救った。')!;
  expect(conjugated.segments[1]).toEqual({
    text: '救った',
    blank: true,
    acceptedAnswers: ['救った', 'すくった'],
  });

  // Legacy two-blank sentence: protected, only the translation and the note change.
  editor = await openEditWord(page, '水');
  await editor.getByRole('button', { name: /^Edit sentence 水と本/ }).click();
  await expect(
    editor.getByText('This sentence has 2 hidden parts.', { exact: false }),
  ).toBeVisible();
  await expect(editor.getByLabel('Japanese sentence')).toHaveCount(0);
  await expect(editor.getByRole('switch', { name: 'Fill in the blank' })).toHaveCount(0);
  await editor.getByLabel('English translation').fill('Water and a book');
  await editor.getByRole('button', { name: 'Done', exact: true }).click();
  await editor.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(editor).toHaveCount(0);
  expect(await example(page, legacy.id)).toEqual({ ...legacy, translation: 'Water and a book' });
});

test('Add word from a pack: empty first meaning, empty answers state, a sentence, real practice after save', async ({
  page,
}) => {
  await page.setViewportSize(desktop);
  await seed(page);
  await page.goto('/packs/folders');
  await page.getByRole('button', { name: 'Manage Pack 03', exact: true }).first().click();
  await page.getByRole('button', { name: 'Add word', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Add word' })).toBeVisible();
  const editor = page.locator('.editor-dialog');
  await expect(editor.getByRole('textbox', { name: 'New meaning' })).toBeVisible();
  await expect(editor.getByRole('list', { name: 'Other accepted answers' })).toHaveCount(0);
  await expect(
    editor.getByRole('button', { name: 'Add accepted answer', exact: true }),
  ).toBeVisible();
  await expect(editor.getByRole('button', { name: /^Packs & practice/ })).toContainText('Pack 03');
  await expect(editor.getByRole('button', { name: 'Add word', exact: true })).toBeVisible();
  await fillWord(editor, '助ける', 'tasukeru', ['to help']);
  await expect(editor.getByLabel('Reading', { exact: true })).toHaveValue('たすける');
  // Save never drops a pending entry: the open meaning input is committed.
  await editor.getByRole('textbox', { name: 'New meaning' }).fill('to rescue');
  await editor.getByRole('button', { name: 'Add sentence', exact: true }).click();
  await editor.getByLabel('Japanese sentence').fill('友達を助けた。');
  await editor.getByLabel('English translation').fill('I helped my friend.');
  await editor.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(chips(editor, 'English meanings')).toHaveText(['to help', 'to rescue']);
  await editor.getByRole('button', { name: 'Add word', exact: true }).click();
  await expect(editor).toHaveCount(0);
  const added = (await readTable<Word>(page, 'words')).find((w) => w.japanese === '助ける')!;
  expect(added.packIds).toEqual([packId]);
  expect(added.meanings).toEqual(['to help', 'to rescue']);
  const own = (await readTable<Example>(page, 'examples')).filter((e) =>
    e.vocabularyIds.includes(added.id),
  );
  expect(own.map((e) => e.japanese)).toEqual(['友達を助けた。']);
  expect(await readTable(page, 'attempts')).toEqual([]);
});

test('Edit sentence from practice feedback goes straight to the sentence and its exercise', async ({
  page,
}) => {
  await page.setViewportSize(desktop);
  const config: Config = {
    ...defaultConfig,
    adaptive: false,
    exercises: ['sentence-completion'],
    count: 2,
    maxRetries: 0,
  };
  const question = registry['sentence-completion'].generate(sukuu, words, seeded(1), config, 2, [
    single,
  ]);
  const session: Session = {
    id: 'editor-practice',
    config,
    seed: 1,
    startedAt: new Date().toISOString(),
    status: 'active',
    index: 0,
    resolved: [],
    hintedQuestionIds: [],
    questions: [question, { ...question, id: `${question.id}-next` }],
    planned: 2,
  };
  await seed(page, { sessions: [session] });
  await page.goto('/practice?session=editor-practice');
  await page.getByLabel('Your answer').fill('すくった');
  await page.getByRole('button', { name: /^Check answer/ }).click();
  await expect(page.locator('.feedback-correct')).toBeVisible();
  const attempts = (await readTable(page, 'attempts')).length;
  await page.getByRole('button', { name: 'Edit sentence', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Edit sentence' })).toBeVisible();
  const editor = page.locator('.editor-dialog');
  await expect(editor.getByLabel('Japanese', { exact: true })).toHaveCount(0);
  // The preview opens on the exercise being practiced; a translation edit shows the example.
  await editor.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(editor.getByLabel('Exercise')).toHaveValue('sentence-completion');
  await editor.getByLabel('English translation').fill('The hero rescued the villager.');
  await expect(editor.getByLabel('Exercise')).toHaveValue('example');
  await expect(editor.locator('.preview-panel')).toContainText('The hero rescued the villager.');
  await editor.getByLabel('Exercise').selectOption('sentence-completion');
  await editor.locator('.editor-preview').getByLabel('Your answer').fill('救った');
  await editor.locator('.editor-preview').getByRole('button', { name: 'Check answer' }).click();
  await expect(editor.locator('.preview-panel .feedback-correct')).toBeVisible();
  await editor.getByRole('button', { name: 'Save sentence', exact: true }).click();
  await expect(editor).toHaveCount(0);
  await expect(page.locator('.context-translation')).toHaveText('The hero saved the villager.');
  expect((await readTable(page, 'attempts')).length).toBe(attempts);
  await page.getByRole('button', { name: /^Continue/ }).click();
  await expect(page.locator('.context-translation')).toHaveText('The hero rescued the villager.');
});

test('phones and narrow windows: one view at a time, preview takeover and return', async ({
  page,
}) => {
  await seed(page);
  for (const width of [320, 390, 425]) {
    await page.setViewportSize({ width, height: 800 });
    const editor = await openEditWord(page, '救う');
    // Japanese and Reading stay side by side; the action bar is at the bottom of the screen.
    const japanese = await editor.getByLabel('Japanese', { exact: true }).boundingBox();
    const reading = await editor.getByLabel('Reading', { exact: true }).boundingBox();
    expect(Math.abs(japanese!.y - reading!.y)).toBeLessThan(2);
    const actions = (await editor.locator('.editor-actions').boundingBox())!;
    expect(actions.y + actions.height).toBeGreaterThan(780);
    expect(actions.y + actions.height).toBeLessThanOrEqual(801);
    await oneOfEach(page);
    await noTouchingControls(editor);
    for (const value of ['dark', 'light'] as const) {
      await theme(page, value);
      await page.screenshot({ path: `${shots}/word-${width}-${value}.png` });
    }
    // Scroll, open the preview (it takes over), return to the same place.
    await editor.evaluate((node) => (node.scrollTop = 120));
    const scroll = await editor.evaluate((node) => node.scrollTop);
    await editor.getByRole('button', { name: 'Preview', exact: true }).click();
    await expect(editor.locator('.editor-main')).toBeHidden();
    await expect(editor.locator('.editor-preview')).toBeVisible();
    await oneOfEach(page);
    for (const value of ['dark', 'light'] as const) {
      await theme(page, value);
      await page.screenshot({ path: `${shots}/preview-${width}-${value}.png` });
    }
    await editor.getByRole('button', { name: 'Back to editing', exact: true }).click();
    await expect(editor.locator('.editor-main')).toBeVisible();
    await expect.poll(() => editor.evaluate((node) => node.scrollTop)).toBe(scroll);
    await editor.getByRole('button', { name: 'Preview', exact: true }).click();
    // The sentence view replaces the word and its preview.
    await editor.getByRole('button', { name: 'Back to editing', exact: true }).click();
    await editor.getByRole('button', { name: /^Edit sentence 勇者は村人を救った/ }).click();
    await expect(editor.locator('.editor-preview')).toHaveCount(0);
    await addChip(editor, 'accepted answer', 'スクッタ');
    await oneOfEach(page);
    await noTouchingControls(editor);
    for (const value of ['dark', 'light'] as const) {
      await theme(page, value);
      await page.screenshot({ path: `${shots}/sentence-${width}-${value}.png` });
    }
    await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
    await confirmDialog(page, 'Discard changes');
    await editor.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(editor).toHaveCount(0);
    expect(await example(page, single.id)).toEqual(single);
  }
});
