import { expect, readTable, test, type Page } from './fixtures';
import { seed } from './exercise-fixture';
import { examReadyFixture, openExamQuestion, seedPack } from './exam-fixture';
import type { ExerciseId, Session } from '../src/domain/models';

// v0.18.0 (owner issue #26): one place for every exercise, one position for the counter and the
// bar, the accepted language beside the field, and prompt hints. Synthetic data only.
const kinds: ExerciseId[] = [
  'ja-en-type',
  'reading',
  'sentence-completion',
  'ja-en-choice',
  'en-ja-choice',
  'sentence-choice',
  'word-building',
  'mental',
];
const boxes = (page: Page) =>
  page.evaluate(() => {
    const rect = (selector: string) => {
      const box = document.querySelector(selector)?.getBoundingClientRect();
      return box && { top: box.top + scrollY, bottom: box.bottom + scrollY };
    };
    return {
      prompt: rect('.question-prompt')!,
      answer: rect('.answer-form, .answer-options, .word-building, .recall-answer')!,
      feedback: rect('.feedback'),
      footer: rect('.exercise-footer')!,
    };
  });
async function answerWrong(page: Page, kind: ExerciseId) {
  if (['ja-en-type', 'reading', 'sentence-completion'].includes(kind)) {
    await page.getByLabel('Your answer').fill('zzz');
    await page.getByRole('button', { name: /^Check answer/ }).click();
  } else if (kind === 'word-building') {
    await page.locator('.word-building-tiles button').first().click();
    await page.getByRole('button', { name: /^Check answer/ }).click();
  } else await page.locator('.answer-card').first().click();
  await expect(page.locator('.feedback')).toBeVisible();
}

for (const [width, height] of [
  [360, 640],
  [390, 844],
  [1280, 800],
  [1440, 1000],
] as const)
  test(`${width}×${height}: every exercise starts and is answered at the same height`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    const starts: Record<string, Awaited<ReturnType<typeof boxes>>> = {};
    for (const kind of kinds) {
      await seed(page, kind);
      await expect(page.locator('.question-prompt')).toBeVisible();
      starts[kind] = await boxes(page);
      if (kind === 'mental') continue;
      await answerWrong(page, kind);
      const after = await boxes(page);
      // Feedback may lift the question for room, never push it down.
      expect(after.prompt.top, kind).toBeLessThanOrEqual(starts[kind].prompt.top + 1);
      if (height >= 844 && width < 600 && kind !== 'sentence-completion')
        expect(Math.abs(after.answer.top - starts[kind].answer.top), kind).toBeLessThanOrEqual(1);
    }
    const tops = Object.values(starts).map((box) => box.prompt.top);
    expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(1);
    const answers = Object.values(starts).map((box) => box.answer.top);
    // A sentence shows its translation and instruction between the two.
    expect(Math.max(...answers) - Math.min(...answers)).toBeLessThanOrEqual(24);
  });

test('the bar and the counter show the same question in every painted frame', async ({ page }) => {
  await seed(page, 'ja-en-type');
  const bar = page.getByRole('progressbar', { name: 'Type the meaning progress' });
  await expect(page.locator('.exercise-count')).toHaveText('1 / 2');
  await expect(bar).toHaveAttribute('value', '1');
  await expect(bar).toHaveAttribute('aria-valuetext', 'Question 1 of 2');
  await page.evaluate(() => {
    const seen: string[] = [];
    Object.assign(window, { seen });
    const watch = () => {
      const count = document.querySelector('.exercise-count')?.textContent;
      const value = document.querySelector('.exercise-progress progress')?.getAttribute('value');
      if (count) seen.push(`${count.split(' ')[0]}=${value}`);
      requestAnimationFrame(watch);
    };
    watch();
  });
  await answerWrong(page, 'ja-en-type');
  await expect(page.locator('.exercise-count')).toHaveText('1 / 2');
  await page.getByRole('button', { name: /^Continue/ }).click();
  await expect(page.locator('.exercise-count')).toHaveText('2 / 2');
  await expect(bar).toHaveAttribute('value', '2');
  const seen = await page.evaluate(() => (window as unknown as { seen: string[] }).seen);
  expect([...new Set(seen)]).toEqual(['1=1', '2=2']);
});

for (const [kind, language] of [
  ['ja-en-type', 'Answer in English'],
  ['reading', 'Answer in kana'],
  ['sentence-completion', 'Answer in Japanese'],
] as const)
  test(`${kind} says “${language}” before and while typing`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await seed(page, kind);
    const cue = page.getByText(language, { exact: true });
    const field = page.getByLabel('Your answer');
    await expect(cue).toBeVisible();
    await expect(field).toHaveAccessibleDescription(new RegExp(language));
    await field.pressSequentially('a');
    await expect(cue).toBeInViewport();
    await expect(field).toHaveValue(kind === 'ja-en-type' ? 'a' : 'あ');
    const [text, input] = [(await cue.boundingBox())!, (await field.boundingBox())!];
    expect(text.y + text.height).toBeLessThanOrEqual(input.y);
  });

test('a prompt hint is written on one meaning, previewed and kept', async ({ page }) => {
  await seed(page, 'word-building');
  await page.goto('/vocabulary');
  await page
    .getByRole('button', { name: /Edit 水/ })
    .first()
    .click();
  const editor = page.getByRole('dialog', { name: 'Edit word' });
  await editor.getByRole('button', { name: 'Preview', exact: true }).click();
  await editor.getByRole('button', { name: 'Edit water', exact: true }).click();
  const hint = editor.getByLabel('Prompt hint');
  await hint.fill('水');
  await expect(editor.getByText('This hint contains the answer.')).toBeVisible();
  await hint.fill('The cold drink, not hot water');
  await expect(editor.locator('.preview-panel .prompt-hint')).toHaveText(
    'The cold drink, not hot water',
  );
  if (process.env.KOTOBA_SHOTS)
    await page.screenshot({ path: `${process.env.KOTOBA_SHOTS}/hint-editor.png` });
  await hint.press('Enter');
  await expect(editor.locator('.chip-note')).toHaveText('hint');
  await editor.getByRole('button', { name: 'Save changes' }).click();
  await expect(editor).toBeHidden();
  await page.goto('/practice?session=keyboard');
  await expect(page.locator('.prompt-hint')).toHaveText('The cold drink, not hot water');
  if (process.env.KOTOBA_SHOTS)
    await page.screenshot({ path: `${process.env.KOTOBA_SHOTS}/hint-practice.png` });
  const session = (await readTable<{ id: string; planned: number }>(page, 'sessions'))[0];
  expect(session.planned).toBe(2);
});

const progress = async (page: Page) => {
  const count = await page.locator('.exercise-count').innerText();
  const value = await page.locator('.exercise-progress progress').getAttribute('value');
  expect(count.split(' / ')[0]).toBe(value);
  return count;
};
test('the counter and the bar agree through pairs, Undo and resuming', async ({ page }) => {
  await seed(page, 'matching');
  const first = await progress(page);
  const total = Number(first.split(' / ')[1]);
  expect(first).toBe(`1 / ${total}`);
  await page.locator('.match-card').first().click();
  await page.reload();
  await expect(page.locator('.match-card').first()).toBeVisible();
  expect(await progress(page)).toBe(first);

  await seed(page, 'ja-en-type');
  await answerWrong(page, 'ja-en-type');
  await page.getByRole('button', { name: /^Continue/ }).click();
  await expect(page.locator('.exercise-count')).toHaveText('2 / 2');
  await page.reload();
  await expect(page.locator('.exercise-count')).toHaveText('2 / 2');
  await progress(page);
  await page.getByRole('button', { name: /^Undo/ }).click();
  await expect(page.locator('.exercise-count')).toHaveText('1 / 2');
  await progress(page);
});

test('an exam shows the hint of the meaning it asks for (issue #27)', async ({ page }) => {
  const fixture = examReadyFixture(12);
  const hint = 'In the sense of being effective';
  for (const word of fixture.words)
    word.meaningDetails = [
      { id: 'sense', meaning: word.meanings[0], acceptedAnswers: [], promptHint: hint },
    ];
  await seedPack(page, fixture);
  await page.goto('/packs/synthetic-pack/exam');
  await page.getByRole('button', { name: 'Begin exam' }).click();
  await expect(page.locator('.question-area[data-exercise]')).toBeVisible();
  const session = (await readTable<Session>(page, 'sessions')).find(
    (s) => s.exam && s.status === 'active',
  )!;
  const at = (exercise: string) => session.questions.findIndex((q) => q.exercise === exercise);
  await openExamQuestion(page, at('word-building'));
  await expect(page.locator('.prompt-hint')).toHaveText(hint);
  await openExamQuestion(page, at('reading'));
  await expect(page.locator('.prompt-hint')).toHaveCount(0);
});
