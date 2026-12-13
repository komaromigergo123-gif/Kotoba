import { test, expect, type Page } from './fixtures';
import type { Question } from '../src/domain/models';
import { expectAction, expectBottomAction, phoneHeight, seed, setPhone } from './exercise-fixture';

// v0.14.1: every answerable exercise keeps its question after submission, locks the answer
// and shows feedback beneath it. Reveal answer follows the answering control directly, and a
// completed matching board waits for Continue. v0.14.11: on phones the primary action (Check
// answer, Continue) and Reveal answer beneath it sit in the action footer above Undo and Finish
// session, and feedback lifts the question only as far as needed to fit.
const layouts = [
  { name: 'phone dark', phone: true, theme: 'dark' },
  { name: 'phone light', phone: true, theme: 'light' },
  { name: 'desktop dark', phone: false, theme: 'dark' },
  { name: 'desktop light', phone: false, theme: 'light' },
] as const;
const answerable = [
  'ja-en-type',
  'reading',
  'sentence-completion',
  'word-building',
  'ja-en-choice',
  'en-ja-choice',
  'sentence-choice',
] as const;
type Layout = (typeof layouts)[number];

async function open(page: Page, layout: Layout, exercise: Question['exercise'], exam = false) {
  if (layout.phone) await setPhone(page);
  else await page.setViewportSize({ width: 1280, height: 900 });
  const question = await seed(page, exercise, exam, undefined, undefined, layout.theme);
  await expect(page.locator('html')).toHaveAttribute('data-theme', layout.theme);
  await expect(page.locator('.question-area')).toBeVisible();
  return question;
}

/**
 * Reveal answer follows the answering control directly. On phones (v0.14.11) it is in the action
 * footer: directly below Check answer when the exercise has one, otherwise the footer's first
 * action, and directly above Undo and Finish session.
 */
async function expectRevealPlacement(page: Page, exercise: Question['exercise'], phone: boolean) {
  const reveal = page.getByRole('button', { name: 'Reveal answer', exact: true });
  const revealBox = (await reveal.boundingBox())!;
  const typed = !exercise.endsWith('-choice') && exercise !== 'matching';
  if (!phone || typed) {
    const control = (await answeringControl(page, exercise).boundingBox())!;
    expect(revealBox.y).toBeGreaterThanOrEqual(control.y + control.height - 1);
    expect(revealBox.y - (control.y + control.height)).toBeLessThan(24);
  }
  if (!phone) return;
  const footer = page.locator('.exercise-footer');
  await expect(footer.getByRole('button', { name: 'Reveal answer', exact: true })).toBeVisible();
  if (typed)
    await expect(footer.getByRole('button', { name: 'Check answer', exact: true })).toBeVisible();
  const finish = (await page.getByRole('button', { name: 'Finish session' }).boundingBox())!;
  expect(finish.y - (revealBox.y + revealBox.height)).toBeLessThan(24);
  expect(finish.y).toBeGreaterThan(revealBox.y);
}

/**
 * v0.14.11: feedback lifts the question only when the question with its feedback would not fit
 * above the action footer (phones) or the bottom of the screen; the lift never exceeds what is
 * needed and keeps a small top spacing.
 */
async function expectLiftAsNeeded(page: Page, before: number, phone: boolean) {
  const after = (await page.locator('.question-prompt').boundingBox())!.y;
  expect(after).toBeLessThanOrEqual(before + 0.5);
  if (after >= before - 0.5) return;
  const { bottom, limit, top } = await page.evaluate((phone) => {
    const area = document.querySelector('.question-area')!;
    const footer = document.querySelector('.exercise-footer')!;
    const main = document.querySelector('.main')!;
    const actions = phone ? [] : [...document.querySelectorAll('.exercise-actions')];
    return {
      bottom: Math.max(...[area, ...actions].map((e) => e.getBoundingClientRect().bottom)),
      limit: phone
        ? footer.getBoundingClientRect().top
        : innerHeight - parseFloat(getComputedStyle(main).paddingBottom),
      top: parseFloat(getComputedStyle(area).paddingTop),
    };
  }, phone);
  // Without the lift it would have run past the limit; with it, it fits or the top is minimal.
  expect(bottom + (before - after)).toBeGreaterThan(limit - 1);
  if (bottom > limit + 1)
    expect(phone ? top : before - after).toBeLessThanOrEqual(phone ? 12.5 : before);
}

/** The control that submits or chooses an answer. */
function answeringControl(page: Page, exercise: Question['exercise']) {
  if (exercise.endsWith('-choice')) return page.locator('.answer-options');
  if (exercise === 'matching') return page.locator('.matching-board');
  return page.getByRole('button', { name: 'Check answer', exact: true });
}

async function answerIncorrectly(page: Page, exercise: Question['exercise'], q: Question) {
  if (exercise.endsWith('-choice')) {
    const wrong = q.choices.find((choice) => choice.id !== q.targets[0].id)!;
    await page.locator('.answer-card').filter({ hasText: wrong.label }).click();
    return wrong.label;
  }
  if (exercise === 'word-building') {
    const tile = page.getByRole('group', { name: 'Character tiles' }).getByRole('button').first();
    const text = (await tile.locator('.word-building-character').textContent())!;
    await tile.click();
    await page.getByRole('button', { name: 'Check answer', exact: true }).click();
    return text;
  }
  const answer = exercise === 'ja-en-type' ? 'not this' : 'ちがう';
  await page.getByLabel('Your answer').fill(answer);
  await page.getByRole('button', { name: 'Check answer', exact: true }).click();
  return answer;
}

/** The submitted answer that stays above the feedback. */
function submittedAnswer(page: Page, exercise: Question['exercise']) {
  if (exercise.endsWith('-choice')) return page.locator('.answer-options');
  if (exercise === 'word-building') return page.locator('.word-building-answer');
  return page.getByLabel('Your answer');
}

/**
 * v0.14.2: the submitted answer and its feedback form one centered column with a clear gap;
 * the submitted answer spans exactly the feedback width.
 */
async function expectAnswerColumn(page: Page, exercise: Question['exercise'], feedback: string) {
  const answer = (await submittedAnswer(page, exercise).boundingBox())!;
  const card = (await page.locator(feedback).boundingBox())!;
  expect(Math.abs(answer.x + answer.width / 2 - (card.x + card.width / 2))).toBeLessThan(1.5);
  const gap = card.y - (answer.y + answer.height);
  expect(gap).toBeGreaterThanOrEqual(12);
  expect(gap).toBeLessThan(40);
  expect(Math.abs(answer.width - card.width)).toBeLessThan(1.5);
}

for (const layout of layouts)
  test.describe(layout.name, () => {
    test.use({ hasTouch: layout.phone });

    for (const exercise of answerable)
      test(`${exercise} keeps the question and places Reveal answer below the answer`, async ({
        page,
      }, info) => {
        const q = await open(page, layout, exercise);
        const prompt = page.locator('.question-prompt');
        const promptBox = (await prompt.boundingBox())!;
        const reveal = page.getByRole('button', { name: 'Reveal answer', exact: true });
        await expect(reveal).toHaveClass(/btn-ghost/);
        await expect(page.locator('.exercise-actions').getByText('Reveal answer')).toHaveCount(0);
        await expectRevealPlacement(page, exercise, layout.phone);
        const revealBox = (await reveal.boundingBox())!;
        if (layout.phone) {
          await expectAction(reveal);
          await expectBottomAction(page.getByRole('button', { name: 'Finish session' }));
          expect(revealBox.y + revealBox.height).toBeLessThanOrEqual(phoneHeight);
        }
        await page.screenshot({ path: info.outputPath(`${exercise}-question.png`) });

        const submitted = await answerIncorrectly(page, exercise, q);
        const feedback = page.locator('.feedback-incorrect');
        await expect(feedback).toBeVisible();
        await expect(prompt).toBeVisible();
        await expectLiftAsNeeded(page, promptBox.y, layout.phone);
        const lifted = (await prompt.boundingBox())!;
        expect((await feedback.boundingBox())!.y).toBeGreaterThan(lifted.y + lifted.height);
        await expect(reveal).toHaveCount(0);
        await expect(page.getByRole('button', { name: 'Check answer' })).toHaveCount(0);
        await expect(feedback).not.toContainText('Your answer');
        if (exercise.endsWith('-choice')) {
          await expect(page.locator('.answer-card.incorrect-choice')).toContainText(submitted);
          await expect(page.locator('.answer-card.correct-choice')).toHaveCount(1);
          for (const card of await page.locator('.answer-card').all())
            await expect(card).toBeDisabled();
        } else if (exercise === 'word-building') {
          await expect(page.getByRole('group', { name: 'Your answer' })).toHaveText(submitted);
          await expect(page.getByRole('group', { name: 'Character tiles' })).toHaveCount(0);
        } else {
          const input = page.getByLabel('Your answer');
          await expect(input).toBeDisabled();
          await expect(input).toHaveValue(submitted);
          await expect(page.locator('.answer-form[data-result="incorrect"]')).toBeVisible();
        }
        await expectAnswerColumn(page, exercise, '.feedback-incorrect');
        const next = page.getByRole('button', { name: 'Continue', exact: true });
        if (layout.phone) {
          // Continue is in the footer: reachable without scrolling.
          await expectAction(next);
          await expect(
            page.locator('.exercise-footer').getByRole('button', { name: 'Continue' }),
          ).toBeInViewport({ ratio: 1 });
        }
        await page.screenshot({
          path: info.outputPath(`${exercise}-incorrect.png`),
          fullPage: true,
        });

        if (layout.phone) await next.click();
        else await page.keyboard.press('Enter');
        await expect(page.locator('.feedback')).toHaveCount(0);
        if (layout.phone) await reveal.click();
        else await page.keyboard.press('Alt+r');
        await expect(page.locator('.feedback-revealed')).toBeVisible();
        await expect(prompt).toBeVisible();
        await expect(page.getByLabel('Your answer')).toHaveCount(0);
        await expect(page.locator('.answer-card.incorrect-choice')).toHaveCount(0);
        // Feedback never repeats the retained prompt: an English production prompt is not
        // restated, and a Japanese prompt is followed by its reading.
        const word = q.targets[0];
        if (q.prompt === word.meanings.join(' / '))
          await expect(page.locator('.feedback-revealed .learning-meaning')).toHaveCount(0);
        else await expect(page.locator('.feedback-revealed .learning-meaning')).toBeVisible();
        await expect(page.locator('.feedback-revealed .learning-reading')).toContainText(
          q.prompt === word.japanese ? word.reading : word.japanese,
        );
        if (q.prompt === word.japanese)
          await expect(page.locator('.feedback-revealed .learning-reading')).not.toContainText(
            word.japanese,
          );
        if (layout.phone) await expectAction(next);
        await page.screenshot({
          path: info.outputPath(`${exercise}-revealed.png`),
          fullPage: true,
        });
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
        ).toBeLessThanOrEqual(1);
      });

    for (const exercise of ['ja-en-type', 'reading', 'ja-en-choice'] as const)
      test(`${exercise} keeps a correct answer and its feedback in one column`, async ({
        page,
      }, info) => {
        const q = await open(page, layout, exercise);
        if (exercise.endsWith('-choice'))
          await page
            .locator('.answer-card')
            .filter({ hasText: q.choices.find((choice) => choice.id === q.targets[0].id)!.label })
            .click();
        else {
          await page.getByLabel('Your answer').fill(q.expected[0]);
          await page.getByRole('button', { name: 'Check answer', exact: true }).click();
        }
        await expect(page.locator('.feedback-correct')).toBeVisible();
        await expectAnswerColumn(page, exercise, '.feedback-correct');
        if (layout.phone) await expectAction(page.getByRole('button', { name: 'Continue' }));
        await page.screenshot({ path: info.outputPath(`${exercise}-correct.png`), fullPage: true });
      });

    test('a completed matching board shows one compact result and waits for Continue', async ({
      page,
    }, info) => {
      const q = await open(page, layout, 'matching');
      const japanese = (id: string) =>
        page
          .locator('.japanese-card')
          .filter({ hasText: q.targets.find((w) => w.id === id)!.japanese });
      const meaning = (id: string) =>
        page.locator('.matching-board .match-card:not(.japanese-card)').filter({
          has: page.locator('.match-meaning', {
            hasText: new RegExp(`^${q.choices.find((c) => c.id === id)!.label}$`),
          }),
        });
      const reveal = page.getByRole('button', { name: 'Reveal answer', exact: true });
      await expectRevealPlacement(page, 'matching', layout.phone);
      await expect(page.locator('.exercise-actions').getByText('Reveal answer')).toHaveCount(0);

      const [first, second] = q.targets;
      await japanese(first.id).click();
      await meaning(second.id).click();
      await expect(page.getByRole('status').filter({ hasText: 'Incorrect pair' })).toBeVisible();
      for (const target of q.targets) {
        await japanese(target.id).click();
        await meaning(target.id).click();
      }
      const done = page.locator('.matching-complete');
      await expect(done).toHaveText(/All pairs matched/);
      await expect(done).toHaveClass(/feedback-correct/);
      const boardBox = (await page.locator('.matching-board').boundingBox())!;
      const doneBox = (await done.boundingBox())!;
      expect(Math.abs(boardBox.width - doneBox.width)).toBeLessThan(1.5);
      expect(doneBox.y - (boardBox.y + boardBox.height)).toBeGreaterThanOrEqual(12);
      await expect(page.locator('.japanese-card.matched')).toHaveCount(q.targets.length);
      await expect(page.locator('.vocabulary-feedback')).toHaveCount(0);
      await expect(reveal).toHaveCount(0);
      await expect(page.locator('.exercise-count')).toHaveText(
        `${q.targets.length} / ${q.targets.length * 2}`,
      );
      const next = page.getByRole('button', { name: 'Continue', exact: true });
      if (layout.phone) {
        await expectAction(next);
        await expect(next).toBeInViewport({ ratio: 1 });
      }
      await page.screenshot({ path: info.outputPath('matching-complete.png'), fullPage: true });

      // A saved session restores the completed board; Undo reopens its final pair.
      await page.reload();
      await expect(done).toHaveText(/All pairs matched/);
      await expect(page.locator('.japanese-card.matched')).toHaveCount(q.targets.length);
      await page.getByRole('button', { name: /^Undo/ }).click();
      await expect(done).toHaveCount(0);
      await expect(page.locator('.japanese-card.matched')).toHaveCount(q.targets.length - 1);
      const last = q.targets.at(-1)!;
      await japanese(last.id).click();
      await meaning(last.id).click();
      await expect(done).toBeVisible();
      if (layout.phone) await next.click();
      else {
        await page.keyboard.press('Space');
        await expect(done).toHaveCount(0);
      }
      await expect(done).toHaveCount(0);
      await expect(page.locator('.japanese-card.matched')).toHaveCount(0);
      await expect(page.locator('.exercise-count')).toHaveText(
        `${q.targets.length + 1} / ${q.targets.length * 2}`,
      );
    });
  });

test.describe('protected assessments', () => {
  for (const exercise of ['ja-en-type', 'word-building', 'matching'] as const)
    test(`${exercise} offers Skip and no Reveal answer`, async ({ page }) => {
      await open(page, layouts[2], exercise, true);
      await expect(page.getByRole('button', { name: /Skip/ })).toBeVisible();
      await expect(page.getByRole('button', { name: /Reveal answer/ })).toHaveCount(0);
      await page.keyboard.press('r');
      await expect(page.locator('.feedback')).toHaveCount(0);
    });

  test('a deferred matching board still advances without a completion message', async ({
    page,
  }) => {
    const q = await open(page, layouts[2], 'matching', true);
    for (const [i, target] of q.targets.entries()) {
      await page.locator('.japanese-card').filter({ hasText: target.japanese }).click();
      await page.locator('.matching-board .match-card:not(.japanese-card)').nth(i).click();
    }
    await expect(page.locator('.japanese-card.submitted')).toHaveCount(0);
    await expect(page.locator('.matching-complete')).toHaveCount(0);
    await expect(page.locator('.exercise-count')).toHaveText(
      `${q.targets.length + 1} / ${q.targets.length * 2}`,
    );
  });
});
