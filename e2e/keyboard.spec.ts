import { test, expect } from './fixtures';
import {
  expectAction,
  expectAnchoredPrompt,
  expectBottomAction,
  navigationInset,
  phoneHeight,
  seed,
  setPhone,
  voiceAudioHeight,
} from './exercise-fixture';

test.use({ hasTouch: true });

const keyboardHeight = 430;

test.describe('desktop answer shortcuts', () => {
  test.use({ hasTouch: false });

  test('AltGr leaves a matching Ctrl+Alt shortcut available for ordinary input', async ({
    page,
  }) => {
    await seed(page, 'ja-en-type', false, undefined, { reveal: ['Ctrl+Alt+KeyR'] });
    const input = page.getByLabel('Your answer');
    await input.dispatchEvent('keydown', {
      key: 'r',
      code: 'KeyR',
      altKey: true,
      ctrlKey: true,
      modifierAltGraph: true,
    });
    await expect(page.locator('.feedback')).toHaveCount(0);
    await input.press('Control+Alt+r');
    await expect(page.locator('.feedback-revealed')).toBeVisible();
  });

  test('custom Undo uses the enabled button and leaves native text undo intact', async ({
    page,
  }) => {
    const q = await seed(page, 'ja-en-type', false, undefined, {
      undo: ['Ctrl+KeyZ', 'Alt+KeyU', 'KeyU'],
    });
    const input = page.getByLabel('Your answer');
    const progress = page.getByRole('progressbar');
    const undo = page.getByRole('button', { name: 'Undo', exact: true });
    async function answerAndContinue() {
      await input.fill(q.expected[0]);
      await input.press('Enter');
      await expect(page.locator('.feedback-correct')).toBeVisible();
      await page.keyboard.press('Enter');
      await expect(input).toBeFocused();
      await expect(progress).toHaveAttribute('aria-valuetext', '1 of 2 completed');
      await expect(undo).toBeEnabled();
      await expect(undo.locator('kbd')).toHaveText('Ctrl+Z / Alt+U / U');
    }
    await answerAndContinue();
    await page.keyboard.press('u');
    await expect(input).toHaveValue('u');
    await page.keyboard.press('Control+z');
    await expect(input).toHaveValue('');
    await page.keyboard.press('Control+z');
    await expect(progress).toHaveAttribute('aria-valuetext', '1 of 2 completed');
    await page.keyboard.press('Alt+u');
    await expect(progress).toHaveAttribute('aria-valuetext', '0 of 2 completed');
    await answerAndContinue();
    await input.dispatchEvent('keydown', { key: 'z', code: 'KeyY', ctrlKey: true });
    await expect(progress).toHaveAttribute('aria-valuetext', '0 of 2 completed');
  });

  test('Continue pressed the moment feedback appears is not lost to the answer field (R15)', async ({
    page,
  }) => {
    const q = await seed(page, 'ja-en-type');
    const input = page.getByLabel('Your answer');
    const progress = page.getByRole('progressbar');
    await expect(input).toBeFocused();
    // Press Enter, as a learner would, on whatever holds focus as soon as the feedback is shown.
    await page.evaluate(() => {
      const record = { refocused: false, target: '' };
      (window as unknown as { r15: typeof record }).r15 = record;
      const answer = document.querySelector('[data-practice-answer]')!;
      answer.addEventListener('blur', () =>
        answer.addEventListener('focus', () => (record.refocused = true), { once: true }),
      );
      const observer = new MutationObserver(() => {
        if (!document.querySelector('.feedback')) return;
        observer.disconnect();
        const focused = document.activeElement ?? document.body;
        record.target = focused.tagName;
        focused.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }),
        );
      });
      observer.observe(document.body, { subtree: true, childList: true });
    });
    await input.fill(q.expected[0]);
    await input.press('Enter');
    await expect(progress).toHaveAttribute('aria-valuetext', '1 of 2 completed');
    await expect(page.locator('.feedback')).toHaveCount(0);
    await expect(input).toBeFocused();
    const record = await page.evaluate(
      () => (window as unknown as { r15: { refocused: boolean; target: string } }).r15,
    );
    // Between the submission and its feedback the answer never regains focus.
    expect(record).toEqual({ refocused: false, target: 'BODY' });
  });

  test('reveal, undo, reading and Enter work from the autofocus field', async ({ page }) => {
    const q = await seed(page, 'ja-en-type');
    const input = page.getByLabel('Your answer');
    const shortcuts = page.locator('.practice-active').locator('kbd, .key-hint, .keyboard-note');
    await expect(input).toBeFocused();
    await expect(input).toHaveValue('');
    await page.keyboard.press('Space');
    await expect(input).toHaveValue(' ');
    await expect(page.locator('.feedback')).toHaveCount(0);
    await input.fill('');
    await expect(shortcuts.first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Check answer' }).locator('kbd')).toHaveText(
      'Enter',
    );
    await expect(page.getByRole('button', { name: 'Reveal answer' }).locator('kbd')).toHaveText(
      'Alt+R',
    );
    await expect(page.getByRole('button', { name: 'Show reading' }).locator('kbd')).toHaveText(
      'Alt+Shift+F',
    );
    await page.keyboard.press('Alt+r');
    await expect(page.locator('.feedback-revealed')).toBeVisible();

    await page.keyboard.down('Enter');
    await expect(input).toBeFocused();
    await page.keyboard.press('r');
    await page.keyboard.down('Enter'); // A held continue key must not submit the next answer.
    await page.keyboard.up('Enter');
    await expect(input).toHaveValue('r');
    await expect(page.locator('.feedback')).toHaveCount(0);
    await expect(page.getByRole('progressbar')).toHaveAttribute(
      'aria-valuetext',
      '1 of 2 completed',
    );

    await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeEnabled();
    await input.dispatchEvent('compositionstart');
    await input.fill('composing');
    await page.keyboard.press('Alt+z');
    await page.keyboard.press('Alt+r');
    await expect(input).toHaveValue('composing');
    await expect(page.getByRole('progressbar')).toHaveAttribute(
      'aria-valuetext',
      '1 of 2 completed',
    );
    await expect(page.locator('.feedback')).toHaveCount(0);
    await input.dispatchEvent('compositionend');
    await page.keyboard.press('Alt+z');
    await expect(page.getByRole('progressbar')).toHaveAttribute(
      'aria-valuetext',
      '0 of 2 completed',
    );
    await expect(input).toBeFocused();
    await expect(input).toHaveValue('');

    await page.keyboard.type('r a');
    await page.keyboard.press('Shift+ArrowLeft');
    await page.keyboard.press('Alt+Shift+f');
    await expect(page.locator('.question-area rt, .question-area .revealed-reading')).toHaveText(
      q.targets[0].reading,
    );
    await expect(input).toBeFocused();
    await expect(input).toHaveValue('r a');
    expect(
      await input.evaluate((element: HTMLInputElement) => [
        element.selectionStart,
        element.selectionEnd,
      ]),
    ).toEqual([2, 3]);
    await page.keyboard.press('Control+z');
    await expect(input).not.toHaveValue('r a');
    await expect(page.locator('.feedback')).toHaveCount(0);
    await input.fill('');
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.evaluate(() => navigator.clipboard.writeText('partial answer'));
    await page.keyboard.press('Control+v');
    await expect(input).toHaveValue('partial answer');

    // An unrelated editor outside a dialog must also keep its own keyboard input.
    await page.evaluate(() => {
      const editor = document.createElement('textarea');
      editor.setAttribute('aria-label', 'Unrelated editor');
      document.body.append(editor);
      editor.focus();
    });
    await page.keyboard.press('Alt+r');
    await expect(page.locator('.feedback')).toHaveCount(0);
    await page
      .getByRole('textbox', { name: 'Unrelated editor' })
      .evaluate((element) => element.remove());
    await input.focus();
    await page.keyboard.press('Alt+r');
    await expect(page.locator('.feedback-revealed')).toBeVisible();
    await page.getByRole('button', { name: 'Edit word', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Alt+z');
    await expect(page.locator('.feedback-revealed')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('[role="dialog"]')).toHaveCount(0);
    // The dialog returns focus to its opener after unmounting; move focus only afterwards.
    await expect(page.getByRole('button', { name: 'Edit word', exact: true })).toBeFocused();

    const next = page.getByRole('button', { name: 'Continue', exact: true });
    await next.focus();
    await expect(next).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(input).toBeFocused();
    await input.fill(q.expected[0]);
    await page.keyboard.press('Enter');
    await expect(page.locator('.feedback-correct')).toBeVisible();
  });
});

for (const width of [360, 412])
  for (const exercise of ['ja-en-type', 'reading', 'sentence-completion'] as const) {
    test(`${width}px ${exercise} keyboard resize, submission, feedback and reveal`, async ({
      page,
    }, info) => {
      await setPhone(page, width);
      const q = await seed(page, exercise);
      const input = page.getByLabel('Your answer');
      const check = page.getByRole('button', { name: 'Check answer', exact: true });
      const reveal = page.getByRole('button', { name: 'Reveal answer', exact: true });
      const finish = page.getByRole('button', { name: 'Finish session', exact: true });
      await expect(input).toBeVisible();
      await expect(input).not.toBeFocused();
      await expectAnchoredPrompt(page);
      const header = page.locator('.exercise-header');
      const headerY = (await header.boundingBox())!.y;
      if (width === 412) await page.screenshot({ path: info.outputPath('question.png') });
      await expectAction(check);
      expect((await check.boundingBox())!.y).toBeGreaterThan(phoneHeight * 0.4);
      // Reveal answer follows Check answer directly; session actions stay at the bottom.
      await expectAction(reveal);
      const checkBox = (await check.boundingBox())!;
      expect((await reveal.boundingBox())!.y - checkBox.y - checkBox.height).toBeLessThan(24);
      await expectBottomAction(finish);
      await input.tap();
      await page.setViewportSize({ width, height: keyboardHeight });
      const resized = (await input.boundingBox())!;
      expect(resized.y + resized.height).toBeLessThan(keyboardHeight - navigationInset);
      expect((await check.boundingBox())!.y + (await check.boundingBox())!.height).toBeLessThan(
        keyboardHeight - navigationInset,
      );
      await expect(input).toBeFocused();
      await expect(
        header.getByRole('button', { name: 'Save & exit', exact: true }),
      ).toBeInViewport();
      await expect(header.getByRole('button', { name: 'Finish session' })).toBeHidden();
      await expect(page.getByRole('button', { name: 'Skip', exact: true })).toBeHidden();
      await input.fill(
        exercise === 'sentence-completion' && width === 412 ? 'たべます' : q.expected[0],
      );
      expect((await input.boundingBox())!.y).toBeCloseTo(resized.y, 0);
      expect(await page.evaluate(() => scrollY)).toBe(0);
      if (exercise === 'ja-en-type') await check.tap();
      else await input.press('Enter');
      await expect(page.locator('.feedback')).toBeVisible();
      // The question and the locked answer stay; feedback follows them.
      await expect(input).toBeDisabled();
      await expect(reveal).toHaveCount(0);
      await page.setViewportSize({ width, height: phoneHeight });
      const next = page.getByRole('button', { name: 'Continue', exact: true });
      await expectAction(next);
      await expectAnchoredPrompt(page);
      expect((await header.boundingBox())!.y).toBeCloseTo(headerY, 0);
      if (width === 412)
        await page.screenshot({ path: info.outputPath('feedback.png'), fullPage: true });
      await next.tap();
      await expect(input).toHaveValue('');
      await expect(input).not.toBeFocused();
      expect(await page.evaluate(() => scrollY)).toBe(0);
      await input.tap();
      await page.setViewportSize({ width, height: keyboardHeight });
      await reveal.tap();
      await expect(page.locator('.feedback')).toContainText(q.expected[0]);
      await expect(input).toHaveCount(0);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
      ).toBeLessThanOrEqual(1);
    });
  }

// Safeguard 6: one-handed reach is judged against the visible viewport and its bottom inset,
// not a fixed band, and each exercise keeps its own layout above the shared bottom controls.
for (const exercise of [
  'matching',
  'ja-en-choice',
  'en-ja-choice',
  'ja-en-type',
  'word-building',
  'reading',
  'mental',
  'sentence-completion',
  'sentence-choice',
  'introduction',
] as const)
  test(`${exercise} keeps its bottom controls within thumb reach and unobscured`, async ({
    page,
  }) => {
    await setPhone(page, 360);
    await seed(page, exercise);
    const finish = page.getByRole('button', { name: 'Finish session', exact: true });
    await expectBottomAction(finish);
    const finishBox = (await finish.boundingBox())!;
    const reveal = page.getByRole('button', { name: 'Reveal answer', exact: true });
    if (await reveal.count()) {
      // v0.14.11: on phones Reveal answer is in the action footer, in view directly above the
      // bottom session controls and directly below Check answer where the exercise has one.
      await expectAction(reveal);
      await expect(reveal).toBeInViewport({ ratio: 1 });
      await expect(page.locator('.exercise-footer').getByText('Reveal answer')).toBeVisible();
      const revealBox = (await reveal.boundingBox())!;
      expect(revealBox.y + revealBox.height).toBeLessThanOrEqual(finishBox.y);
      expect(finishBox.y - revealBox.y - revealBox.height).toBeLessThan(24);
      const check = page.getByRole('button', { name: 'Check answer', exact: true });
      if (await check.count()) {
        const checkBox = (await check.boundingBox())!;
        expect(revealBox.y - checkBox.y - checkBox.height).toBeGreaterThanOrEqual(-1);
        expect(revealBox.y - checkBox.y - checkBox.height).toBeLessThan(24);
      }
    }
    for (const control of [finish, ...((await reveal.count()) ? [reveal] : [])]) {
      const covered = await control.evaluate((element) => {
        const box = element.getBoundingClientRect();
        const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        return !hit || !element.contains(hit);
      });
      expect(covered).toBe(false);
    }
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
    ).toBeLessThanOrEqual(1);
  });

test('mental recall keeps its prompt in place when revealing the answer', async ({
  page,
}, info) => {
  await setPhone(page);
  await seed(page, 'mental');
  const reveal = page.getByRole('button', { name: 'Check answer', exact: true });
  const reading = page.getByRole('button', { name: 'Show reading', exact: true });
  await expectAction(reveal);
  await expect(reveal.locator('kbd')).toBeHidden();
  await expect(reading).toHaveCount(0);
  const promptY = await expectAnchoredPrompt(page);
  await page.screenshot({ path: info.outputPath('mental-question.png') });
  await reveal.tap();
  expect(await expectAnchoredPrompt(page)).toBeCloseTo(promptY, 0);
  await page.screenshot({ path: info.outputPath('mental-feedback.png'), fullPage: true });
  for (const rating of ['Did not know', 'Knew it'])
    await expectAction(page.getByRole('button', { name: rating, exact: true }));
  expect(await page.evaluate(() => scrollY)).toBe(0);
});

for (const exercise of ['ja-en-choice', 'en-ja-choice', 'sentence-choice'] as const)
  // v0.17.6 supersedes the fixed prompt: the question sits with its choices near the thumb, and
  // both give the same space to the feedback, so what the learner reads stays one group.
  test(`${exercise} prompt and choices stay together when feedback appears`, async ({
    page,
  }, info) => {
    await setPhone(page);
    await seed(page, exercise);
    const choice = page.locator('.answer-card').last();
    await expectAction(choice);
    const distance = async () => {
      const bar = (await page.getByRole('progressbar').boundingBox())!;
      const prompt = (await page.locator('.question-prompt').boundingBox())!;
      const options = (await page.locator('.answer-options').boundingBox())!;
      expect(prompt.y).toBeGreaterThan(bar.y + bar.height + 8);
      return { top: prompt.y, gap: options.y - prompt.y - prompt.height };
    };
    const asked = await distance();
    expect(asked.gap).toBeGreaterThan(8);
    expect(asked.gap).toBeLessThan(120);
    await page.screenshot({ path: info.outputPath('choice-question.png') });
    await choice.tap();
    await expectAction(page.getByRole('button', { name: 'Continue', exact: true }));
    const answered = await distance();
    expect(answered.top).toBeLessThanOrEqual(asked.top);
    expect(answered.gap).toBeGreaterThan(8);
    expect(answered.gap).toBeLessThanOrEqual(asked.gap + 1);
    await page.screenshot({ path: info.outputPath('choice-feedback.png'), fullPage: true });
    expect(await page.evaluate(() => scrollY)).toBe(0);
  });

test('matching reveal resolves one target and undo restores the pair', async ({ page }, info) => {
  await setPhone(page);
  await seed(page, 'matching', false, undefined, { undo: ['KeyU'] });
  await expect(page.locator('.matching-board .japanese-card')).toHaveCount(5);
  await page.screenshot({ path: info.outputPath('matching.png') });
  const card = page.locator('.matching-board .japanese-card').first();
  const initial = await card.boundingBox();
  await card.tap();
  expect(await card.boundingBox()).toEqual(initial);
  await card.tap();
  await expect(page.getByRole('button', { name: /Skip/ })).toBeHidden();
  const reveal = page.getByRole('button', { name: 'Reveal answer', exact: true });
  await expectAction(reveal);
  await reveal.tap();
  await expect(page.locator('.feedback')).toBeVisible();
  await page.screenshot({ path: info.outputPath('matching-feedback.png'), fullPage: true });
  await expectAction(page.getByRole('button', { name: 'Continue', exact: true }));
  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  await expectBottomAction(undo);
  await expect(undo.locator('kbd')).toBeHidden();
  await page.keyboard.press('u');
  await expect(page.locator('.feedback')).toBeHidden();
  await reveal.tap();
  await expect(page.locator('.feedback')).toBeVisible();
  await page.getByRole('button', { name: /Undo/ }).first().click();
  await expect(page.locator('.feedback')).toBeHidden();
  expect(await card.boundingBox()).toEqual(initial);
});

test('kana long marks work when typing and inserting text before submission', async ({ page }) => {
  await seed(page, 'reading', false, 'セーブ');
  const input = page.getByLabel('Your answer');
  await input.focus();
  await input.pressSequentially('SE-BU');
  await expect(input).toHaveValue('セーブ');
  await input.press('Enter');
  await expect(page.locator('.feedback-correct')).toBeVisible();
  await page.keyboard.press('Space');
  await expect(page.getByRole('button', { name: 'Check answer', exact: true })).toBeVisible();
  await input.fill('セブ');
  await input.evaluate((element: HTMLInputElement) => element.setSelectionRange(1, 1));
  await page.keyboard.insertText('-');
  await expect(input).toHaveValue('セーブ');
  expect(await input.evaluate((element: HTMLInputElement) => element.selectionStart)).toBe(2);
  await input.press('Enter');
  await expect(page.locator('.feedback-correct')).toBeVisible();
});

test('guided introduction and ratings keep the Japanese prompt anchored', async ({
  page,
}, info) => {
  await setPhone(page, 390);
  await page.goto('/');
  await page.getByRole('button', { name: 'Add starter collection', exact: true }).click();
  await page.getByRole('link', { name: 'Packs', exact: true }).click();
  await page.getByRole('button', { name: 'Start learning', exact: true }).first().click();
  const question = page.locator('.discovery-question .question-prompt');
  await expect(question).toBeVisible();
  const progress = (await page.locator('.exercise-progress').boundingBox())!;
  expect(progress.y).toBeLessThan(150 + voiceAudioHeight);
  const before = (await question.boundingBox())!;
  expect(before.y).toBeGreaterThan(progress.y + progress.height);
  expect(before.y + before.height / 2).toBeLessThan(phoneHeight * 0.49);
  const reveal = page.getByRole('button', { name: 'Continue', exact: true });
  await expectAction(reveal);
  await page.screenshot({ path: info.outputPath('introduction.png') });
  await reveal.tap();
  expect((await question.boundingBox())!.y).toBeCloseTo(before.y, 0);
  await expectAction(page.getByRole('button', { name: 'Unfamiliar' }));
  await page.screenshot({ path: info.outputPath('introduction-feedback.png'), fullPage: true });
});

test('protected assessment skips without revealing an answer', async ({ page }) => {
  await seed(page, 'ja-en-type', true);
  const input = page.getByLabel('Your answer');
  await input.focus();
  await page.keyboard.type('partial');
  for (const key of ['Alt+r', 'Alt+Shift+f', 'Alt+z']) await page.keyboard.press(key);
  await expect(input).toHaveValue('partial');
  await expect(page.locator('.feedback, .question-area rt')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Reveal answer', exact: true })).toBeHidden();
  await page.getByRole('button', { name: 'Skip', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Finish exam', exact: true })).toBeVisible();
  await expect(input).toHaveValue('');
  await expect(page.locator('.feedback')).toHaveCount(0);
  await page.getByRole('button', { name: 'Skip', exact: true }).click();
  // F01: explicitly skipped targets are submitted answers, so the exam is complete.
  await expect(page.getByRole('heading', { name: 'Exam completed' })).toBeVisible();
  await expect(page.locator('.feedback')).toHaveCount(0);
  await expect(page.locator('.exam-metrics').getByText('Skipped')).toBeVisible();
});
test('native IME Enter commits composition before submitting', async ({ page }) => {
  const q = await seed(page, 'reading');
  const input = page.getByLabel('Your answer');
  await input.tap();
  await input.pressSequentially('neko');
  await expect(input).toHaveValue('ねこ');
  await input.press('Alt+Shift+f');
  await expect(input).toHaveValue('ねこ');
  await expect(page.locator('.question-area rt, .question-area .revealed-reading')).toHaveCount(0);
  await input.dispatchEvent('compositionstart');
  await input.fill(q.expected[0]);
  await input.press('Enter');
  await input.press('Alt+r');
  await expect(page.locator('.feedback')).toHaveCount(0);
  await input.dispatchEvent('compositionend');
  await input.press('Enter');
  await expect(page.locator('.feedback')).toBeVisible();
});

test('kana aliases convert while typing and when inserting pasted romaji at the caret', async ({
  page,
}) => {
  await seed(page, 'reading', false, 'つづき');
  const input = page.getByLabel('Your answer');
  await input.focus();
  await input.pressSequentially('tsudzuki');
  await expect(input).toHaveValue('つづき');
  await input.press('Enter');
  await expect(page.locator('.feedback-correct')).toBeVisible();
  await page.keyboard.press('Space');
  await expect(page.getByRole('button', { name: 'Check answer', exact: true })).toBeVisible();
  await input.fill('つき');
  await input.evaluate((element: HTMLInputElement) => element.setSelectionRange(1, 1));
  await page.keyboard.insertText('du');
  await expect(input).toHaveValue('つづき');
  expect(await input.evaluate((element: HTMLInputElement) => element.selectionStart)).toBe(2);
  await input.press('Enter');
  await expect(page.locator('.feedback-correct')).toBeVisible();
});

test('kana conversion keeps native text undo and redo at the caret', async ({ page }) => {
  await seed(page, 'reading');
  const input = page.getByLabel('Your answer');
  await input.fill('かく');
  await input.evaluate((element: HTMLInputElement) => element.setSelectionRange(1, 1));
  await input.pressSequentially('ki');
  await expect(input).toHaveValue('かきく');
  expect(await input.evaluate((element: HTMLInputElement) => element.selectionStart)).toBe(2);
  await input.press('Control+z');
  await expect(input).toHaveValue('かkく');
  await input.press('Control+Shift+z');
  await expect(input).toHaveValue('かきく');
  await expect(page.locator('.feedback')).toHaveCount(0);
});

test('Latin composition displays live kana and commits without replaying characters', async ({
  page,
}, info) => {
  await setPhone(page);
  await seed(page, 'reading', true);
  const input = page.getByLabel('Your answer');
  await input.tap();
  await expect(input).toHaveAttribute('autocorrect', 'off');
  await expect(input).toHaveAttribute('spellcheck', 'false');
  await input.evaluate((element) => {
    element.addEventListener('beforeinput', (event) => {
      if ((event as InputEvent).inputType === 'insertCompositionText')
        element.setAttribute(
          'data-test-composition-edit',
          event.cancelable ? 'cancelable' : 'native',
        );
    });
  });
  const cdp = await page.context().newCDPSession(page);
  const compose = (text: string) =>
    cdp.send('Input.imeSetComposition', {
      text,
      selectionStart: text.length,
      selectionEnd: text.length,
    });

  const preview = page.locator('.kana-composition-preview');
  for (const [romaji, kana] of <[string, string[]][]>[
    ['ka', ['k', 'か']],
    ['shi', ['s', 'sh', 'し']],
    ['chizu', ['c', 'ch', 'ち', 'ちz', 'ちず']],
    ['kyou', ['k', 'ky', 'きょ', 'きょう']],
    ['shouhi', ['s', 'sh', 'しょ', 'しょう', 'しょうh', 'しょうひ']],
    ['dzu', ['d', 'dz', 'づ']],
    ['dzi', ['d', 'dz', 'ぢ']],
    ['kitte', ['k', 'き', 'きt', 'きtt', 'きって']],
    ['se-bu', ['s', 'せ', 'せー', 'せーb', 'せーぶ']],
    ['SE-BU', ['S', 'セ', 'セー', 'セーB', 'セーブ']],
  ]) {
    await input.fill('');
    for (const [index, expected] of kana.entries()) {
      const composing = romaji.slice(0, index + 1);
      await compose(composing);
      if (expected !== composing) {
        await expect(preview).toBeVisible();
        await expect(preview).toHaveText(expected);
        await expect(input).toHaveCSS('color', 'rgba(0, 0, 0, 0)');
      } else {
        await expect(preview).toHaveCount(0);
      }
      await expect(input).toBeFocused();
    }
    await cdp.send('Input.insertText', { text: romaji });
    await expect(input).toHaveValue(kana.at(-1)!);
    await expect(preview).toHaveCount(0);
  }
  await expect(input).toHaveAttribute('data-test-composition-edit', 'native');
  await input.fill('');
  await cdp.send('Input.insertText', { text: 'n' });
  await expect(input).toHaveValue('n');
  await cdp.send('Input.insertText', { text: 'a' });
  await expect(input).toHaveValue('な');
  await input.press('Backspace');
  await expect(input).toHaveValue('');

  await input.fill('かきく');
  await input.evaluate((element: HTMLInputElement) => element.setSelectionRange(1, 2));
  await compose('shi');
  await expect(preview).toHaveText('かしく');
  await cdp.send('Input.insertText', { text: 'shi' });
  await expect(input).toHaveValue('かしく');
  expect(await input.evaluate((element: HTMLInputElement) => element.selectionStart)).toBe(2);
  await input.press('ArrowLeft');
  await input.press('Backspace');
  await expect(input).toHaveValue('しく');

  await input.fill('');
  await compose('chizu');
  await compose('chiz');
  await expect(preview).toHaveText('ちz');
  await compose('chizu');
  await expect(preview).toHaveText('ちず');
  await page.screenshot({ path: info.outputPath('kana-during-composition.png') });
  await cdp.send('Input.insertText', { text: 'chizu' });
  await expect(input).toHaveValue('ちず');
});

test('Japanese candidate changes and direct Latin composition keep the native text', async ({
  page,
}) => {
  await setPhone(page);
  await seed(page, 'reading', true);
  const input = page.getByLabel('Your answer');
  const preview = page.locator('.kana-composition-preview');
  const cdp = await page.context().newCDPSession(page);
  const compose = (text: string) =>
    cdp.send('Input.imeSetComposition', {
      text,
      selectionStart: text.length,
      selectionEnd: text.length,
    });

  await input.tap();
  await input.fill('');
  await compose('にほ');
  await expect(input).toHaveValue('にほ');
  await expect(preview).toHaveCount(0);
  await compose('日本');
  await expect(input).toHaveValue('日本');
  await expect(preview).toHaveCount(0);
  await cdp.send('Input.insertText', { text: '日本' });
  await expect(input).toHaveValue('日本');

  const toggle = page.getByRole('button', { name: 'Convert romaji to kana' });
  await toggle.tap();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(input).toBeFocused();
  await input.fill('');
  await compose('chi');
  await expect(input).toHaveValue('chi');
  await expect(preview).toHaveCount(0);
  await compose('chizu');
  await cdp.send('Input.insertText', { text: 'chizu' });
  await expect(input).toHaveValue('chizu');
  await expect(page.locator('.feedback')).toHaveCount(0);
});
