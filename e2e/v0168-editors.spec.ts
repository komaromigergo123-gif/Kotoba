import { mkdirSync } from 'node:fs';
import {
  addChip,
  chips,
  confirmDialog,
  expect,
  readTable,
  test,
  type Locator,
  type Page,
} from './fixtures';
import type { Example, Word } from '../src/domain/models';

// v0.16.8 (owner issue #20): live edit highlights in the preview, Sentence choice guidance,
// After answering with its feedback preview, the blank picker, editor cues and Exclude / Include
// in practice in the Edit word footer. Synthetic data only.

const shots = process.env.KOTOBA_SHOTS ?? 'artifacts/v0168';
mkdirSync(shots, { recursive: true });
const desktop = { width: 1440, height: 900 };
const t = '2024-01-01T00:00:00.000Z';
const packA = 'pack-a';
const packB = 'pack-b';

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
    packIds: [packA],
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
const matsu = word('w-matsu', '待つ', 'まつ', ['to wait'], {
  meaningDetails: [{ id: 'sense-wait', meaning: 'to wait', acceptedAnswers: [] }],
});
const hashiru = word('w-hashiru', '走る', 'はしる', ['to run'], { packIds: [packA, packB] });
const words = [
  sukuu,
  matsu,
  hashiru,
  word('w-water', '水', 'みず', ['water']),
  word('w-book', '本', 'ほん', ['book']),
  word('w-eat', '食べる', 'たべる', ['to eat']),
  word('w-dog', '犬', 'いぬ', ['dog']),
  word('w-cat', '猫', 'ねこ', ['cat']),
];
const SENTENCE = 'ここでしばらく待っていてくれ。';
const wait: Example = {
  id: 'ex-wait',
  japanese: SENTENCE,
  translation: 'Wait here for a while.',
  vocabularyIds: ['w-matsu'],
  targetVocabularyId: 'w-matsu',
  targetSurface: '待って',
  meaningId: 'sense-wait',
  segments: [
    { text: 'ここでしばらく', blank: false, acceptedAnswers: [] },
    { text: '待って', blank: true, acceptedAnswers: ['待って', 'まって'] },
    { text: 'いてくれ。', blank: false, acceptedAnswers: [] },
  ],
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

async function seed(page: Page) {
  await page.goto('/');
  await page.getByRole('heading', { name: 'Home', exact: true }).waitFor();
  await put(page, {
    packs: [
      { id: packA, name: 'Pack A', description: '', starter: false },
      { id: packB, name: 'Pack B', description: '', starter: false },
    ],
    words,
    examples: [wait],
  });
}

async function learningRecords(page: Page) {
  const counts: Record<string, number> = {};
  for (const table of ['attempts', 'sessions', 'studyTime', 'undoCheckpoints'])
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

async function openWaitSentence(page: Page) {
  const editor = await openEditWord(page, '待つ');
  await editor.getByRole('button', { name: /^Edit sentence ここでしばらく/ }).click();
  await expect(page.getByRole('dialog', { name: 'Edit sentence' })).toBeVisible();
  return editor;
}

/** The text of every range currently highlighted as being edited. */
const highlighted = (page: Page) =>
  page.evaluate(() => {
    const registry = (CSS as unknown as { highlights?: Map<string, Set<Range>> }).highlights;
    const highlight = registry?.get('kotoba-editing');
    // The marked text without readings shown over kanji.
    const text = (range: Range) => {
      const copy = range.cloneContents();
      copy.querySelectorAll('rt, rp').forEach((node) => node.remove());
      return copy.textContent ?? '';
    };
    return highlight ? [...highlight].map(text) : [];
  });
/** An element's text without readings shown over kanji. */
const plain = (locator: Locator) =>
  locator.evaluate((node) => {
    const copy = node.cloneNode(true) as Element;
    copy.querySelectorAll('rt, rp').forEach((child) => child.remove());
    return copy.textContent ?? '';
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

test.beforeEach(async ({ page }) => {
  await page.route('https://*.supabase.co/**', (r) => r.abort());
});

test('§1 word fields highlight their own item in the preview; a temporary preview restores the selection', async ({
  page,
}) => {
  await page.setViewportSize(desktop);
  await seed(page);
  const before = await learningRecords(page);
  const editor = await openEditWord(page, '救う');
  const japanese = editor.getByLabel('Japanese', { exact: true });
  // Preview stays opt-in: nothing is highlighted while it is closed.
  await japanese.focus();
  await expect(editor.locator('.editor-preview')).toHaveCount(0);
  await editor.getByRole('button', { name: 'Preview', exact: true }).click();
  const preview = editor.locator('.editor-preview');
  const select = preview.getByLabel('Exercise');
  await expect(select).toHaveValue('introduction');
  await japanese.focus();
  await expect.poll(() => highlighted(page)).toEqual(['救う']);
  await expect(japanese).toBeFocused();
  // A meaning the introduction cannot show: Type the meaning shows it while it is edited, and
  // only that meaning is marked (not “save” inside “save (someone)”).
  await editor.getByRole('button', { name: 'Edit rescue', exact: true }).click();
  const edit = editor.getByRole('textbox', { name: 'Edit rescue' });
  await expect(edit).toBeFocused();
  await expect(select).toHaveValue('ja-en-type');
  await expect.poll(() => highlighted(page)).toEqual(['rescue']);
  await page.screenshot({ path: `${shots}/meaning-highlight-desktop.png` });
  // Typing never moves the cursor, focus or the preview.
  await edit.pressSequentially(' me');
  await expect(edit).toBeFocused();
  await expect(edit).toHaveValue('rescue me');
  await expect(select).toHaveValue('ja-en-type');
  await edit.press('Escape');
  await expect(chips(editor, 'English meanings')).toHaveText(['save (someone)', 'rescue']);
  // Editing ended: no highlight and the learner's selection returns.
  await editor.getByRole('heading', { name: 'Preview' }).click();
  await expect.poll(() => highlighted(page)).toEqual([]);
  await expect(select).toHaveValue('introduction');
  // The reading: the Type the reading preview while it is edited.
  await editor.getByLabel('Reading', { exact: true }).focus();
  await expect(select).toHaveValue('reading');
  await expect.poll(() => highlighted(page)).toEqual(['すくう']);
  // A manual choice wins and stays.
  await select.selectOption('ja-en-type');
  await addChip(editor, 'accepted answer', 'to rescue');
  await editor.getByRole('button', { name: 'Edit to rescue', exact: true }).click();
  await expect.poll(() => highlighted(page)).toEqual(['to rescue']);
  await expect(preview.locator('.question-prompt')).not.toContainText('to rescue');
  await editor.getByRole('heading', { name: 'Preview' }).click();
  await expect(select).toHaveValue('ja-en-type');
  // Previewing wrote nothing.
  expect(await learningRecords(page)).toEqual(before);
});

test('§1 §4 §5 sentence fields, the blank picker (taps, endpoints, drag, cancel) and its live preview', async ({
  page,
}) => {
  await page.setViewportSize(desktop);
  await seed(page);
  const before = await learningRecords(page);
  const editor = await openWaitSentence(page);
  await editor.getByRole('button', { name: 'Preview', exact: true }).click();
  const preview = editor.locator('.editor-preview');
  const select = preview.getByLabel('Exercise');
  // English translation: only “Wait here for a while.” is marked.
  await editor.getByLabel('English translation').focus();
  await expect(select).toHaveValue('example');
  await expect.poll(() => highlighted(page)).toEqual(['Wait here for a while.']);
  await both(page, 'translation-highlight-desktop');
  await editor.getByLabel('Japanese sentence').focus();
  await expect.poll(() => highlighted(page)).toEqual([SENTENCE]);

  // The picker: a readable cue, then each tap extends from the first.
  await editor.getByRole('button', { name: 'Change blank', exact: true }).click();
  const picker = editor.locator('.blank-picker');
  const cue = picker.locator('.edit-cue');
  await expect(cue).toHaveText('Select the characters you want to hide.');
  await expect(cue).toBeVisible();
  await expect(picker.getByText('Tap the first and last character')).toHaveCount(0);
  await expect(select).toHaveValue('sentence-completion');
  await both(page, 'picker-desktop');
  const char = (text: string) => picker.getByRole('button', { name: text, exact: true }).first();
  const result = picker.locator('.blank-result');
  const prompt = preview.locator('.question-prompt');
  const actions = await picker.locator('.blank-actions').boundingBox();
  await char('し').click();
  await expect(result).toHaveText('ここで＿＿＿ばらく待っていてくれ。');
  // The cue has served its purpose: hidden, without moving the buttons.
  await expect(cue).toBeHidden();
  expect((await picker.locator('.blank-actions').boundingBox())!.y).toBeCloseTo(actions!.y, 0);
  await char('ば').click();
  await expect(result).toHaveText('ここで＿＿＿らく待っていてくれ。');
  await char('ら').click();
  await expect(result).toHaveText('ここで＿＿＿く待っていてくれ。');
  await char('く').click();
  await expect(result).toHaveText('ここで＿＿＿待っていてくれ。');
  // The blank exercise follows the range; the gap is what is highlighted.
  await expect.poll(() => plain(prompt)).toBe('ここで＿＿＿待っていてくれ。');
  await expect.poll(() => highlighted(page)).toEqual(['＿＿＿']);
  // Endpoints, reverse, one character, shortening and starting over, without closing.
  const startOver = picker.getByRole('button', { name: 'Start over', exact: true });
  for (const [taps, expected] of [
    [['し', 'く'], 'ここで＿＿＿待っていてくれ。'],
    [['く', 'し'], 'ここで＿＿＿待っていてくれ。'],
    [['ら'], 'ここでしば＿＿＿く待っていてくれ。'],
    [['し', 'く', 'ば'], 'ここで＿＿＿らく待っていてくれ。'],
  ] as const) {
    await startOver.click();
    await expect(result).toHaveCount(0);
    for (const text of taps) await char(text).click();
    await expect(result).toHaveText(expected);
    await expect.poll(() => plain(prompt)).toBe(expected);
  }
  // Keyboard: each character is a button.
  await startOver.click();
  await char('し').focus();
  await page.keyboard.press('Enter');
  await char('く').focus();
  await page.keyboard.press('Space');
  await expect(result).toHaveText('ここで＿＿＿待っていてくれ。');
  // Cancel keeps the blank as it was and the preview returns to it.
  await picker.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(picker).toHaveCount(0);
  await expect(editor.locator('.sentence-backdrop mark')).toHaveText('待って');
  await expect.poll(() => plain(prompt)).toBe('ここでしばらく＿＿＿いてくれ。');
  // Mouse drag from し to く.
  await editor.getByRole('button', { name: 'Change blank', exact: true }).click();
  const from = (await char('し').boundingBox())!;
  const to = (await char('く').boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect(result).toHaveText('ここで＿＿＿待っていてくれ。');
  await picker.getByRole('button', { name: 'Use selection', exact: true }).click();
  await expect(editor.locator('.sentence-backdrop mark')).toHaveText('しばらく');
  await editor.getByRole('button', { name: 'Done', exact: true }).click();
  await editor.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(editor).toHaveCount(0);
  const saved = (await readTable<Example>(page, 'examples')).find((e) => e.id === wait.id)!;
  expect(saved.segments.map((s) => [s.text, s.blank])).toEqual([
    ['ここで', false],
    ['しばらく', true],
    ['待っていてくれ。', false],
  ]);
  expect(await learningRecords(page)).toEqual(before);
});

test('§4 touch drag across wrapped rows on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await seed(page);
  const editor = await openWaitSentence(page);
  await editor.getByRole('button', { name: 'Change blank', exact: true }).click();
  const picker = editor.locator('.blank-picker');
  const char = (text: string) => picker.getByRole('button', { name: text, exact: true }).first();
  await char('し').scrollIntoViewIfNeeded();
  const from = (await char('し').boundingBox())!;
  const to = (await char('れ').boundingBox())!;
  // The characters wrap: れ is on a later row.
  expect(to.y).toBeGreaterThan(from.y + from.height / 2);
  await page.evaluate(
    ({ from, to }) => {
      const fire = (type: string, x: number, y: number) =>
        document.elementFromPoint(x, y)!.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            pointerType: 'touch',
            pointerId: 7,
            isPrimary: true,
            clientX: x,
            clientY: y,
            buttons: type === 'pointerup' ? 0 : 1,
          }),
        );
      fire('pointerdown', from.x, from.y);
      fire('pointermove', (from.x + to.x) / 2, (from.y + to.y) / 2);
      fire('pointermove', to.x, to.y);
      fire('pointerup', to.x, to.y);
    },
    {
      from: { x: from.x + from.width / 2, y: from.y + from.height / 2 },
      to: { x: to.x + to.width / 2, y: to.y + to.height / 2 },
    },
  );
  await expect(picker.locator('.blank-result')).toHaveText('ここで＿＿＿。');
  await expect(picker.locator('.blank-characters')).toHaveCSS('touch-action', 'none');
  for (const width of [320, 390, 425]) {
    await page.setViewportSize({ width, height: 800 });
    await noTouchingControls(editor);
    await both(page, `picker-${width}`);
  }
  // Cancel restores the earlier blank.
  await picker.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(editor.locator('.sentence-backdrop mark')).toHaveText('待って');
});

test('§2 Sentence choice without wrong choices guides to + Add multiple choice', async ({
  page,
}) => {
  await page.setViewportSize(desktop);
  await seed(page);
  const editor = await openWaitSentence(page);
  await editor.getByRole('button', { name: 'Preview', exact: true }).click();
  const preview = editor.locator('.editor-preview');
  const select = preview.getByLabel('Exercise');
  await expect(select.locator('option')).toHaveText([
    'Example',
    'Sentence typing',
    'Sentence choice',
  ]);
  // Collapsed: the add button pulses; no error, no “unavailable”.
  await select.selectOption('sentence-choice');
  await expect(editor.locator('.add-choices')).toHaveClass(/cue-pulse/);
  await expect(preview.getByText('Not available')).toHaveCount(0);
  await expect(preview.locator('.preview-waiting')).toBeVisible();
  await page.screenshot({ path: `${shots}/choice-cue-desktop.png` });
  // Expanded: the empty choice input pulses instead.
  await editor.getByRole('button', { name: 'Add multiple choice', exact: true }).click();
  const input = editor.getByRole('textbox', { name: 'Wrong choice' });
  await expect(input).toBeVisible();
  await select.selectOption('example');
  await select.selectOption('sentence-choice');
  await expect(editor.locator('[data-edit="choice"] .chip-input')).toHaveClass(/cue-pulse/);
  // One valid wrong choice: the working exercise, still selected, nothing saved.
  await input.fill('行って');
  await input.press('Enter');
  await expect(select).toHaveValue('sentence-choice');
  await expect(preview.locator('.answer-card')).toHaveCount(2);
  await editor.getByRole('button', { name: 'Edit 行って' }).click();
  await expect.poll(() => highlighted(page)).toEqual(['行って']);
  expect((await readTable<Example>(page, 'examples'))[0]).toEqual(wait);
});

test('§2 on a phone the cue reveals the editor and Preview leads back', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await seed(page);
  const editor = await openWaitSentence(page);
  const toggle = editor.getByRole('button', { name: 'Preview', exact: true });
  await toggle.click();
  await editor.locator('.editor-preview').getByLabel('Exercise').selectOption('sentence-choice');
  await expect(editor.locator('.editor-main')).toBeVisible();
  const add = editor.locator('.add-choices');
  await expect(add).toHaveClass(/cue-pulse/);
  await expect(add).toBeInViewport();
  await both(page, 'choice-cue-390');
  await add.click();
  await addChip(editor, 'wrong choice', '行って');
  await expect(toggle).toHaveClass(/cue-pulse/);
  await toggle.click();
  await expect(editor.locator('.editor-preview').getByLabel('Exercise')).toHaveValue(
    'sentence-choice',
  );
  await expect(editor.locator('.answer-card')).toHaveCount(2);
});

test('§3 After answering shows a live feedback preview and restores the previous preview', async ({
  page,
}) => {
  await page.setViewportSize(desktop);
  await seed(page);
  const before = await learningRecords(page);
  const editor = await openWaitSentence(page);
  // Ordinary preview closed; After answering shows its own.
  await editor.getByRole('button', { name: /^After answering/ }).click();
  await expect(page.getByRole('dialog', { name: 'After answering' })).toBeVisible();
  const feedback = editor.locator('.feedback-preview');
  await expect(feedback).toBeVisible();
  await expect(editor.locator('.editor-preview')).toHaveCount(1);
  const panel = feedback.locator('.preview-panel');
  await expect(panel.locator('.learning-meaning')).toHaveText('to wait');
  await expect(panel.locator('.learning-reading')).toContainText('待つ · まつ');
  expect(await plain(panel.locator('.learning-sentence .sentence-text'))).toBe(SENTENCE);
  await expect(panel.locator('.sentence-translation')).toHaveText('Wait here for a while.');
  // Beside the fields on desktop.
  const fields = (await editor.locator('.editor-main').boundingBox())!;
  expect((await feedback.boundingBox())!.x).toBeGreaterThan(fields.x + fields.width);
  // The note and the meaning shown after answering update and highlight live.
  const note = editor.getByLabel('Note (optional)');
  await note.fill('A casual request.');
  await expect(panel.locator('.learning-note')).toHaveText('A casual request.');
  await expect.poll(() => highlighted(page)).toEqual(['A casual request.']);
  await editor.getByLabel('Linked meaning').focus();
  await expect.poll(() => highlighted(page)).toEqual(['to wait']);
  await editor.getByRole('button', { name: 'Add meaning shown', exact: true }).click();
  const shownInput = editor.getByRole('textbox', {
    name: 'Meaning shown after answering',
    exact: true,
  });
  await shownInput.fill('wait');
  await shownInput.press('Enter');
  await expect(chips(editor, 'Meaning shown after answering')).toHaveText(['wait']);
  // The linked meaning with the meaning shown after answering, as practice shows them.
  await expect(panel.locator('.learning-meaning')).toHaveText('to wait / wait');
  await editor.getByRole('button', { name: 'Edit wait', exact: true }).click();
  await expect.poll(() => highlighted(page)).toEqual(['wait']);
  // Each part once: no duplicated text.
  expect((await panel.innerText()).split('Wait here for a while.').length).toBe(2);
  await both(page, 'after-answering-desktop');
  // Done keeps the edits and restores the closed preview.
  await editor.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Edit sentence' })).toBeVisible();
  await expect(editor.locator('.editor-preview')).toHaveCount(0);
  await expect(editor.getByRole('button', { name: /^After answering/ })).toContainText('wait');
  // With the preview open, Cancel returns to it and discards this view's edits.
  await editor.getByRole('button', { name: 'Preview', exact: true }).click();
  await editor.getByRole('button', { name: /^After answering/ }).click();
  await expect(editor.locator('.editor-preview')).toHaveCount(1);
  await note.fill('Changed.');
  await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(editor.locator('.editor-preview:not(.feedback-preview)')).toBeVisible();
  await editor.getByRole('button', { name: /^After answering/ }).click();
  await expect(note).toHaveValue('A casual request.');
  // Phones: the compact feedback preview with the fields usable below it.
  for (const width of [320, 390, 425]) {
    await page.setViewportSize({ width, height: 760 });
    const box = (await feedback.boundingBox())!;
    expect(box.height).toBeLessThan(760 * 0.5);
    await note.scrollIntoViewIfNeeded();
    await expect(note).toBeInViewport();
    await note.focus();
    await expect.poll(() => highlighted(page)).toEqual(['A casual request.']);
    await noTouchingControls(editor);
    await both(page, `after-answering-${width}`);
  }
  expect(await learningRecords(page)).toEqual(before);
});

test('§6 Exclude and Include in practice in the Edit word footer, for one of two packs', async ({
  page,
}) => {
  await page.setViewportSize(desktop);
  await seed(page);
  let editor = await openEditWord(page, '走る');
  const exclude = editor.getByRole('button', { name: 'Exclude from practice', exact: true });
  await expect(exclude).toBeVisible();
  // Far left of the footer, Cancel and Save changes grouped on the right.
  const footer = editor.locator('.editor-actions');
  await expect(footer.locator('.btn').first()).toHaveText('Exclude from practice');
  await expect(exclude).toHaveCSS(
    'color',
    await footer.evaluate(() => {
      const probe = document.createElement('span');
      probe.style.color = 'var(--red)';
      document.body.append(probe);
      const color = getComputedStyle(probe).color;
      probe.remove();
      return color;
    }),
  );
  const box = (await exclude.boundingBox())!;
  const cancel = (await footer.getByRole('button', { name: 'Cancel' }).boundingBox())!;
  const save = (await footer.getByRole('button', { name: 'Save changes' }).boundingBox())!;
  expect(box.x + box.width).toBeLessThan(cancel.x);
  expect(cancel.x + cancel.width).toBeLessThan(save.x);
  // Packs & practice keeps pack membership only.
  await editor.getByRole('button', { name: /^Packs & practice/ }).click();
  await expect(editor.getByRole('checkbox', { name: 'Pack A' })).toBeChecked();
  await expect(editor.getByRole('button', { name: /practice/i })).toHaveCount(0);
  await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
  await both(page, 'footer-exclude-desktop');
  // Unsaved edits: save or cancel first.
  await editor.getByLabel('Reading', { exact: true }).fill('はしる ');
  await expect(exclude).toBeDisabled();
  await expect(editor.getByText('Save or cancel your changes to change practice.')).toBeVisible();
  await editor.getByLabel('Reading', { exact: true }).fill('はしる');
  await expect(exclude).toBeEnabled();
  // Two packs and no context pack: a choice, never a guess.
  await exclude.click();
  const dialog = page.locator('.confirm-dialog');
  await expect(dialog.getByRole('radio', { name: 'Pack A' })).toBeChecked();
  await dialog.getByRole('radio', { name: 'Pack B' }).check();
  await both(page, 'exclude-choice-desktop');
  await confirmDialog(page, 'Exclude');
  await expect(editor).toHaveCount(0);
  const stored = async () =>
    (await readTable<Word>(page, 'words')).find((w) => w.id === hashiru.id)!;
  const exclusions = async () =>
    (await readTable<{ key: string }>(page, 'metadata'))
      .map((row) => row.key)
      .filter((key) => key.startsWith('pack-exclusion:') && key.includes(hashiru.id));
  expect((await stored()).packIds).toEqual([packA]);
  expect(await exclusions()).toHaveLength(1);
  expect((await exclusions())[0]).toContain(packB);
  // Pack A is unaffected; excluding from it too leaves the word in no pack.
  editor = await openEditWord(page, '走る');
  await editor.getByRole('button', { name: 'Exclude from practice', exact: true }).click();
  await expect(page.locator('.confirm-dialog').getByRole('radio')).toHaveCount(0);
  await confirmDialog(page, 'Exclude');
  expect((await stored()).packIds).toEqual([]);
  expect(await exclusions()).toHaveLength(2);
  // Include in practice, green, in the same place; a choice between the two packs.
  await page.getByRole('button', { name: 'Show excluded' }).click();
  editor = await openEditWord(page, '走る');
  const include = editor.getByRole('button', { name: 'Include in practice', exact: true });
  await expect(include).toBeVisible();
  await expect(footer.locator('.btn').first()).toHaveText('Include in practice');
  await both(page, 'footer-include-desktop');
  await include.click();
  await page.locator('.confirm-dialog').getByRole('radio', { name: 'Pack B' }).check();
  await confirmDialog(page, 'Include');
  // The editor stays open with the saved word; Pack A stays excluded.
  await expect(
    editor.getByRole('button', { name: 'Exclude from practice', exact: true }),
  ).toBeVisible();
  expect((await stored()).packIds).toEqual([packB]);
  expect(await exclusions()).toHaveLength(1);
  expect((await exclusions())[0]).toContain(packA);
  // Narrow phones: reachable without clipping or overlap.
  for (const width of [320, 390, 425]) {
    await page.setViewportSize({ width, height: 760 });
    const action = editor.getByRole('button', { name: 'Exclude from practice', exact: true });
    await expect(action).toBeInViewport({ ratio: 1 });
    await noTouchingControls(editor);
    await both(page, `footer-${width}`);
  }
  // Not on a new, unsaved word.
  await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.goto('/vocabulary');
  await page.getByRole('button', { name: 'Add word', exact: true }).first().click();
  await expect(page.getByRole('dialog', { name: 'Add word' })).toBeVisible();
  await expect(page.getByRole('button', { name: /in practice$/ })).toHaveCount(0);
});

test('§5 reduced motion: equivalent static cues', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize(desktop);
  await seed(page);
  const editor = await openWaitSentence(page);
  await editor.getByRole('button', { name: 'Change blank', exact: true }).click();
  const cue = editor.locator('.edit-cue');
  await expect(cue).toBeVisible();
  await expect(cue).toHaveCSS('animation-name', 'none');
  await editor.getByRole('button', { name: 'Cancel', exact: true }).first().click();
  await editor.getByRole('button', { name: 'Preview', exact: true }).click();
  await editor.locator('.editor-preview').getByLabel('Exercise').selectOption('sentence-choice');
  const add = editor.locator('.add-choices');
  await expect(add).toHaveClass(/cue-pulse/);
  await expect(add).toHaveCSS('outline-style', 'solid');
  await expect(add).toHaveCSS('animation-name', 'none');
});
