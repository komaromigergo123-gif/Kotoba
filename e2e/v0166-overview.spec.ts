import { mkdirSync } from 'node:fs';
import { addStarter, confirmDialog, expect, readTable, test, type Page } from './fixtures';
import { examReadyFixture, seedPack } from './exam-fixture';
import { scoredTargets, type Session } from '../src/domain/models';

// v0.16.6 (owner issue #18 §5): the ongoing pack card, Overview's tab strip, Excluded tab,
// editable Word readiness rows and Search words. Synthetic data only.

const shots = process.env.KOTOBA_SHOTS ?? 'artifacts/v0166';
mkdirSync(shots, { recursive: true });
const phone = { width: 390, height: 844 };
const desktop = { width: 1440, height: 900 };
const layouts = [
  ['desktop', desktop],
  ['phone', phone],
] as const;

async function shoot(page: Page, name: string, fullPage = true) {
  for (const scheme of ['dark', 'light'] as const) {
    await page.evaluate((value) => (document.documentElement.dataset.theme = value), scheme);
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${shots}/${name}-${scheme}.png`, fullPage });
  }
}

/** The 12-word pack with every word introduced and no evidence or exam yet. */
function freshPack() {
  const fixture = examReadyFixture(12);
  fixture.sessions = [];
  fixture.attempts = [];
  return fixture;
}

const card = (page: Page) => page.locator('.pack-card').first();

/** Starts the card's primary action and answers the first question correctly. */
async function practiceOnce(page: Page) {
  await card(page)
    .getByRole('button', { name: /^Practice$/ })
    .click();
  const reveal = page.getByRole('button', { name: /^Reveal answer/ });
  const check = page.getByRole('button', { name: /^Check answer/ });
  await expect(reveal.or(check).first()).toBeVisible();
  const active = (await readTable<Session>(page, 'sessions')).find((s) => s.status === 'active')!;
  const index = async () =>
    (await readTable<Session>(page, 'sessions')).find((s) => s.id === active.id)!.index;
  // The first exercise varies: a matching board reveals one pair at a time (R18).
  for (let pair = 0; pair < 5; pair++) {
    if (active.questions[active.index].exercise !== 'mental') {
      await reveal.click();
      await page.getByRole('button', { name: /^Continue/ }).click();
    } else {
      // Flashcards: Check answer reveals, then a rating answers.
      await check.click();
      await page.getByRole('button', { name: /^Did not know/ }).click();
    }
    if (active.questions[active.index].exercise !== 'matching') break;
    await expect(reveal.or(page.getByRole('button', { name: /^Continue/ })).first()).toBeVisible();
    if ((await index()) > active.index) break;
  }
  // The answer is saved before the card is opened again.
  await expect.poll(index).toBeGreaterThan(active.index);
  // Every scored pair of a board counts as one answered question.
  return { ...active, answered: scoredTargets(active.questions[active.index]).length };
}

for (const [name, viewport] of layouts)
  test(`an ongoing pack card shows the answered count and the pack status (${name})`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    // All words introduced, not yet ready: Preparation progress with the ready count.
    await seedPack(page, freshPack());
    await page.goto('/packs/synthetic-pack');
    const active = await practiceOnce(page);
    await page.goto('/packs/synthetic-pack');
    const stage = card(page).locator('.pack-stage');
    await expect(stage).toContainText('Practice in progress');
    await expect(stage).toContainText(`${active.answered} of ${active.planned} answered`);
    await expect(stage).toContainText('Preparation progress');
    await expect(stage).toContainText(/\d+ of 12 words remaining/);
    await expect(card(page).getByRole('button', { name: /^Resume practice/ })).toBeVisible();
    // No empty space: the stage block is no taller than its content.
    const box = (await stage.boundingBox())!;
    expect(box.height).toBeLessThan(140);
    await shoot(page, `pack-card-all-introduced-${name}`, false);
    // Resumed after reload: the same count.
    await page.reload();
    await expect(stage).toContainText(`${active.answered} of ${active.planned} answered`);
  });

test('a passed pack keeps Exam passed and adds the ongoing practice', async ({ page }) => {
  await page.setViewportSize(desktop);
  await seedPack(page, examReadyFixture(12));
  await page.goto('/packs/synthetic-pack');
  const active = await practiceOnce(page);
  await page.goto('/packs/synthetic-pack');
  const stage = card(page).locator('.pack-stage');
  await expect(stage).toContainText('Exam passed');
  // A learned pack's practice may be unlimited: then the count has no total.
  await expect(stage).toContainText(
    active.config.unlimited
      ? `Practice in progress · ${active.answered} answered`
      : `Practice in progress · ${active.answered} of ${active.planned} answered`,
  );
  await expect(stage).not.toContainText('Learned');
  await shoot(page, 'pack-card-passed-desktop', false);
});

for (const [name, viewport] of layouts)
  test(`a group practice in progress shows its count and the pack readiness (${name})`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await addStarter(page);
    await page
      .locator('.learning-hero')
      .getByRole('button', { name: 'Start learning', exact: true })
      .click();
    // Introduce the first group: Continue, then Unfamiliar for each word.
    const next = page.locator('.discovery-question, .question-area[data-renderer]').first();
    for (let i = 0; i < 20; i++) {
      await expect(next).toBeVisible();
      if (!(await page.locator('.discovery-question').count())) break;
      const word = await page.locator('.discovery-question h2').first().innerText();
      await page
        .getByRole('button', { name: /^Continue/ })
        .first()
        .click();
      await page
        .getByRole('button', { name: /^Unfamiliar/ })
        .first()
        .click();
      await expect
        // The last introduction can unmount between count() and innerText().
        .poll(() =>
          page.evaluate(
            () => document.querySelector<HTMLElement>('.discovery-question h2')?.innerText,
          ),
        )
        .not.toBe(word);
    }
    await expect(page.locator('.question-area[data-renderer]')).toBeVisible();
    const pack = (await readTable<Session>(page, 'sessions')).find((s) => s.status === 'active')!
      .guided!.packId;
    await page.goto(`/packs/${pack}`);
    const stage = card(page).locator('.pack-stage');
    await expect(stage).toContainText('Practice in progress');
    await expect(stage).toContainText(/0 of \d+ answered/);
    await expect(stage).toContainText('Preparation progress');
    await expect(stage).toContainText(/\d+ of \d+ words remaining/);
    await shoot(page, `pack-card-group-practice-${name}`, false);
  });

for (const [name, viewport] of layouts)
  test(`Overview: tabs without a vertical scrollbar, search, editable rows and Excluded (${name})`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    const fixture = freshPack();
    await seedPack(page, fixture);
    await page.goto('/packs/synthetic-pack/overview');
    const tabs = page.getByRole('tab');
    await expect(tabs).toHaveText(['Progress', 'Difficult (0)', 'Exams (0)', 'Excluded (0)']);
    // Root cause fixed: the strip never overflows vertically.
    const strip = page.locator('.overview-tabs');
    const overflow = await strip.evaluate((node) => node.scrollHeight - node.clientHeight);
    expect(overflow).toBeLessThanOrEqual(0);
    await tabs.first().focus();
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByRole('tab', { name: /^Excluded/ })).toBeFocused();
    await expect(page.getByRole('tabpanel')).toContainText('No excluded words');
    await page.getByRole('tab', { name: 'Progress' }).click();

    // Search words: meanings, independent of group search, no results and Clear search.
    const rows = page.locator('.preparation-list > li');
    await expect(rows).toHaveCount(12);
    const search = page.getByRole('searchbox', { name: 'Search words' });
    await search.fill('meaning 1');
    await expect(rows).toHaveCount(3);
    await expect(page.locator('.overview-panel')).toContainText('All words · 3 of 12 words');
    await expect(page.getByLabel('Show', { exact: true })).toHaveCount(0);
    await page.locator('.group-row').first().click();
    const group = page.getByRole('dialog', { name: 'Group 1' });
    await group.getByRole('searchbox').fill('meaning 1');
    await expect(group.locator('.preparation-list > li')).toHaveCount(3);
    await page.keyboard.press('Escape');
    await expect(search).toHaveValue('meaning 1');
    await expect(rows).toHaveCount(3);
    await search.fill(fixture.words[4].japanese);
    await expect(rows).toHaveCount(1);
    await search.fill('no such word');
    await expect(rows).toHaveCount(0);
    await expect(page.locator('.overview-no-results')).toContainText('No words match');
    await shoot(page, `overview-no-results-${name}`);
    await page
      .locator('.overview-no-results')
      .getByRole('button', { name: 'Clear search' })
      .click();
    await expect(search).toHaveValue('');
    await expect(rows).toHaveCount(12);
    await search.fill('meaning');
    await shoot(page, `overview-search-${name}`);

    // The speaker plays without opening the editor.
    const word = fixture.words[7];
    const row = rows.filter({ hasText: word.meanings[0] });
    await row.locator('.pronunciation-button').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    // Keyboard: the row's button opens Edit word; Escape returns focus and keeps the scroll.
    const edit = row.getByRole('button', { name: `Edit ${word.japanese}` });
    await edit.scrollIntoViewIfNeeded();
    const scroll = await page.evaluate(() => scrollY);
    await edit.focus();
    await page.keyboard.press('Enter');
    const editor = page.locator('.editor-dialog');
    await expect(page.getByRole('dialog', { name: 'Edit word' })).toBeVisible();
    await editor.getByRole('button', { name: /^Packs & practice/ }).click();
    // Exclude from practice moved to the Edit word footer (v0.16.8).
    await expect(editor.getByRole('button', { name: 'Exclude from practice' })).toHaveCount(0);
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${shots}/overview-editor-${name}.png` });
    // Escape returns from Packs & practice to the word, then closes the unchanged editor.
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Edit word' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(editor).toHaveCount(0);
    await expect(edit).toBeFocused();
    expect(Math.abs((await page.evaluate(() => scrollY)) - scroll)).toBeLessThan(4);
    await expect(search).toHaveValue('meaning');
    await expect(rows).toHaveCount(12);

    // A pointer tap anywhere on the row opens it; saving keeps the filter and the search.
    const bar = (await row.locator('progress').boundingBox())!;
    await page.mouse.click(bar.x + bar.width / 2, bar.y + bar.height / 2);
    await editor.getByRole('button', { name: 'Save changes' }).click();
    await expect(editor).toHaveCount(0);
    await expect(page.locator('.toast')).toContainText(`${word.japanese} is saved.`);
    await expect(rows).toHaveCount(12);
    await expect(search).toHaveValue('meaning');

    // Exclude from the row's editor: the row leaves, Excluded counts it, the scroll stays.
    await row.locator('.preparation-edit').click();
    await editor.getByRole('button', { name: 'Exclude from practice' }).click();
    await confirmDialog(page, 'Exclude');
    await expect(rows).toHaveCount(11);
    await expect(page.getByRole('tab', { name: /^Excluded/ })).toBeVisible();
    await expect(page.locator('.overview-heading')).toContainText('11 words');
    await expect(page.getByRole('tab', { name: 'Progress' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(search).toHaveValue('meaning');
    await page.getByRole('tab', { name: /^Excluded/ }).click();
    const excluded = page.locator('.excluded-list > li');
    await expect(excluded).toHaveCount(1);
    await expect(excluded).toContainText(word.japanese);
    await expect(excluded).toContainText(word.meanings[0]);
    await page.getByRole('button', { name: 'Dismiss notification' }).click();
    await shoot(page, `overview-excluded-${name}`);
    await excluded.getByRole('button', { name: `Restore ${word.japanese}` }).click();
    await expect(page.locator('.toast')).toContainText(`${word.japanese} is back in`);
    await expect(page.getByRole('tab', { name: /^Excluded/ })).toBeVisible();
    await expect(page.getByRole('tabpanel')).toContainText('No excluded words');
    await page.getByRole('tab', { name: 'Progress' }).click();
    await expect(page.locator('.overview-heading')).toContainText('12 words');
    const metadata = await readTable<{ key: string }>(page, 'metadata');
    expect(metadata.filter((r) => r.key.startsWith('pack-exclusion:'))).toEqual([]);
  });
