import { mkdirSync } from 'node:fs';
import { expect, readTable, test, type Locator, type Page } from './fixtures';
import { seed as seedExercise } from './exercise-fixture';
import { decodePng } from './png';
import {
  defaultConfig,
  type Attempt,
  type Config,
  type Example,
  type ExerciseId,
  type Session,
  type Settings,
  type Word,
} from '../src/domain/models';

// v0.17.1 (owner issue #23). Synthetic data only; keyboards are simulated events.
const shots = process.env.KOTOBA_SHOTS ?? 'artifacts/v0171';
mkdirSync(shots, { recursive: true });
const t = '2026-01-01T00:00:00.000Z';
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
    packIds: ['zelda'],
    createdAt: t,
    updatedAt: t,
    archived: false,
    ...extra,
  }) as Word;
const words = [
  word('wait', '暫く', 'しばらく', ['for a while'], { acceptedJapanese: ['しばらく'] }),
  word('save', '救う', 'すくう', ['to save'], { notes: 'A private tip.', notesHidden: true }),
  word('book', '本', 'ほん', ['book']),
  word('water', '水', 'みず', ['water']),
  word('buy', '買う', 'かう', ['to buy']),
  word('dog', '犬', 'いぬ', ['dog']),
  word('sky', '空', 'そら', ['sky']),
];
const blank = (
  id: string,
  target: string,
  before: string,
  text: string,
  after: string,
  en: string,
) =>
  ({
    id,
    japanese: before + text + after,
    translation: en,
    vocabularyIds: [target],
    targetVocabularyId: target,
    targetSurface: text,
    segments: [
      { text: before, blank: false, acceptedAnswers: [] },
      { text, blank: true, acceptedAnswers: [text] },
      { text: after, blank: false, acceptedAnswers: [] },
    ],
  }) as Example;
const wait = blank(
  'ex-wait',
  'wait',
  'ここで',
  'しばらく',
  '待っていてくれ。',
  'Wait here for a while.',
);
const plain = {
  id: 'ex-plain',
  japanese: '本を読む。',
  translation: 'I read a book.',
  vocabularyIds: ['book'],
  segments: [],
} as unknown as Example;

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
async function library(page: Page, rows: Record<string, unknown[]> = {}) {
  await page.goto('/');
  await page.getByRole('heading', { name: 'Home', exact: true }).waitFor();
  await put(page, {
    packs: [{ id: 'zelda', name: 'Zelda', description: '', starter: false }],
    words,
    examples: [wait, plain],
    ...rows,
  });
}
const settings = async (page: Page) => (await readTable<Settings>(page, 'settings'))[0];
const both = async (page: Page, name: string) => {
  for (const value of ['dark', 'light'] as const) {
    await page.evaluate((v) => (document.documentElement.dataset.theme = v), value);
    await page.waitForTimeout(250);
    await page.screenshot({ path: `${shots}/${name}-${value}.png` });
  }
};
const box = async (locator: Locator) => (await locator.boundingBox())!;
const fits = async (page: Page) =>
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
  ).toBeLessThanOrEqual(0);

// —— 1. Home ——
const session = (id: string, config: Partial<Config>, extra: Partial<Session> = {}): Session => ({
  id,
  config: { ...defaultConfig, ...config },
  seed: 1,
  questions: [],
  index: 0,
  resolved: [],
  hintedQuestionIds: [],
  planned: 12,
  status: 'completed',
  startedAt: '2026-12-20T10:00:00.000Z',
  endedAt: '2026-12-20T10:10:00.000Z',
  ...extra,
});
const attempts = (sessionId: string, count: number) =>
  words.slice(0, count).map(
    (w, i) =>
      ({
        id: `${sessionId}-${i}`,
        sessionId,
        vocabularyId: w.id,
        questionId: `${sessionId}-q${i}`,
        exercise: 'ja-en-type',
        variant: 'ja-en-type',
        skill: 'meaning',
        prompt: w.japanese,
        expected: w.meanings,
        answer: w.meanings[0],
        result: 'correct',
        automaticResult: 'correct',
        hint: false,
        reveal: false,
        phase: 'initial',
        durationMs: 1000,
        timestamp: '2026-12-20T10:05:00.000Z',
        progressionPolicy: 'skills-v1',
      }) as Attempt,
  );
for (const [name, viewport] of [
  ['desktop', { width: 1440, height: 900 }],
  ['phone', { width: 390, height: 844 }],
] as const)
  test(`§1 Home leads with the activity on ${name}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const difficult = { selection: 'weak' as const, isolated: true as const };
    const cases = [
      {
        id: 'isolated-all',
        row: session('isolated-all', difficult, { status: 'active', endedAt: undefined }),
        answers: 5,
        title: 'Difficult words',
        second: 'All vocabulary',
        text: ['5 of 12 questions'],
        action: 'Resume practice',
      },
      {
        id: 'isolated-pack',
        row: session('isolated-pack', {
          ...difficult,
          packIds: ['zelda'],
          packActivity: 'difficult',
          introducedOnly: true,
        }),
        answers: 7,
        title: 'Difficult words',
        second: 'Zelda',
        text: ['7 words', 'Accuracy 100%'],
      },
      {
        id: 'quick',
        row: session('quick', {}, { activity: 'quick' }),
        answers: 3,
        title: 'Quick practice',
        second: 'All vocabulary',
        text: ['3 words'],
        action: 'Practice again',
      },
      {
        id: 'custom',
        row: session('custom', { packIds: ['zelda'] }, { activity: 'custom' }),
        answers: 3,
        title: 'Custom practice',
        second: 'Zelda',
        text: ['3 words'],
        action: 'Practice again',
      },
      {
        id: 'pack',
        row: session('pack', { packIds: ['zelda'], packActivity: 'practice' }),
        answers: 3,
        title: 'Zelda',
        second: '7 words',
        text: ['Pack practice'],
      },
    ];
    for (const item of cases) {
      await library(page);
      await put(page, { sessions: [item.row], attempts: attempts(item.id, item.answers) });
      await page.reload();
      const hero = page.locator('.learning-hero');
      await expect(hero.getByRole('heading', { level: 3 })).toHaveText(item.title);
      await expect(hero.locator('.hero-identity p')).toHaveText(item.second);
      for (const text of item.text) await expect(hero).toContainText(text);
      if (item.action)
        await expect(
          hero.getByRole(item.action.startsWith('Resume') ? 'link' : 'button', {
            name: item.action,
          }),
        ).toBeEnabled();
      await fits(page);
      await both(page, `home-${item.id}-${name}`);
      await page.evaluate(
        () =>
          new Promise<void>((resolve) => {
            const open = indexedDB.open('kotoba');
            open.onsuccess = () => {
              const tx = open.result.transaction(['sessions', 'attempts'], 'readwrite');
              tx.objectStore('sessions').clear();
              tx.objectStore('attempts').clear();
              tx.oncomplete = () => {
                open.result.close();
                resolve();
              };
            };
          }),
      );
    }
  });

// —— 2. Quick practice ——
test('§2 Quick practice plans ten questions, repairs only the installed default and keeps a chosen 12', async ({
  page,
}) => {
  await library(page);
  const summary = page.locator('.learning-hero > p').first();
  await page.goto('/practice');
  await expect(summary).toHaveText('Mixed exercises · All vocabulary · 10 questions');
  await put(page, {
    settings: [{ ...(await settings(page)), config: { ...defaultConfig, count: 12 } }],
  });
  await page.reload();
  await expect(summary).toContainText('10 questions');
  expect((await settings(page)).config.count).toBe(12);
  await put(page, {
    settings: [
      {
        ...(await settings(page)),
        theme: 'light',
        config: { ...defaultConfig, count: 12, exercises: ['matching'] },
      },
    ],
  });
  await page.reload();
  await expect(summary).toHaveText('Matching pairs · All vocabulary · 12 questions');
  for (let n = 0; n < 2; n++) {
    await page.getByRole('button', { name: 'Custom practice', exact: true }).click();
    await expect(page.getByLabel('Question count')).toHaveValue('10');
    await page.getByLabel('Question count').fill('23');
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    expect((await settings(page)).config.count).toBe(12);
  }
  // The one place that changes it, without touching anything else.
  await page.getByRole('button', { name: 'Preferences' }).click();
  const setup = page.getByRole('dialog');
  await expect(setup.getByLabel('Question count')).toHaveValue('12');
  await setup.getByRole('button', { name: '10', exact: true }).click();
  await setup.getByRole('button', { name: 'Save as Quick default' }).click();
  await expect(summary).toHaveText('Matching pairs · All vocabulary · 10 questions');
  const saved = await settings(page);
  expect([saved.config.count, saved.config.exercises, saved.theme]).toEqual([
    10,
    ['matching'],
    'light',
  ]);
  await page.getByRole('button', { name: 'Start practice' }).click();
  await expect(page.locator('.exercise-count')).toHaveText('1 / 10');
  const [started] = await readTable<Session>(page, 'sessions');
  expect([started.planned, started.activity]).toEqual([10, 'quick']);
});

// —— 3. Voice volume ——
test('§3 Voice volume sits at the top right, stable and clear of everything, only in exercises', async ({
  page,
}) => {
  await seedExercise(page, 'ja-en-type');
  const volume = page.locator('.voice-volume');
  const slider = page.getByRole('slider', { name: 'Voice volume' });
  for (const [width, height] of [
    [1920, 1080],
    [1440, 900],
    [1280, 720],
    [1280, 560],
    // 1440 × 900 at 150% zoom, and a tablet.
    [960, 600],
    [820, 1180],
    [640, 900],
  ]) {
    await page.setViewportSize({ width, height });
    await expect(slider).toBeVisible();
    const own = await box(volume);
    expect((await box(slider)).width).toBeGreaterThanOrEqual(112);
    expect(own.x + own.width).toBeLessThan(width - 12);
    expect(own.x).toBeGreaterThan(width / 2 - 260);
    for (const other of [
      page.getByRole('button', { name: 'Save & exit' }),
      page.locator('.exercise-header-title'),
      ...(width > 700 ? [page.getByRole('button', { name: 'Finish session' })] : []),
      page.locator('.exercise-progress'),
      page.locator('.study-indicator'),
      page.locator('.question-prompt'),
    ]) {
      const rect = await box(other);
      const apart =
        rect.x >= own.x + own.width ||
        rect.x + rect.width <= own.x ||
        rect.y >= own.y + own.height ||
        rect.y + rect.height <= own.y;
      expect([width, height, apart]).toEqual([width, height, true]);
    }
    await fits(page);
    await both(page, `volume-${width}x${height}`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  const before = await box(volume);
  await slider.focus();
  await page.keyboard.press('Home');
  await expect(volume).toContainText('0%');
  expect(await box(volume)).toEqual(before);
  await page.keyboard.press('ArrowRight');
  await expect(volume).toContainText('5%');
  await page.locator('[data-practice-answer]').fill('nothing');
  await page.keyboard.press('Enter');
  await expect(page.locator('.feedback')).toBeVisible();
  expect(await box(volume)).toEqual(before);
  await page.reload();
  await expect(volume).toContainText('5%');
  await page.goto('/settings?section=audio');
  await expect(page.getByLabel('Voice audio volume · 5%')).toBeVisible();
  for (const route of ['/', '/practice', '/vocabulary', '/packs', '/statistics', '/settings']) {
    await page.goto(route);
    await expect(page.locator('.study-indicator')).toBeVisible();
    await expect(volume).toHaveCount(0);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/practice?session=keyboard');
  await expect(page.locator('.feedback')).toBeVisible();
  await expect(volume).toBeHidden();
});

// —— 4 and 5. Editors ——
async function editWord(page: Page, japanese: string) {
  await page.goto('/vocabulary');
  await page.getByLabel('Search vocabulary').fill(japanese);
  await page
    .getByRole('button', { name: `Edit ${japanese}`, exact: true })
    .first()
    .click();
  const editor = page.locator('.editor-dialog');
  await expect(editor).toBeVisible();
  return editor;
}
const stored = async (page: Page, id: string) =>
  (await readTable<Example>(page, 'examples')).find((e) => e.id === id)!;
const choices = (editor: Locator) =>
  editor.locator('.editor-preview .answer-card').allTextContents();

for (const [name, viewport] of [
  ['desktop', { width: 1440, height: 900 }],
  ['phone', { width: 390, height: 844 }],
] as const)
  test(`§4 §5 automatic choices, Customize choices and Restart preview on ${name}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await library(page);
    const phone = name === 'phone';
    let editor = await editWord(page, '暫く');
    await editor.getByRole('button', { name: 'Preview', exact: true }).click();
    const preview = editor.locator('.editor-preview');
    await preview.getByLabel('Exercise').selectOption('sentence-choice');
    // Nothing to author: the word preview already asks with four options.
    await expect(preview.locator('.answer-card')).toHaveCount(4);
    const first = await choices(editor);
    const restart = preview.getByRole('button', { name: 'Restart preview' });
    await expect(restart).toHaveText('Restart preview');
    const size = await box(restart);
    expect(size.height).toBeGreaterThanOrEqual(phone ? 44 : 36);
    const heading = await box(preview.getByRole('heading', { name: 'Preview', exact: true }));
    expect(size.x).toBeGreaterThan(heading.x + heading.width);
    await both(page, `preview-choice-${name}`);
    await preview.locator('.answer-card').filter({ hasNotText: 'しばらく' }).first().click();
    await expect(preview.locator('.feedback-incorrect')).toBeVisible();
    await restart.focus();
    await page.keyboard.press('Enter');
    await expect(preview.locator('.feedback')).toHaveCount(0);
    await expect(preview.getByLabel('Exercise')).toHaveValue('sentence-choice');
    expect(await choices(editor)).toEqual(first);
    expect(await readTable(page, 'attempts')).toEqual([]);
    if (phone) await preview.getByRole('button', { name: 'Back to editing' }).click();

    // The sentence shows its source; editing another field never reshuffles the choices.
    await editor.locator('.sentence-row-main').first().click();
    await expect(editor.getByRole('heading', { name: 'Edit sentence' })).toBeVisible();
    await expect(editor.locator('.choice-source')).toContainText(
      'Automatic · from your vocabulary',
    );
    await editor.locator('.choice-source').scrollIntoViewIfNeeded();
    await both(page, `choices-automatic-${name}`);
    const show = async () => {
      if (!(await preview.isVisible()))
        await editor.getByRole('button', { name: 'Preview', exact: true }).click();
      await preview.getByLabel('Exercise').selectOption('sentence-choice');
    };
    const hide = async () => {
      if (phone && (await preview.isVisible()))
        await preview.getByRole('button', { name: 'Back to editing' }).click();
    };
    await show();
    const automatic = await choices(editor);
    await hide();
    await editor.getByLabel('English translation').fill('Wait here for a while, please.');
    await show();
    expect(await choices(editor)).toEqual(automatic);
    await hide();

    await editor.getByRole('button', { name: 'Customize choices' }).click();
    const field = editor.getByRole('textbox', { name: 'Wrong choice' });
    await expect(editor.locator('.choice-source')).toContainText(
      'Choices stay automatic until you add one.',
    );
    // An answer in another spelling is refused, a pending choice shows at once.
    await field.fill('シバラク');
    await field.press('Enter');
    await expect(editor).toContainText('A wrong choice must differ from the accepted answers.');
    await field.fill('すぐ');
    await show();
    expect((await choices(editor)).sort()).toEqual(['しばらく', 'すぐ'].sort());
    await hide();
    // On phones opening the preview has already added it.
    if (!phone) await field.press('Enter');
    await expect(editor.locator('.choice-source')).toContainText(
      'Your choices replace the automatic ones.',
    );
    await editor.locator('.choice-source').scrollIntoViewIfNeeded();
    await both(page, `choices-custom-${name}`);
    await editor.getByRole('button', { name: 'Done', exact: true }).click();
    await editor.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(editor).toHaveCount(0);
    expect((await stored(page, 'ex-wait')).distractors).toEqual(['すぐ']);

    editor = await editWord(page, '暫く');
    await editor.locator('.sentence-row-main').first().click();
    await expect(editor.locator('.choice-source')).toContainText('Your choices');
    await editor.getByRole('button', { name: 'Use automatic choices' }).click();
    await expect(editor.getByRole('button', { name: 'Customize choices' })).toBeVisible();
    await editor.getByRole('button', { name: 'Done', exact: true }).click();
    await editor.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(editor).toHaveCount(0);
    expect((await stored(page, 'ex-wait')).distractors ?? []).toEqual([]);
  });

// —— 6. Cues ——
/**
 * The ring as painted: the animation held at its peak, all four sides sampled in a screenshot
 * against the accent, just inside the control's edges (corners left out).
 */
async function expectWholeRing(page: Page, target: Locator, name: string, motion = true) {
  await expect(target).toHaveClass(/cue-pulse/);
  await page.waitForTimeout(motion ? 300 : 50);
  if (motion)
    await target.evaluate((node) => {
      const ring = node
        .getAnimations()
        .find((a) => (a as CSSAnimation).animationName === 'cue-pulse')!;
      ring.pause();
      ring.currentTime = 350;
    });
  // The editor scrolls the field into view; on a busy machine that outlasts the wait above.
  let last = '';
  await expect
    .poll(async () => {
      const before = last;
      last = JSON.stringify(await box(target));
      return last === before;
    })
    .toBe(true);
  const image = decodePng(await page.screenshot({ path: `${shots}/${name}.png`, scale: 'css' }));
  const rect = await box(target);
  const accent = await target.evaluate((node) => {
    const probe = document.createElement('i');
    probe.style.color = 'var(--accent)';
    node.append(probe);
    const value = getComputedStyle(probe).color.match(/\d+/g)!.slice(0, 3).map(Number);
    probe.remove();
    return value;
  });
  const near = (x: number, y: number) =>
    image.pixel(x, y).every((value, i) => Math.abs(value - accent[i]) <= 40);
  const [x0, y0] = [Math.ceil(rect.x), Math.ceil(rect.y)];
  const [x1, y1] = [Math.floor(rect.x + rect.width) - 1, Math.floor(rect.y + rect.height) - 1];
  expect([x0 >= 0, y0 >= 0, x1 < image.width, y1 < image.height]).toEqual([true, true, true, true]);
  // A border can lie outside the ring, so each side is searched over its first pixels.
  const sides = {
    top: (at: number, d: number) => [x0 + at * (x1 - x0), y0 + d],
    bottom: (at: number, d: number) => [x0 + at * (x1 - x0), y1 - d],
    left: (at: number, d: number) => [x0 + d, y0 + at * (y1 - y0)],
    right: (at: number, d: number) => [x1 - d, y0 + at * (y1 - y0)],
  };
  const painted = Object.fromEntries(
    Object.entries(sides).map(([side, point]) => [
      side,
      [0.4, 0.5, 0.6].every((at) =>
        [0, 1, 2, 3].some((d) => {
          const [x, y] = point(at, d).map(Math.round);
          return near(x, y);
        }),
      ),
    ]),
  );
  expect([name, painted]).toEqual([name, { top: true, bottom: true, left: true, right: true }]);
  if (motion)
    await target.evaluate((node) =>
      node.getAnimations().forEach((animation) => animation.finish()),
    );
}
const sizes = [
  [1440, 900],
  [1280, 560],
  [390, 844],
  [320, 568],
  [390, 480],
  [844, 390],
] as const;
test('§6 the reported path: Hide note from practice feedback shows its whole ring', async ({
  page,
}) => {
  for (const [width, height] of sizes.slice(0, 4)) {
    await page.setViewportSize({ width, height });
    await seedExercise(page, 'ja-en-type');
    const target = (await readTable<Session>(page, 'sessions')).find((s) => s.id === 'keyboard')!
      .questions[0].targets[0];
    await put(page, { words: [{ ...target, notes: 'A private tip.', notesHidden: true }] });
    await page.reload();
    await page.locator('[data-practice-answer]').fill('nothing');
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: 'Edit word' }).click();
    const editor = page.locator('.editor-dialog');
    await editor.getByRole('button', { name: /^Notes, tags & source/ }).click();
    await editor.getByLabel('Notes', { exact: true }).click();
    await editor.locator('.note-hidden-cue').click();
    await expectWholeRing(
      page,
      editor.locator('.hide-note'),
      `cue-feedback-note-${width}x${height}`,
    );
  }
});
test('§6 every editor cue shows its whole ring at its peak, at every size', async ({ page }) => {
  test.setTimeout(180_000);
  await library(page);
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    const at = `${width}x${height}`;
    const choose = async (editor: Locator, exercise: string) => {
      await editor.getByRole('button', { name: 'Preview', exact: true }).click();
      await editor.locator('.editor-preview').getByLabel('Exercise').selectOption(exercise);
    };
    // Hide note from Vocabulary.
    let editor = await editWord(page, '救う');
    await editor.getByRole('button', { name: /^Notes, tags & source/ }).click();
    await editor.getByLabel('Notes', { exact: true }).click();
    await editor.locator('.note-hidden-cue').click();
    await expectWholeRing(page, editor.locator('.hide-note'), `cue-word-note-${at}`);
    // No sentence: Add sentence.
    editor = await editWord(page, '犬');
    await choose(editor, 'sentence-completion');
    await expectWholeRing(page, editor.locator('.add-sentence'), `cue-add-sentence-${at}`);
    // An example only: Fill in the blank, then the sentence's own Hide note.
    editor = await editWord(page, '本');
    await choose(editor, 'sentence-completion');
    await expectWholeRing(
      page,
      editor.getByRole('switch', { name: 'Fill in the blank' }),
      `cue-blank-${at}`,
    );
    await editor.getByLabel('Note (optional)').fill('A tip');
    await editor.locator('.note-hidden-cue').click();
    await expectWholeRing(page, editor.locator('.hide-note'), `cue-sentence-note-${at}`);
    await page.evaluate(() => sessionStorage.clear());
  }
  // A library without another word: the wrong-choice field.
  for (const w of words.slice(1)) await put(page, { words: [{ ...w, archived: true }] });
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    const editor = await editWord(page, '暫く');
    await editor.getByRole('button', { name: 'Preview', exact: true }).click();
    await editor.locator('.editor-preview').getByLabel('Exercise').selectOption('sentence-choice');
    await expectWholeRing(
      page,
      editor.locator('[data-edit="choice"] .chip-input'),
      `cue-choice-${width}x${height}`,
    );
    await page.evaluate(() => sessionStorage.clear());
  }
});
test('§6 reduced motion and motion off show the same place with a static ring', async ({
  page,
}) => {
  await library(page);
  for (const mode of ['reduced', 'off'] as const) {
    await page.emulateMedia({ reducedMotion: mode === 'reduced' ? 'reduce' : 'no-preference' });
    await put(page, { settings: [{ ...(await settings(page)), animations: mode !== 'off' }] });
    for (const [width, height] of [sizes[0], sizes[3]]) {
      await page.setViewportSize({ width, height });
      const editor = await editWord(page, '救う');
      await editor.getByRole('button', { name: /^Notes, tags & source/ }).click();
      await editor.getByLabel('Notes', { exact: true }).click();
      await editor.locator('.note-hidden-cue').click();
      const hide = editor.locator('.hide-note');
      await expect(hide).toHaveCSS('outline-style', 'solid');
      await expectWholeRing(page, hide, `cue-static-${mode}-${width}x${height}`, false);
      await page.evaluate(() => sessionStorage.clear());
    }
  }
});

// —— 7. Action columns ——
const kinds: ExerciseId[] = [
  'ja-en-type',
  'ja-en-choice',
  'word-building',
  'mental',
  'sentence-completion',
  'sentence-choice',
  'matching',
];
for (const exercise of kinds)
  test(`§7 Undo, Edit word and Edit sentence keep their columns: ${exercise}`, async ({ page }) => {
    await seedExercise(page, exercise);
    const area = page.locator('.practice-active');
    const undo = area.getByRole('button', { name: /^Undo/ });
    const word = area.getByRole('button', { name: 'Edit word' });
    const sentence = area.getByRole('button', { name: 'Edit sentence' });
    const middle = async (locator: Locator) => {
      const rect = await box(locator);
      return Math.round(rect.x + rect.width / 2);
    };
    const reveal = async () => {
      if (exercise === 'mental') await area.getByRole('button', { name: /^Check answer/ }).click();
      else await area.getByRole('button', { name: /^Reveal answer/ }).click();
    };
    const go = async () => {
      if (exercise === 'mental') await area.getByRole('button', { name: /^Knew it/ }).click();
      else await area.getByRole('button', { name: /^Continue/ }).click();
    };
    const columns = async () => {
      const center = await middle(page.locator('.exercise-progress'));
      const at = await middle(undo);
      expect(at).toBeLessThan(center - 100);
      expect(Math.abs((await middle(word)) - center)).toBeLessThanOrEqual(1);
      if (await sentence.count()) expect(await middle(sentence)).toBeGreaterThan(center + 100);
      await fits(page);
    };
    await reveal();
    await go();
    // Undo alone, before the answer.
    await expect(undo).toBeEnabled();
    if (exercise !== 'mental') await expect(word).toHaveCount(0);
    const alone = await middle(undo);
    await both(page, `actions-${exercise}-unanswered`);
    await page.setViewportSize({ width: 820, height: 1000 });
    const narrow = await middle(undo);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await reveal();
    await expect(word).toBeVisible();
    await expect(undo).toBeVisible();
    expect(Math.abs((await middle(undo)) - alone)).toBeLessThanOrEqual(1);
    await columns();
    await both(page, `actions-${exercise}-revealed`);
    await page.setViewportSize({ width: 820, height: 1000 });
    expect(Math.abs((await middle(undo)) - narrow)).toBeLessThanOrEqual(1);
    await columns();
  });

// —— 8. Keyboard ——
test('§8 a Hungarian 0 is captured, shown and used as 0; an old position keeps working', async ({
  page,
}) => {
  const press = (target: Locator, key: string, code: string, extra = {}) =>
    target.dispatchEvent('keydown', { key, code, ...extra });
  await library(page);
  await page.goto('/settings?section=keyboard');
  const row = page.locator('.shortcut-row').filter({ hasText: 'Character tile 10' });
  await expect(row.locator('.keycap')).toHaveText(['0']);
  await page.getByRole('button', { name: 'Remove 0 from Character tile 10' }).click();
  await expect(row).toContainText('No key');
  const add = row.getByRole('button', { name: 'Edit Character tile 10' });
  await add.click();
  // A dead key, an input method and AltGr leave the capture open.
  await press(add, 'Dead', 'Quote');
  await press(add, 'Process', 'KeyA', { keyCode: 229 });
  await expect(add).toHaveText('Press keys…');
  await press(add, '0', 'Backquote');
  await expect(row.locator('.keycap')).toHaveText(['0']);
  expect((await settings(page)).shortcuts?.tile10).toEqual(['Digit0']);
  // The numpad types the same digit: a conflict with tile 1, by the same name.
  await add.click();
  await press(add, '1', 'Numpad1');
  await expect(page.getByRole('alert')).toContainText('1 is already assigned to Character tile 1');
  await press(add, 'é', 'Semicolon', { altKey: true });
  await expect(row.locator('.keycap')).toHaveText(['0', 'Alt+É']);
  await page.reload();
  await expect(row.locator('.keycap')).toHaveText(['0', 'Alt+É']);

  await put(page, {
    settings: [{ ...(await settings(page)), shortcuts: { tile10: ['Backquote'] } }],
  });
  await page.reload();
  await expect(row).toContainText('Backquote old position');
  await expect(page.getByRole('note')).toContainText('old position');
  await both(page, 'keyboard-old-position');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/settings');
  await expect(page.getByRole('link', { name: /Keyboard/ })).toHaveCount(0);
});
test('§8 letters, digits and the numpad act by what they type in practice', async ({ page }) => {
  const question = await seedExercise(page, 'word-building');
  const tiles = question.tiles!.length;
  const built = page.locator('.word-building-answer-tiles button');
  await expect(page.locator('.word-building-tiles button').first()).toBeVisible();
  const press = (key: string, code: string, extra = {}) =>
    page.locator('body').dispatchEvent('keydown', { key, code, ...extra });
  // French layout: the digit row types 2 with Shift; the numpad types 1.
  await press('2', 'Digit2', { shiftKey: true });
  await expect(built).toHaveCount(1);
  await press('1', 'Numpad1', {});
  await expect(built).toHaveCount(Math.min(2, tiles));
  // A physical R that types another letter reveals nothing; the letter r does, wherever it is.
  await press('p', 'KeyR');
  await expect(page.locator('.feedback')).toHaveCount(0);
  await press('r', 'KeyO');
  await expect(page.locator('.feedback')).toBeVisible();
});

// —— 9. Difficult words on results ——
for (const [name, viewport] of [
  ['desktop', { width: 1440, height: 900 }],
  ['phone', { width: 360, height: 780 }],
] as const)
  test(`§9 results show the difficult words left without deltas on ${name}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await library(page, { words: words.map((w, i) => ({ ...w, manuallyDifficult: i < 3 })) });
    await page.goto('/practice');
    const start = page.getByRole('button', { name: 'Difficult words (3)' });
    await expect(start.locator('.difficult-count')).toHaveText('3');
    await start.click();
    await page.locator('.practice-active').waitFor();
    const [active] = await readTable<Session>(page, 'sessions');
    expect(active.difficultAtStart).toBe(3);
    // One word loses its mark in Vocabulary while the session is paused.
    await put(page, { words: [{ ...words[0], manuallyDifficult: false }] });
    await put(page, { sessions: [{ ...active, status: 'completed', endedAt: t }] });
    await page.reload();
    const card = page
      .locator('.results-metrics > div')
      .filter({ has: page.getByText('Difficult words remaining', { exact: true }) });
    await expect(card.locator('strong')).toHaveText('2');
    await expect(card.locator('small')).toHaveCount(0);
    const again = page.getByRole('button', { name: /^Practice difficult words again/ });
    await expect(again).not.toContainText('(');
    const heights = await page
      .locator('.results-metrics > div')
      .evaluateAll((nodes) => nodes.map((node) => Math.round(node.getBoundingClientRect().height)));
    if (name === 'desktop') expect(new Set(heights).size).toBe(1);
    await fits(page);
    await both(page, `results-down-${name}`);
    await put(page, { words: words.map((w, i) => ({ ...w, manuallyDifficult: i < 5 })) });
    await page.reload();
    await expect(card.locator('small')).toHaveCount(0);
    await both(page, `results-up-${name}`);
    await put(page, { words: words.map((w) => ({ ...w, manuallyDifficult: false })) });
    await page.reload();
    await expect(card.locator('strong')).toHaveText('0');
    await expect(again).toBeDisabled();
    // A session saved before v0.17.1 claims no change.
    const { difficultAtStart: _, ...earlier } = active;
    await put(page, { sessions: [{ ...earlier, status: 'completed', endedAt: t }] });
    await page.reload();
    await expect(card.locator('strong')).toHaveText('0');
    await expect(card.locator('small')).toHaveCount(0);
  });
