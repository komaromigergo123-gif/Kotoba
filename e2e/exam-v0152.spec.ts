import { examLimit, examLimitText } from '../src/practice/examTiming';
import type { Session } from '../src/domain/models';
import { EXAM_PASS_PERCENT, examSectionNames } from '../src/progression/policy';
import { examReadyFixture, openExamQuestion, rows, seedPack } from './exam-fixture';
import { expect, test } from './fixtures';

test.use({ hasTouch: true, isMobile: true });

for (const viewport of [
  { width: 390, height: 844 },
  { width: 360, height: 640 },
]) {
  test(`Final exam entrance, all four exercise types and keyboard at ${viewport.width}px`, async ({
    page,
  }, info) => {
    await page.setViewportSize(viewport);
    const fixture = examReadyFixture(12, true);
    await seedPack(page, fixture);
    await page.goto('/packs/synthetic-pack/exam');
    const begin = page.getByRole('button', { name: 'Begin exam' });
    await expect(begin).toBeEnabled();
    await expect(begin).toBeInViewport({ ratio: 1 });
    const back = page.getByRole('link', { name: 'Return to pack' });
    await expect(back).toBeInViewport({ ratio: 1 });
    const backBox = (await back.boundingBox())!;
    expect(viewport.height - backBox.y - backBox.height).toBeLessThan(32);
    const types = page.getByRole('list', { name: 'Exercise types' }).getByRole('listitem');
    await expect(types).toHaveText(Object.values(examSectionNames));
    const metrics = page.locator('.exam-plan-metrics dd');
    await expect(metrics).toHaveCount(3);
    await expect(metrics.first()).toHaveText('12');
    await expect(metrics.last()).toHaveText(`${EXAM_PASS_PERCENT}%`);
    const limit = await metrics.nth(1).innerText();
    const rules = page.getByRole('button', { name: 'Exam rules' });
    await expect(rules).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByText('Save & exit pauses the timer.')).toBeHidden();
    await page.screenshot({ path: info.outputPath('entrance.png'), fullPage: true });
    await rules.click();
    await expect(rules).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByText('Save & exit pauses the timer.')).toBeVisible();
    await rules.click();

    await begin.click();
    await expect(page.getByRole('textbox', { name: 'Your answer' })).toBeVisible();
    const s = (await rows<Session>(page, 'sessions')).find(({ status }) => status === 'active')!;
    expect(limit).toBe(examLimitText(examLimit(s.exam!.sections)));
    expect(s.exam!.sections.map(({ exercise }) => examSectionNames[exercise])).toEqual(
      Object.values(examSectionNames),
    );
    const navigator = page.getByRole('navigation', { name: 'Exam questions' });
    const actions = page.locator('.exam-navigation');
    const question = page.locator('.question-area');
    let index = 0;
    for (const [sectionIndex, section] of s.exam!.sections.entries()) {
      await openExamQuestion(page, index);
      await expect(question).toHaveAttribute('data-exercise', section.exercise);
      await expect(
        page.getByRole('heading', { name: examSectionNames[section.exercise], exact: true }),
      ).toHaveCount(1);
      await expect(page.locator('.exam-progress')).toContainText(
        `Section ${sectionIndex + 1} of 4`,
      );
      const primary = (await actions.locator('[data-practice-primary]').boundingBox())!;
      const secondary = (await actions.locator('.exam-navigation-secondary').boundingBox())!;
      expect(primary.width).toBeCloseTo(secondary.width);
      expect(primary.width).toBeCloseTo((await actions.boundingBox())!.width);
      expect(primary.y + primary.height + 6).toBeLessThanOrEqual(secondary.y);
      await page.screenshot({ path: info.outputPath(`${section.exercise}.png`), fullPage: true });
      if (section.exercise === 'word-building') {
        const tiles = question.getByRole('group', { name: 'Character tiles' }).getByRole('button');
        const answer = question.getByRole('group', { name: 'Constructed answer' });
        async function expectCentered() {
          const field = (await answer.boundingBox())!;
          const selected = await answer
            .getByRole('button')
            .evaluateAll((buttons) => buttons.map((node) => node.getBoundingClientRect().toJSON()));
          for (const y of new Set(selected.map((tile) => tile.top))) {
            const line = selected.filter((tile) => tile.top === y);
            const left = Math.min(...line.map((tile) => tile.left));
            const right = Math.max(...line.map((tile) => tile.right));
            expect(Math.abs((left + right) / 2 - (field.x + field.width / 2))).toBeLessThan(1.5);
            expect(left).toBeGreaterThan(field.x);
            expect(right).toBeLessThan(field.x + field.width);
          }
        }
        const count = await tiles.count();
        for (let tile = 0; tile < Math.min(8, count); tile++) {
          await tiles.nth(tile).click();
          await expectCentered();
        }
        await answer.getByRole('button').first().click();
        await expectCentered();
      }
      index += section.count;
    }
    await openExamQuestion(page, 0);
    const input = page.getByRole('textbox', { name: 'Your answer' });
    await expect(input).toHaveAttribute('autocomplete', 'off');
    await expect(input).toHaveAttribute('autocorrect', 'off');
    await expect(input).toHaveAttribute('spellcheck', 'false');
    await expect(input.locator('..').locator('..')).toHaveAttribute('autocomplete', 'off');
    expect(await input.getAttribute('name')).toBeNull();
    await input.tap();
    await page.setViewportSize({ width: viewport.width, height: 370 });
    await expect(page.locator('.exam-session')).toHaveAttribute('data-keyboard-open', 'true');
    await expect(navigator).toBeHidden();
    await expect(page.locator('.exam-submit-footer')).toBeHidden();
    await expect(input).toBeFocused();
    await expect(input).toBeInViewport({ ratio: 1 });
    await expect(actions.getByRole('button', { name: 'Next question' })).toBeInViewport({
      ratio: 1,
    });
    await input.fill('live draft');
    await page.screenshot({ path: info.outputPath('keyboard-open.png'), fullPage: true });
    if (viewport.width === 360) {
      // Some keyboards blur the field before the viewport grows back.
      await input.blur();
      await expect(navigator).toBeHidden();
      await expect(page.locator('.exam-submit-footer')).toBeHidden();
    }
    await page.setViewportSize(viewport);
    await expect(page.locator('.exam-session')).not.toHaveAttribute('data-keyboard-open', 'true');
    await expect(navigator).toBeVisible();
    await expect(page.locator('.exam-submit-footer')).toBeVisible();
    await expect(input).toHaveValue('live draft');
    await input.blur();
    await navigator.getByRole('button', { name: 'All questions' }).click();
    await expect(navigator.getByRole('group')).toHaveCount(4);
    await expect(navigator.locator('.exam-marker')).toHaveCount(12);
    await page.screenshot({ path: info.outputPath('all-questions.png'), fullPage: true });
    const footer = page.locator('.exam-submit-footer');
    for (const marker of await navigator.locator('.exam-marker').all()) {
      await marker.scrollIntoViewIfNeeded();
      const tile = (await marker.boundingBox())!;
      const submit = (await footer.boundingBox())!;
      expect(tile.y + tile.height + 4).toBeLessThanOrEqual(submit.y);
      // A tile that passes the bounds check must also receive a real pointer action.
      await marker.click({ trial: true });
    }
    await footer.scrollIntoViewIfNeeded();
    await expect(footer.getByRole('button', { name: 'Submit exam' })).toBeInViewport({
      ratio: 1,
    });
  });
}
