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
import type { Example, Word } from '../src/domain/models';

// v0.16.9 (owner issue #21): one Edit sentence screen, explicit Hide note choices for sentence
// and word notes, the word's own meanings in every feedback, live previews of pending edits and
// missing-configuration guidance from both editors. Synthetic data only.

const shots = process.env.KOTOBA_SHOTS ?? 'artifacts/v0169';
mkdirSync(shots, { recursive: true });
const desktop = { width: 1440, height: 900 };
const phones = [320, 390, 425];
const t = '2024-01-01T00:00:00.000Z';
const pack = 'pack-a';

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
    packIds: [pack],
    createdAt: t,
    updatedAt: t,
    archived: false,
    ...extra,
  }) as Word;
const shiren = word('w-shiren', '試練', 'しれん', ['trial', 'ordeal', 'test'], {
  meaningDetails: [
    { id: 'sense-trial', meaning: 'trial', acceptedAnswers: [] },
    { id: 'sense-ordeal', meaning: 'ordeal', acceptedAnswers: ['tribulation'] },
    { id: 'sense-test', meaning: 'test', acceptedAnswers: [] },
  ],
});
const matsu = word('w-matsu', '待つ', 'まつ', ['to wait']);
const words = [
  shiren,
  matsu,
  word('w-water', '水', 'みず', ['water']),
  word('w-book', '本', 'ほん', ['book']),
  word('w-eat', '食べる', 'たべる', ['to eat']),
  word('w-dog', '犬', 'いぬ', ['dog']),
];
const NOTE = '試練（しれん）— trial......................';
// Saved before v0.16.9: no Hide note choice, stale context meanings, a linked sense whose
// accepted-only answer must never become the definition.
const trial: Example = {
  id: 'ex-shiren',
  japanese: '旅人は厳しい試練を乗り越えた。',
  translation: 'The traveler overcame a severe trial.',
  vocabularyIds: ['w-shiren'],
  targetVocabularyId: 'w-shiren',
  targetSurface: '試練',
  meaningId: 'sense-ordeal',
  contextMeanings: ['hardship'],
  segments: [
    { text: '旅人は厳しい', blank: false, acceptedAnswers: [] },
    { text: '試練', blank: true, acceptedAnswers: ['試練', 'しれん'] },
    { text: 'を乗り越えた。', blank: false, acceptedAnswers: [] },
  ],
  explanation: NOTE,
};
const SENTENCE = 'ここでしばらく待っていてくれ。';
const blankOf = (japanese: string, before: string, surface: string) => [
  { text: before, blank: false, acceptedAnswers: [] },
  { text: surface, blank: true, acceptedAnswers: [surface, 'まって'] },
  { text: japanese.slice(before.length + surface.length), blank: false, acceptedAnswers: [] },
];
const wait: Example = {
  id: 'ex-wait',
  japanese: SENTENCE,
  translation: 'Wait here for a while.',
  vocabularyIds: ['w-matsu'],
  targetVocabularyId: 'w-matsu',
  targetSurface: '待って',
  segments: blankOf(SENTENCE, 'ここでしばらく', '待って'),
};
const station: Example = {
  id: 'ex-station',
  japanese: '駅で友達を待っている。',
  translation: 'I am waiting for a friend at the station.',
  vocabularyIds: ['w-matsu'],
  targetVocabularyId: 'w-matsu',
  targetSurface: '待って',
  segments: blankOf('駅で友達を待っている。', '駅で友達を', '待って'),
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

async function seed(page: Page, examples: Example[] = [trial, wait, station]) {
  await page.goto('/');
  await page.getByRole('heading', { name: 'Home', exact: true }).waitFor();
  await put(page, {
    packs: [{ id: pack, name: 'Pack A', description: '', starter: false }],
    words,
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

/** Edit sentence opened directly, from the word's details. */
async function openDirectSentence(page: Page, japanese: string, nth = 0) {
  await page.goto('/vocabulary');
  await page.getByLabel('Search vocabulary').fill(japanese);
  await page.locator('.word-link', { hasText: japanese }).first().click();
  await page.getByRole('button', { name: 'Edit sentence', exact: true }).nth(nth).click();
  await expect(page.getByRole('dialog', { name: 'Edit sentence' })).toBeVisible();
  return page.locator('.editor-dialog');
}

const highlighted = (page: Page) =>
  page.evaluate(() => {
    const registry = (CSS as unknown as { highlights?: Map<string, Set<Range>> }).highlights;
    const highlight = registry?.get('kotoba-editing');
    const text = (range: Range) => {
      const copy = range.cloneContents();
      copy.querySelectorAll('rt, rp').forEach((node) => node.remove());
      return copy.textContent ?? '';
    };
    return highlight ? [...highlight].map(text) : [];
  });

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

/** Controls of the fields and of the action bar never touch. */
async function noTouchingControls(editor: Locator) {
  for (const area of ['.editor-fields', '.editor-actions']) {
    const boxes = await editor
      .locator(area)
      .locator('button:visible, input:visible, textarea:visible, select:visible, label:visible')
      .evaluateAll((nodes) =>
        nodes
          .filter(
            (node) =>
              !node.closest('.preview-panel, .blank-characters, .chip') &&
              !(node instanceof HTMLInputElement && node.closest('label')),
          )
          .filter((node) => !(node instanceof HTMLLabelElement) || node.matches('.hide-note'))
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

async function learningRecords(page: Page) {
  const counts: Record<string, number> = {};
  for (const table of ['attempts', 'sessions', 'studyTime', 'undoCheckpoints'])
    counts[table] = (await readTable(page, table)).length;
  return counts;
}
const stored = async (page: Page, id: string) =>
  (await readTable<Example>(page, 'examples')).find((example) => example.id === id);
const storedWord = async (page: Page, id: string) =>
  (await readTable<Word>(page, 'words')).find((item) => item.id === id);

test.beforeEach(async ({ page }) => {
  await page.route('https://*.supabase.co/**', (r) => r.abort());
});

test('§1 one Edit sentence screen: fields, then the note with Hide note; no After answering view', async ({
  page,
}) => {
  await page.setViewportSize(desktop);
  await seed(page);
  const editor = await openDirectSentence(page, '試練');
  // Top to bottom: sentence with Change blank, translation, Fill in the blank, accepted answers,
  // multiple choice, the divider and the note.
  const order = await editor
    .locator(
      '.editor-fields :is(label[for], .field > span, .field > label, .switch-row .field-label, .chip-field > .field-label, .add-choices, .note-field .field-label, .change-blank)',
    )
    .allInnerTexts();
  expect(order.map((text) => text.trim()).filter(Boolean)).toEqual([
    'Japanese sentence',
    'Change blank',
    'English translation',
    'Fill in the blank',
    'Accepted when typing',
    'Customize choices',
    'Note (optional)',
  ]);
  await expect(editor.getByLabel('Hide note')).toBeChecked();
  await expect(editor.getByLabel('Note (optional)')).toHaveValue(NOTE);
  await expect(
    editor.getByText('Add a grammar tip or explain how the word is used here.'),
  ).toBeVisible();
  await expect(editor.locator('.note-field.note-divided')).toHaveCSS('border-top-style', 'solid');
  for (const gone of [/^After answering/, 'Done']) {
    await expect(editor.getByRole('button', { name: gone, exact: true })).toHaveCount(0);
  }
  await expect(editor.getByText('Meaning shown after answering')).toHaveCount(0);
  await expect(editor.getByLabel('Linked meaning')).toHaveCount(0);
  await expect(editor.getByRole('button', { name: 'Save sentence', exact: true })).toBeVisible();
  await noTouchingControls(editor);
  await both(page, 'sentence-desktop');
  for (const width of phones) {
    await page.setViewportSize({ width, height: 800 });
    await noTouchingControls(editor);
    await editor.locator('.note-field').scrollIntoViewIfNeeded();
    await both(page, `sentence-${width}`);
  }
});

test('§2 §3 the 試練 note: hidden on first use, shown exactly when unhidden, saved and practiced', async ({
  page,
}) => {
  await page.setViewportSize(desktop);
  // Only this sentence, so the practice question below is the 試練 sentence.
  await seed(page, [trial]);
  const before = await learningRecords(page);
  let editor = await openDirectSentence(page, '試練');
  const note = editor.getByLabel('Note (optional)');
  const hide = editor.getByLabel('Hide note');
  // Focusing the note shows After answering, although the preview was closed.
  await expect(editor.locator('.editor-preview')).toHaveCount(0);
  await note.focus();
  const feedback = editor.locator('.feedback-preview');
  await expect(feedback).toBeVisible();
  const panel = feedback.locator('.preview-panel');
  // The word's three meanings once, never the stale “hardship” or the linked sense's answer.
  await expect(panel.locator('.learning-meaning')).toHaveText('trial / ordeal / test');
  await expect(panel).not.toContainText('hardship');
  await expect(panel).not.toContainText('tribulation');
  // Hidden: no note block in the simulated answer, a quiet cue outside it.
  // While it is written the note shows at once, marked as this editor's only (v0.17.0).
  await expect(panel.locator('.draft-note')).toHaveText(NOTE);
  const cue = panel.locator('.note-hidden-cue');
  await expect(cue).toHaveText('Note hidden in practice');
  await expect(panel.locator('.feedback .note-hidden-cue')).toHaveCount(0);
  await both(page, 'note-hidden-desktop');
  await cue.click();
  await expect(hide).toBeFocused();
  await expect(editor.locator('.hide-note')).toHaveClass(/cue-pulse/);
  // Unchecked: the exact text, highlighted, updating while typing.
  await hide.uncheck();
  await expect(panel.locator('.learning-note:not(.draft-note)')).toHaveText(NOTE);
  await expect(panel.locator('.draft-note')).toHaveCount(0);
  await expect(cue).toHaveCount(0);
  await note.focus();
  await expect.poll(() => highlighted(page)).toEqual([NOTE]);
  await note.press('End');
  await note.pressSequentially('!');
  await expect(panel.locator('.learning-note')).toHaveText(`${NOTE}!`);
  await expect(note).toBeFocused();
  await both(page, 'note-visible-typing-desktop');
  // Toggling never changes the text.
  await hide.check();
  await expect(note).toHaveValue(`${NOTE}!`);
  await hide.uncheck();
  // Leaving the note restores the closed preview.
  await editor.getByLabel('English translation').focus();
  await expect(editor.locator('.editor-preview')).toHaveCount(0);
  // Cancel asks, then stores nothing.
  await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
  await confirmDialog(page, 'Discard changes');
  await expect(editor).toHaveCount(0);
  expect(await stored(page, 'ex-shiren')).toEqual(trial);
  // Reopen, show it, save: the text is unchanged and the choice is stored.
  editor = await openDirectSentence(page, '試練');
  await expect(editor.getByLabel('Hide note')).toBeChecked();
  await editor.getByLabel('Hide note').uncheck();
  await editor.getByRole('button', { name: 'Save sentence', exact: true }).click();
  await expect(editor).toHaveCount(0);
  const saved = (await stored(page, 'ex-shiren'))!;
  expect(saved).toEqual({ ...trial, explanationHidden: false });
  editor = await openDirectSentence(page, '試練');
  await expect(editor.getByLabel('Hide note')).not.toBeChecked();
  await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(await learningRecords(page)).toEqual(before);
  // A fresh practice question shows the note exactly and the word's own meanings.
  const setup = await customPractice(page, ['Sentence completion']);
  await setup.getByRole('button', { name: 'Start practice', exact: true }).click();
  await page.getByLabel('Your answer').fill('しれん');
  await page.getByRole('button', { name: /^Check answer/ }).click();
  const practiced = page.locator('.vocabulary-feedback');
  await expect(practiced.locator('.learning-meaning')).toHaveText('trial / ordeal / test');
  await expect(practiced.locator('.learning-note')).toHaveText(NOTE);
  await both(page, 'practice-note-visible-desktop');
  await page.setViewportSize({ width: 390, height: 844 });
  await both(page, 'practice-note-visible-390');
});

test('§3 the word note under Notes, tags & source: its own Hide note and a live preview', async ({
  page,
}) => {
  await page.setViewportSize(desktop);
  await seed(page, [{ ...trial, explanationHidden: false }]);
  const editor = await openEditWord(page, '試練');
  await editor.getByRole('button', { name: /^Notes, tags & source/ }).click();
  const note = editor.getByLabel('Notes', { exact: true });
  const hide = editor.getByLabel('Hide note');
  // A new note starts hidden.
  await expect(hide).toBeChecked();
  await note.focus();
  const panel = editor.locator('.feedback-preview .preview-panel');
  await expect(panel).toBeVisible();
  await note.fill('Used for hardships that test character.');
  await expect(panel.locator('.draft-note')).toHaveText('Used for hardships that test character.');
  await expect(panel.locator('.note-hidden-cue')).toBeVisible();
  await hide.uncheck();
  await expect(panel.locator('.draft-note')).toHaveCount(0);
  await expect(panel.locator('.learning-word-note')).toHaveText(
    'Used for hardships that test character.',
  );
  // Word and sentence notes stay independent; each shows once.
  await expect(panel.locator('.learning-note')).toHaveText(NOTE);
  await note.focus();
  await expect.poll(() => highlighted(page)).toEqual(['Used for hardships that test character.']);
  // Tags and source need no preview.
  await editor.getByLabel('Source').focus();
  await expect(editor.locator('.feedback-preview')).toHaveCount(0);
  await both(page, 'word-note-desktop');
  await note.focus();
  for (const width of phones) {
    await page.setViewportSize({ width, height: 760 });
    await note.focus();
    await expect(editor.locator('.feedback-preview')).toBeVisible();
    await expect(note).toBeInViewport();
    await both(page, `word-note-${width}`);
  }
  await page.setViewportSize(desktop);
  await editor.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(editor.getByRole('button', { name: /^Notes, tags & source/ })).toContainText('Note');
  await editor.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(editor).toHaveCount(0);
  const saved = (await storedWord(page, 'w-shiren'))!;
  expect(saved.notes).toBe('Used for hardships that test character.');
  expect(saved.notesHidden).toBe(false);
  expect((await stored(page, 'ex-shiren'))!.explanationHidden).toBe(false);
});

test('§2 §4 a renamed meaning and pending edits show in the preview before they are committed', async ({
  page,
}) => {
  await page.setViewportSize(desktop);
  await seed(page);
  const editor = await openEditWord(page, '試練');
  await editor.getByRole('button', { name: 'Preview', exact: true }).click();
  const preview = editor.locator('.editor-preview');
  const select = preview.getByLabel('Exercise');
  await select.selectOption('ja-en-type');
  // A meaning typed but not added yet.
  await editor.getByRole('button', { name: 'Add meaning', exact: true }).click();
  const input = editor.getByRole('textbox', { name: 'New meaning', exact: true });
  await input.pressSequentially('challenge');
  await expect(preview.locator('.preview-summary')).toContainText('challenge');
  await expect.poll(() => highlighted(page)).toEqual(['challenge']);
  await expect(input).toBeFocused();
  await both(page, 'pending-meaning-desktop');
  await input.press('Escape');
  // Accepted answers are listed only while answers are edited (v0.17.0).
  await expect(preview.locator('.preview-summary')).toHaveCount(0);
  // A chip edited but not committed: the preview follows it; Escape restores it.
  await editor.getByRole('button', { name: 'Edit trial', exact: true }).click();
  const edit = editor.getByRole('textbox', { name: 'Edit trial', exact: true });
  await edit.fill('trial run');
  await expect(preview.locator('.preview-summary')).toContainText('trial run');
  await edit.press('Escape');
  await expect(preview.locator('.preview-summary')).toHaveCount(0);
  // Renamed and committed: After answering follows it.
  await editor.getByRole('button', { name: 'Edit trial', exact: true }).click();
  await edit.fill('trial (hardship)');
  await edit.press('Enter');
  await select.selectOption('after-answering');
  await expect(preview.locator('.learning-meaning')).toHaveText('trial (hardship) / ordeal / test');
  // Other spellings & readings preview too, before Add.
  await editor.getByRole('button', { name: /^Other spellings & readings/ }).click();
  await expect(editor.locator('.editor-preview')).toBeVisible();
  await editor.getByRole('button', { name: 'Add variant', exact: true }).click();
  await editor
    .getByRole('textbox', { name: 'Accepted Japanese variant', exact: true })
    .pressSequentially('試煉');
  await expect(editor.locator('.editor-preview').getByLabel('Exercise')).toHaveValue(
    'word-building',
  );
  await expect(editor.locator('.preview-summary')).toContainText('試煉');
  await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
  await confirmDialog(page, 'Discard changes');
  await expect(page.getByRole('dialog', { name: 'Edit word' })).toBeVisible();
  await expect(editor.getByLabel('Japanese', { exact: true })).toBeVisible();
  await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
  await confirmDialog(page, 'Discard changes');
  expect(await storedWord(page, 'w-shiren')).toEqual(shiren);
  // In the sentence editor: a typed answer before Add.
  const sentence = await openDirectSentence(page, '試練');
  await sentence.getByRole('button', { name: 'Preview', exact: true }).click();
  await sentence.getByRole('button', { name: 'Add accepted answer', exact: true }).click();
  await sentence
    .getByRole('textbox', { name: 'Accepted answer', exact: true })
    .pressSequentially('シレン');
  await expect(sentence.locator('.editor-preview').getByLabel('Exercise')).toHaveValue(
    'sentence-completion',
  );
  await expect(sentence.locator('.preview-summary')).toContainText('シレン');
  await sentence.getByRole('button', { name: 'Cancel', exact: true }).click();
  await confirmDialog(page, 'Discard changes');
  await expect(sentence).toHaveCount(0);
  expect(await stored(page, 'ex-shiren')).toEqual(trial);
});

test('§5 Edit word: Sentence choice without usable words leads to the sentence and its own wrong choices', async ({
  page,
}) => {
  await page.setViewportSize(desktop);
  await seed(page);
  await archiveOthers(page, 'w-matsu');
  const editor = await openEditWord(page, '待つ');
  await editor.getByRole('button', { name: 'Preview', exact: true }).click();
  const select = editor.locator('.editor-preview').getByLabel('Exercise');
  // Its normal name, no “unavailable”.
  await expect(select.locator('option', { hasText: 'Sentence choice' })).toHaveText(
    'Sentence choice',
  );
  await select.selectOption('sentence-choice');
  const guide = editor.locator('.preview-guide');
  await expect(guide).toContainText('Choose a sentence to add a wrong choice to.');
  await expect(editor.getByText('Not available')).toHaveCount(0);
  // Several sentences: each named.
  const buttons = guide.getByRole('button');
  await expect(buttons).toHaveText([
    /駅で友達を待っている。.*I am waiting for a friend at the station\./,
    /ここでしばらく待っていてくれ。.*Wait here for a while\./,
  ]);
  await both(page, 'word-choice-guide-desktop');
  await buttons.filter({ hasText: SENTENCE }).click();
  await expect(page.getByRole('dialog', { name: 'Edit sentence' })).toBeVisible();
  await expect(editor.getByLabel('Japanese sentence')).toHaveValue(SENTENCE);
  const add = editor.locator('[data-edit="choice"] .chip-input');
  await expect(add).toHaveClass(/cue-pulse/);
  await expect(add).toBeInViewport({ ratio: 1 });
  await expect(editor.locator('.editor-preview').getByLabel('Exercise')).toHaveValue(
    'sentence-choice',
  );
  await both(page, 'word-choice-sentence-desktop');
  // A pending wrong choice works before Enter; removing the final one guides again.
  const wrong = editor.getByRole('textbox', { name: 'Wrong choice', exact: true });
  await wrong.pressSequentially('すぐ');
  await expect(editor.locator('.preview-panel .answer-card')).toHaveCount(2);
  await expect(wrong).toBeFocused();
  await wrong.press('Enter');
  await expect(chips(editor, 'Multiple choice')).toHaveText(['待って', 'すぐ']);
  await editor.getByRole('button', { name: 'Remove すぐ', exact: true }).click();
  await expect(editor.locator('.preview-guide')).toBeVisible();
  await expect(editor.locator('.add-choices')).toHaveClass(/cue-pulse/);
  // Cancel returns to the word with its preview selection; nothing is stored.
  await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Edit word' })).toBeVisible();
  await expect(select).toHaveValue('sentence-choice');
  expect(await stored(page, 'ex-wait')).toEqual(wait);
  // Done with a choice: the word preview works at once, before saving.
  await editor
    .locator('.preview-guide')
    .getByRole('button', { name: `Edit sentence ${SENTENCE}` })
    .click();
  await addChip(editor, 'wrong choice', 'すぐ');
  await editor.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(select).toHaveValue('sentence-choice');
  await expect(editor.locator('.preview-panel .answer-card')).toHaveCount(2);
  expect(await stored(page, 'ex-wait')).toEqual(wait);
  await editor.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(editor).toHaveCount(0);
  expect((await stored(page, 'ex-wait'))!.distractors).toEqual(['すぐ']);
});

test('§5 the other needs: Add sentence, Fill in the blank and the blank picker', async ({
  page,
}) => {
  await page.setViewportSize(desktop);
  const plain = { ...wait, segments: [], targetSurface: undefined, targetVocabularyId: undefined };
  await seed(page, [plain]);
  let editor = await openEditWord(page, '待つ');
  await editor.getByRole('button', { name: 'Preview', exact: true }).click();
  const select = editor.locator('.editor-preview').getByLabel('Exercise');
  await select.selectOption('sentence-completion');
  // One sentence: straight to it (v0.17.0), with the missing blank first.
  await expect(page.getByRole('dialog', { name: 'Edit sentence' })).toBeVisible();
  await expect(editor.locator('.edit-cue')).toHaveText(
    'Turn on Fill in the blank to use this sentence in exercises.',
  );
  await expect(editor.getByRole('switch', { name: 'Fill in the blank' })).toHaveClass(/cue-pulse/);
  await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
  // No sentence: Add sentence pulses.
  editor = await openEditWord(page, '水');
  await editor.getByRole('button', { name: 'Preview', exact: true }).click();
  await editor.locator('.editor-preview').getByLabel('Exercise').selectOption('sentence-choice');
  await expect(editor.locator('.preview-guide')).toContainText('Add a sentence');
  await expect(editor.locator('.add-sentence')).toHaveClass(/cue-pulse/);
  await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
  // In the sentence editor: Fill in the blank on without a blank cues the picker.
  editor = await openDirectSentence(page, '待つ');
  await editor.getByRole('button', { name: 'Preview', exact: true }).click();
  const sentenceSelect = editor.locator('.editor-preview').getByLabel('Exercise');
  await sentenceSelect.selectOption('sentence-completion');
  await expect(editor.locator('.preview-guide')).toContainText('Turn on Fill in the blank');
  await expect(editor.getByRole('switch', { name: 'Fill in the blank' })).toHaveClass(/cue-pulse/);
  await editor.getByLabel('English translation').fill('Wait here.');
  await editor.getByLabel('Japanese sentence').fill('ここで待っててくれ。');
  await editor.getByRole('switch', { name: 'Fill in the blank' }).click();
  // The only exact place of the word would be preselected; 待って is inflected, so it is chosen.
  await expect(editor.locator('.blank-picker')).toBeVisible();
  // Every entry names the blank picker, also Example; none is “unavailable”.
  for (const id of ['example', 'sentence-completion']) {
    await sentenceSelect.selectOption(id);
    await expect(editor.locator('.preview-guide')).toContainText('Choose the blank');
  }
  await expect(sentenceSelect.locator('option', { hasText: 'unavailable' })).toHaveCount(0);
  // The four taps of v0.16.8 still extend from the first.
  const picker = editor.locator('.blank-picker');
  for (const char of ['待', 'っ', 'て'])
    await picker.getByRole('button', { name: char, exact: true }).first().click();
  await expect(picker.locator('.blank-result')).toHaveText('ここで＿＿＿てくれ。');
});

test('§5 Edit sentence: the cue on selection, reopening with the same selection and on a phone', async ({
  page,
}) => {
  await page.setViewportSize(desktop);
  await seed(page);
  await archiveOthers(page, 'w-matsu');
  const editor = await openDirectSentence(page, '待つ');
  const toggle = editor.getByRole('button', { name: 'Preview', exact: true });
  await toggle.click();
  const select = editor.locator('.editor-preview').getByLabel('Exercise');
  await expect(select.locator('option', { hasText: 'Sentence choice' })).toHaveText(
    'Sentence choice',
  );
  await select.selectOption('sentence-choice');
  const add = editor.locator('[data-edit="choice"] .chip-input');
  await expect(add).toHaveClass(/cue-pulse/);
  await expect(add).not.toHaveClass(/cue-pulse/, { timeout: 3000 });
  // Closing and reopening the preview with the same selection cues again. The empty field closed
  // when it lost focus, so the button that opens it is cued.
  await toggle.click();
  await toggle.click();
  await expect(editor.locator('.add-choices')).toHaveClass(/cue-pulse/);
  // Phones: the preview's own action leads back to the control.
  await page.setViewportSize({ width: 390, height: 800 });
  await expect(editor.locator('.preview-guide')).toBeVisible();
  await both(page, 'sentence-choice-guide-390');
  await editor
    .locator('.preview-guide')
    .getByRole('button', { name: 'Add a wrong choice' })
    .click();
  await expect(editor.locator('.editor-main')).toBeVisible();
  await expect(add).toBeInViewport();
  await expect(add).toHaveClass(/cue-pulse/);
  await both(page, 'sentence-choice-cue-390');
  expect(await stored(page, 'ex-wait')).toEqual(wait);
});

test('§5 phones: the word-level missing-choice flow keeps a clear way back', async ({ page }) => {
  for (const width of phones) {
    await page.setViewportSize({ width, height: 800 });
    await seed(page);
    await archiveOthers(page, 'w-matsu');
    const editor = await openEditWord(page, '待つ');
    await editor.getByRole('button', { name: 'Preview', exact: true }).click();
    await editor.locator('.editor-preview').getByLabel('Exercise').selectOption('sentence-choice');
    await noTouchingControls(editor.locator('.editor-preview'));
    await both(page, `word-choice-guide-${width}`);
    await editor.locator('.preview-guide').getByRole('button').first().click();
    await expect(page.getByRole('dialog', { name: 'Edit sentence' })).toBeVisible();
    const add = editor.locator('[data-edit="choice"] .chip-input');
    await expect(add).toBeInViewport();
    await expect(add).toHaveClass(/cue-pulse/);
    await noTouchingControls(editor);
    await both(page, `word-choice-sentence-${width}`);
    await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Edit word' })).toBeVisible();
    await page.keyboard.press('Escape');
  }
});

test('§4 phones: editing the note pins After answering above it without moving the note', async ({
  page,
}) => {
  await seed(page);
  for (const width of phones) {
    await page.setViewportSize({ width, height: 760 });
    const editor = await openDirectSentence(page, '試練');
    const note = editor.getByLabel('Note (optional)');
    await note.scrollIntoViewIfNeeded();
    const before = (await note.boundingBox())!;
    await note.focus();
    const feedback = editor.locator('.feedback-preview');
    await expect(feedback).toBeVisible();
    const after = (await note.boundingBox())!;
    const pinned = (await feedback.boundingBox())!;
    expect(after.y).toBeGreaterThanOrEqual(pinned.y + pinned.height);
    expect(Math.abs(after.y - before.y)).toBeLessThan(pinned.height + 40);
    await expect(note).toBeInViewport();
    await editor.getByLabel('Hide note').uncheck();
    await expect(feedback.locator('.learning-note')).toHaveText(NOTE);
    await both(page, `note-pinned-${width}`);
    await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
    await confirmDialog(page, 'Discard changes');
    await expect(editor).toHaveCount(0);
  }
  // Reduced motion: a cue is a static outline.
  await archiveOthers(page, 'w-matsu');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize(desktop);
  const editor = await openDirectSentence(page, '待つ');
  await editor.getByRole('button', { name: 'Preview', exact: true }).click();
  await editor.locator('.editor-preview').getByLabel('Exercise').selectOption('sentence-choice');
  const add = editor.locator('[data-edit="choice"] .chip-input');
  await expect(add).toHaveClass(/cue-pulse/);
  expect(await add.evaluate((node) => getComputedStyle(node).animationName)).toBe('none');
});
