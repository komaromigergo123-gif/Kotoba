import { mkdirSync } from 'node:fs';
import { expect, readTable, test, type Page } from './fixtures';
import {
  defaultConfig,
  type Config,
  type Example,
  type Session,
  type Word,
} from '../src/domain/models';
import { registry, seeded } from '../src/practice/exercises';

// v0.16.6 (owner issue #18, section 4): word and sentence editors with understandable fields and
// a live preview built with the real question generation and grading. Synthetic data only.

const shots = process.env.KOTOBA_SHOTS ?? 'artifacts/v0166';
mkdirSync(shots, { recursive: true });
const phone = { width: 390, height: 844 };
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
const sukuu = word('w-sukuu', '救う', 'すくう', ['save (someone)'], {
  meaningDetails: [{ id: 'sense-save', meaning: 'save (someone)', acceptedAnswers: ['save'] }],
});
const words = [
  sukuu,
  word('w-water', '水', 'みず', ['water']),
  word('w-book', '本', 'ほん', ['book']),
  word('w-eat', '食べる', 'たべる', ['to eat']),
  word('w-dog', '犬', 'いぬ', ['dog']),
  word('w-cat', '猫', 'ねこ', ['cat']),
];
const single: Example = {
  id: 'ex-sukuu',
  japanese: '彼は子供を救った。',
  translation: 'He saved the child.',
  vocabularyIds: ['w-sukuu'],
  targetVocabularyId: 'w-sukuu',
  targetSurface: '救った',
  segments: [
    { text: '彼は子供を', blank: false, acceptedAnswers: [] },
    { text: '救った', blank: true, acceptedAnswers: ['救った', 'すくった'] },
    { text: '。', blank: false, acceptedAnswers: [] },
  ],
  distractors: ['食べた', '飲んだ'],
  explanation: 'The past form of 救う.',
};
// A historical sentence with two hidden parts, which the simple editor cannot represent.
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
    packs: [{ id: packId, name: 'Editors pack', description: '', starter: false }],
    words,
    examples: [single, legacy],
    ...extra,
  });
}

/** Learning records an editor preview must never write. */
async function learningRecords(page: Page) {
  const counts: Record<string, number> = {};
  for (const table of ['attempts', 'sessions', 'studyTime', 'packLearning', 'undoCheckpoints'])
    counts[table] = (await readTable(page, table)).length;
  return counts;
}

async function openWord(page: Page, japanese: string) {
  await page.goto('/vocabulary');
  await page.getByLabel('Search vocabulary').fill(japanese);
  await page.locator('.word-link', { hasText: japanese }).first().click();
  return page.getByRole('dialog', { name: 'Vocabulary details' });
}

async function openEditWord(page: Page, japanese: string) {
  await page.goto('/vocabulary');
  await page.getByLabel('Search vocabulary').fill(japanese);
  await page
    .getByRole('button', { name: `Edit ${japanese}`, exact: true })
    .first()
    .click();
  return page.getByRole('dialog', { name: 'Edit word' });
}

const theme = async (page: Page, value: 'dark' | 'light') => {
  await page.evaluate((value) => (document.documentElement.dataset.theme = value), value);
  await page.waitForTimeout(500);
};

async function noHorizontalOverflow(page: Page) {
  expect(
    await page.evaluate(() =>
      [...document.querySelectorAll('.dialog-content')].every(
        (dialog) => dialog.scrollWidth <= dialog.clientWidth + 1,
      ),
    ),
  ).toBe(true);
}

test.beforeEach(async ({ page }) => {
  await page.route('https://*.supabase.co/**', (r) => r.abort());
});

test('Edit word: meanings and alternatives, live preview of every exercise, nothing recorded', async ({
  page,
}) => {
  const audio: string[] = [];
  page.on('request', (request) => {
    if (/japanese-audio|speech/.test(request.url())) audio.push(request.url());
  });
  await page.setViewportSize(desktop);
  await seed(page);
  const before = await learningRecords(page);
  const dialog = await openEditWord(page, '救う');
  await expect(dialog.getByText('English → Japanese questions expect it.')).toBeVisible();
  // Accepted alternatives sit beside the meanings, outside More options.
  const alternatives = dialog.getByLabel('Also accept for “save (someone)”');
  await expect(alternatives).toBeVisible();
  await expect(alternatives).toHaveValue('save');
  await alternatives.fill('save\nrescue\nto save');
  const preview = dialog.locator('.editor-preview').first();
  const tabs = preview.getByRole('tab');
  await expect(tabs).toHaveText([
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
  ]);
  // Side by side on desktop.
  const form = await dialog.locator('.editor-form').first().boundingBox();
  const side = await preview.boundingBox();
  expect(side!.x).toBeGreaterThan(form!.x + form!.width);
  // English → Japanese shows the exact main meaning, no automatic normalization.
  await preview.getByRole('tab', { name: 'English → Japanese' }).click();
  await expect(preview.getByRole('tab', { name: 'English → Japanese' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(preview.locator('.question-prompt')).toHaveText('save (someone)');
  await preview.getByRole('button', { name: '救う' }).click();
  await expect(preview.locator('.feedback-correct')).toContainText('Correct');
  // Keyboard: the tab list moves with the arrow keys.
  await preview.getByRole('tab', { name: 'English → Japanese' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(preview.getByRole('tab', { name: 'Type the meaning' })).toBeFocused();
  await expect(preview.getByRole('tab', { name: 'Type the meaning' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(preview.locator('.preview-summary')).toContainText(
    'save (someone) / save / rescue / to save',
  );
  await preview.getByLabel('Your answer').fill('rescue');
  await preview.getByRole('button', { name: 'Check answer' }).click();
  await expect(preview.locator('.feedback-correct')).toBeVisible();
  await preview.getByRole('button', { name: 'Try again' }).click();
  await preview.getByLabel('Your answer').fill('save someone');
  await preview.getByRole('button', { name: 'Check answer' }).click();
  await expect(preview.locator('.feedback-incorrect')).toBeVisible();
  // A second meaning updates the preview live.
  await dialog.getByLabel('English meanings · one per line *').fill('save (someone)\nhelp');
  await expect(preview.locator('.preview-summary')).toContainText('help');
  await expect(dialog.getByLabel('Also accept for “help”')).toBeVisible();
  // The reading, word building and both sentence exercises render from the real generators.
  await preview.getByRole('tab', { name: 'Type the reading' }).click();
  await expect(preview.locator('.preview-summary')).toContainText('すくう');
  await preview.getByRole('tab', { name: 'Word building' }).click();
  await expect(preview.getByRole('group', { name: 'Character tiles' })).toBeVisible();
  await preview.getByRole('tab', { name: 'Sentence typing' }).click();
  await expect(preview.locator('.question-prompt')).toContainText('＿＿＿');
  await expect(preview.locator('.context-translation')).toHaveText('He saved the child.');
  await preview.getByLabel('Your answer').fill('すくった');
  await preview.getByRole('button', { name: 'Check answer' }).click();
  await expect(preview.locator('.feedback-correct')).toBeVisible();
  await preview.getByRole('tab', { name: 'Sentence choice' }).click();
  await expect(preview.locator('.answer-card')).toHaveCount(3);
  await preview.getByRole('tab', { name: 'Flashcards' }).click();
  await preview.getByRole('button', { name: 'Check answer' }).click();
  await preview.getByRole('button', { name: 'Knew it' }).click();
  await expect(preview).toContainText('here it is not');
  await preview.getByRole('tab', { name: 'Introduction' }).click();
  await preview.getByRole('button', { name: 'Continue' }).click();
  await preview.getByRole('button', { name: 'Already familiar' }).click();
  await preview.getByRole('tab', { name: 'Matching pairs' }).click();
  await expect(preview.locator('.matching-board .japanese-card').first()).toBeVisible();
  await noHorizontalOverflow(page);
  for (const value of ['dark', 'light'] as const) {
    await theme(page, value);
    await page.screenshot({ path: `${shots}/edit-word-desktop-${value}.png` });
  }
  // Previewing wrote nothing and requested no audio.
  expect(await learningRecords(page)).toEqual(before);
  expect(audio).toEqual([]);
  expect((await readTable<Word>(page, 'words')).find((w) => w.id === 'w-sukuu')).toEqual(sukuu);
  await dialog.getByRole('button', { name: 'Save word', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const saved = (await readTable<Word>(page, 'words')).find((w) => w.id === 'w-sukuu')!;
  expect(saved.id).toBe('w-sukuu');
  expect(saved.meanings).toEqual(['save (someone)', 'help']);
  expect(saved.meaningDetails?.[0]).toEqual({
    id: 'sense-save',
    meaning: 'save (someone)',
    acceptedAnswers: ['save', 'rescue', 'to save'],
  });
  expect(await learningRecords(page)).toEqual(before);
});

test('Edit sentence: unchanged save, live edits, conjugation, cancel and the legacy safe mode', async ({
  page,
}) => {
  await page.setViewportSize(desktop);
  await seed(page);
  const before = await learningRecords(page);
  let details = await openWord(page, '救う');
  await details.getByRole('button', { name: 'Edit sentence', exact: true }).click();
  await expect(details.getByLabel('Japanese sentence', { exact: true })).toHaveValue(
    '彼は子供を救った。',
  );
  await expect(details.getByLabel('Practice this sentence')).toBeChecked();
  await expect(details.getByLabel('Text to hide')).toHaveValue('救った');
  await expect(details.getByLabel('Other correct answers · one per line')).toHaveValue('すくった');
  await expect(details.getByLabel('Wrong answer choices · one per line')).toHaveValue(
    '食べた\n飲んだ',
  );
  await expect(details.getByLabel('Note shown after answering (optional)')).toHaveValue(
    'The past form of 救う.',
  );
  // Unchanged save round trip.
  await details.getByRole('button', { name: 'Save sentence', exact: true }).click();
  await expect(details.getByRole('button', { name: 'Save sentence' })).toHaveCount(0);
  expect((await readTable<Example>(page, 'examples')).find((e) => e.id === single.id)).toEqual(
    single,
  );
  // Cancel keeps it unchanged.
  await details.getByRole('button', { name: 'Edit sentence', exact: true }).click();
  await details.getByLabel('English translation').fill('Changed and cancelled.');
  await details.getByRole('button', { name: 'Cancel sentence edit', exact: true }).click();
  expect((await readTable<Example>(page, 'examples')).find((e) => e.id === single.id)).toEqual(
    single,
  );
  // Live edits with a conjugated surface.
  await details.getByRole('button', { name: 'Edit sentence', exact: true }).click();
  const preview = details.locator('.editor-preview');
  await preview.getByRole('tab', { name: 'Sentence typing' }).click();
  await details.getByLabel('Japanese sentence', { exact: true }).fill('彼女は猫を救った。');
  await details.getByLabel('English translation').fill('She saved the cat.');
  await expect(preview.locator('.question-prompt')).toContainText('＿＿＿');
  await expect(preview.locator('.context-translation')).toHaveText('She saved the cat.');
  await expect(preview.locator('.preview-summary')).toContainText('救った / すくった');
  // Invalid input: the text to hide must be in the sentence.
  await details.getByLabel('Text to hide').fill('助けた');
  await expect(details.getByText('Not found in the Japanese sentence.')).toBeVisible();
  await expect(preview).toContainText('does not appear in the Japanese sentence');
  await details.getByRole('button', { name: 'Save sentence', exact: true }).click();
  await expect(details.getByRole('alert')).toContainText('does not appear');
  await details.getByLabel('Text to hide').fill('救った');
  await preview.getByRole('tab', { name: 'Sentence choice' }).click();
  await expect(preview.locator('.answer-card')).toHaveCount(3);
  await preview.getByRole('button', { name: '食べた' }).click();
  await expect(preview.locator('.feedback-incorrect')).toBeVisible();
  await preview.getByRole('tab', { name: 'Example' }).click();
  await expect(preview.locator('.sentence-translation')).toHaveText('She saved the cat.');
  for (const value of ['dark', 'light'] as const) {
    await theme(page, value);
    await page.screenshot({ path: `${shots}/edit-sentence-desktop-${value}.png` });
  }
  await details.getByRole('button', { name: 'Save sentence', exact: true }).click();
  await expect(details.getByRole('button', { name: 'Save sentence' })).toHaveCount(0);
  const edited = (await readTable<Example>(page, 'examples')).find((e) => e.id === single.id)!;
  expect(edited.segments).toEqual([
    { text: '彼女は猫を', blank: false, acceptedAnswers: [] },
    { text: '救った', blank: true, acceptedAnswers: ['救った', 'すくった'] },
    { text: '。', blank: false, acceptedAnswers: [] },
  ]);
  expect(edited.distractors).toEqual(single.distractors);
  expect(edited.explanation).toBe(single.explanation);
  // Legacy multi-blank: only the translation and note can change.
  await page.keyboard.press('Escape');
  details = await openWord(page, '水');
  await details.getByRole('button', { name: 'Edit sentence', exact: true }).click();
  await expect(details.getByText('This sentence has 2 hidden parts.')).toBeVisible();
  await expect(details.getByLabel('Japanese sentence', { exact: true })).toHaveCount(0);
  await expect(details.getByLabel('Practice this sentence')).toHaveCount(0);
  await details.locator('.editor-preview').getByRole('tab', { name: 'Sentence typing' }).click();
  await expect(details.locator('.editor-preview')).toContainText('one hidden part');
  await theme(page, 'light');
  await page.screenshot({ path: `${shots}/legacy-sentence-desktop-light.png` });
  await details.getByLabel('English translation').fill('Water and a book');
  await details.getByRole('button', { name: 'Save sentence', exact: true }).click();
  await expect(details.getByRole('button', { name: 'Save sentence' })).toHaveCount(0);
  expect((await readTable<Example>(page, 'examples')).find((e) => e.id === legacy.id)).toEqual({
    ...legacy,
    translation: 'Water and a book',
  });
  expect(await learningRecords(page)).toEqual(before);
});

test('New sentences: repeated text, example only and wrong answer choices', async ({ page }) => {
  await page.setViewportSize(desktop);
  await seed(page);
  const details = await openWord(page, '救う');
  await details.getByRole('button', { name: 'Add example sentence', exact: true }).click();
  await details.getByLabel('Japanese sentence', { exact: true }).fill('救うと言って、救う。');
  await details.getByLabel('English translation').fill('Said it would save, and saved.');
  await details.getByLabel('Practice this sentence').check();
  // Preselected: the word's written form, with a choice because it appears twice.
  await expect(details.getByLabel('Text to hide')).toHaveValue('救う');
  await expect(details.getByText('“救う” appears 2 times. Which one?')).toBeVisible();
  const preview = details.locator('.editor-preview');
  await preview.getByRole('tab', { name: 'Sentence typing' }).click();
  await expect(preview).toContainText('Choose which one to hide.');
  await details.getByRole('radio').nth(1).check();
  await expect(preview.locator('.question-prompt')).toHaveText(/^救うと言[ぁ-ゟ]*って、＿＿＿。$/);
  await expect(preview.getByRole('tab', { name: 'Sentence choice' })).toContainText('unavailable');
  await details.getByLabel('Wrong answer choices · one per line').fill('食べる\n飲む');
  await preview.getByRole('tab', { name: 'Sentence choice' }).click();
  await expect(preview.locator('.answer-card')).toHaveCount(3);
  await details.getByRole('button', { name: 'Save sentence', exact: true }).click();
  await expect(details.getByRole('button', { name: 'Save sentence' })).toHaveCount(0);
  const repeated = (await readTable<Example>(page, 'examples')).find(
    (e) => e.japanese === '救うと言って、救う。',
  )!;
  expect(repeated.segments.map((s) => s.text)).toEqual(['救うと言って、', '救う', '。']);
  expect(repeated.segments[1].acceptedAnswers).toEqual(['救う']);
  expect(repeated.distractors).toEqual(['食べる', '飲む']);
  // Example only.
  await details.getByRole('button', { name: 'Add example sentence', exact: true }).click();
  await details.getByLabel('Japanese sentence', { exact: true }).fill('人を救う仕事。');
  await details.getByLabel('English translation').fill('Work that saves people.');
  await expect(details.getByLabel('Text to hide')).toHaveCount(0);
  await preview.getByRole('tab', { name: 'Sentence typing' }).click();
  await expect(preview).toContainText('example only');
  await details.getByRole('button', { name: 'Save sentence', exact: true }).click();
  await expect(details.getByRole('button', { name: 'Save sentence' })).toHaveCount(0);
  const basic = (await readTable<Example>(page, 'examples')).find(
    (e) => e.japanese === '人を救う仕事。',
  )!;
  expect(basic.segments).toEqual([]);
  expect(basic.targetVocabularyId).toBeUndefined();
  expect(basic.vocabularyIds).toEqual(['w-sukuu']);
});

test('Add word from a pack: live preview of the new word; phone layout', async ({ page }) => {
  await page.setViewportSize(phone);
  await seed(page);
  await page.goto('/packs/folders');
  await page.getByRole('button', { name: 'Manage Editors pack', exact: true }).first().click();
  await page.getByRole('button', { name: 'Add word', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Add word' });
  const preview = dialog.locator('.editor-preview');
  await expect(preview).toContainText('Enter the written form');
  await dialog.getByLabel('Japanese written form *').fill('助ける');
  await dialog.getByLabel('Kana reading', { exact: true }).fill('たすける');
  await dialog.getByLabel('English meanings · one per line *').fill('to help\nto rescue');
  await preview.getByRole('tab', { name: 'Type the meaning' }).click();
  await expect(preview.locator('.preview-summary')).toContainText('to help / to rescue');
  await preview.getByRole('tab', { name: 'Sentence typing' }).click();
  await expect(preview).toContainText('Save the word');
  // Phone: the preview follows the fields and the actions follow it, without overflow.
  const form = await dialog.locator('.editor-form').boundingBox();
  const box = await preview.boundingBox();
  const actions = await dialog.locator('.editor-actions').boundingBox();
  expect(box!.y).toBeGreaterThanOrEqual(form!.y + form!.height);
  expect(actions!.y).toBeGreaterThanOrEqual(box!.y + box!.height);
  await noHorizontalOverflow(page);
  for (const value of ['dark', 'light'] as const) {
    await theme(page, value);
    await preview.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${shots}/add-word-phone-${value}.png` });
  }
  await dialog.getByRole('button', { name: 'Save and close', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const saved = (await readTable<Word>(page, 'words')).find((w) => w.japanese === '助ける')!;
  expect(saved.packIds).toEqual([packId]);
  expect(await readTable(page, 'attempts')).toEqual([]);
});

test('Edit word on a phone: fields, preview switcher and sentence editor fit', async ({ page }) => {
  await page.setViewportSize(phone);
  await seed(page);
  const dialog = await openEditWord(page, '救う');
  const preview = dialog.locator('.editor-preview').first();
  await preview.getByRole('tab', { name: 'Type the meaning' }).click();
  await dialog.getByLabel('Also accept for “save (someone)”').fill('save\nrescue');
  await expect(preview.locator('.preview-summary')).toContainText('save (someone) / save / rescue');
  for (const tab of await preview.getByRole('tab').all()) {
    const box = (await tab.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(phone.width);
  }
  await noHorizontalOverflow(page);
  for (const value of ['dark', 'light'] as const) {
    await theme(page, value);
    await preview.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${shots}/edit-word-phone-${value}.png` });
  }
  await dialog.getByRole('button', { name: 'Edit sentence', exact: true }).click();
  await dialog.getByLabel('Text to hide').fill('救っ');
  const sentencePreview = dialog.locator('.editor-preview').nth(1);
  await sentencePreview.getByRole('tab', { name: 'Sentence typing' }).click();
  await expect(sentencePreview.locator('.question-prompt')).toContainText('＿＿＿た。');
  await noHorizontalOverflow(page);
  for (const value of ['dark', 'light'] as const) {
    await theme(page, value);
    await sentencePreview.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${shots}/edit-sentence-phone-${value}.png` });
  }
  await dialog.getByRole('button', { name: 'Cancel sentence edit', exact: true }).click();
  expect((await readTable<Example>(page, 'examples')).find((e) => e.id === single.id)).toEqual(
    single,
  );
});

test('Edit sentence from practice feedback: the next question uses the saved edit', async ({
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
  const dialog = page.getByRole('dialog', { name: 'Edit sentence' });
  await dialog.getByLabel('English translation').fill('He rescued the child.');
  const preview = dialog.locator('.editor-preview');
  await preview.getByRole('tab', { name: 'Sentence typing' }).click();
  await preview.getByLabel('Your answer').fill('救った');
  await preview.getByRole('button', { name: 'Check answer' }).click();
  await expect(preview.locator('.feedback-correct')).toBeVisible();
  await page.screenshot({ path: `${shots}/practice-edit-sentence-desktop-dark.png` });
  await dialog.getByRole('button', { name: 'Save sentence', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  // The submitted question keeps its snapshot; the preview recorded nothing.
  await expect(page.locator('.context-translation')).toHaveText('He saved the child.');
  expect((await readTable(page, 'attempts')).length).toBe(attempts);
  await page.getByRole('button', { name: /^Continue/ }).click();
  await expect(page.locator('.context-translation')).toHaveText('He rescued the child.');
});
