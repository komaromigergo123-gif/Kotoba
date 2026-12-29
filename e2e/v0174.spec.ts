import { mkdir, writeFile } from 'node:fs/promises';
import { test, expect, readTable, type Page } from './fixtures';
import { examReadyFixture, seedPack } from './exam-fixture';
import { guidedFixture } from '../src/guided/fixture';
import { registry, seeded } from '../src/practice/exercises';
import type { Attempt, Pack } from '../src/domain/models';

async function capture(page: Page, name: string) {
  for (const theme of ['dark', 'light']) {
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
    await page.screenshot({
      path: 'artifacts/v0174/' + name + '-' + theme + '.png',
      animations: 'disabled',
    });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      page.viewportSize()!.width,
    );
  }
}
for (const width of [360, 1280]) {
  test.describe('width ' + width, () => {
    test.use({ viewport: { width, height: 820 }, hasTouch: width === 360 });
    test('folder review is cancellable and commits valid selections only', async ({
      page,
    }, info) => {
      const folder = info.outputPath('Lessons');
      await mkdir(folder, { recursive: true });
      for (const [name, text] of [
        ['one.csv', '犬,いぬ,dog'],
        ['two.txt', '水,みず,water'],
        ['bad.json', '{'],
      ])
        await writeFile(folder + '/' + name, text);
      await page.goto('/');
      await page.getByRole('link', { name: 'Import', exact: true }).first().click();
      await capture(page, 'choose' + width);
      const input = page.getByLabel('Import folder');
      const choose = async () => {
        // Some Chromium builds never finish a folder upload below about 400 px, also on a blank page.
        await page.setViewportSize({ width: Math.max(width, 640), height: 820 });
        await input.setInputFiles(folder);
        await page.setViewportSize({ width, height: 820 });
      };
      await choose();
      await expect(page.getByLabel('Folder name')).toHaveValue('Lessons');
      await capture(page, 'folder' + width);
      await page.getByRole('button', { name: 'Back', exact: true }).click();
      expect(await readTable(page, 'folders')).toHaveLength(0);
      await choose();
      const submit = page.getByRole('button', { name: 'Import 2 files' });
      if (width === 360) await submit.tap();
      else await submit.click();
      await expect(page.getByText('Imported', { exact: true })).toHaveCount(2);
      await expect(page.getByText('Skipped', { exact: true })).toBeVisible();
      const [group] = await readTable<{ id: string }>(page, 'folders');
      expect((await readTable<Pack>(page, 'packs')).map((p) => p.folderId)).toEqual([
        group.id,
        group.id,
      ]);
      await capture(page, 'imported' + width);
    });
    test('future groups and prospective settings remain independent of activity', async ({
      page,
    }) => {
      const f = guidedFixture(23, false);
      await seedPack(page, {
        ...f,
        settings: { ...f.settings, config: { ...f.settings.config, maxRetries: 1 } },
      });
      const before = await readTable(page, 'packLearning');
      await page.goto('/packs/guided-pack/overview');
      await page.getByRole('button', { name: /Group 3/ }).click();
      const members = page.locator('.group-overview .preparation-list button[aria-label^="Edit "]');
      await expect(members).toHaveCount(3);
      await capture(page, 'future' + width);
      await page.getByRole('searchbox', { name: 'Search words' }).fill(f.words[22].japanese);
      await expect(members).toHaveCount(1);
      await members.click();
      await expect(page.locator('.editor-dialog')).toBeVisible();
      expect(await readTable(page, 'packLearning')).toEqual(before);
      expect(await readTable(page, 'sessions')).toEqual([]);
      expect(await readTable(page, 'attempts')).toEqual([]);
      await page.goto('/settings?section=learning');
      const credit = page.getByLabel('Auto-complete · Word building');
      const recheck = page.getByLabel('Recheck if difficult · Word building');
      await expect(credit).toBeChecked();
      await expect(recheck).toBeChecked();
      await credit.click();
      await expect(recheck).toBeDisabled();
      await credit.click();
      await expect(credit).toBeChecked();
      await recheck.click();
      await expect(recheck).toBeChecked();
      await page.reload();
      await expect(recheck).toBeChecked();
      await recheck.evaluate((e) => e.scrollIntoView({ block: 'center' }));
      await capture(page, 'settings' + width);
    });
    test('one guided form correction survives reload and stays assisted in history', async ({
      page,
    }) => {
      const f = examReadyFixture(6, true);
      const word = f.words[0];
      Object.assign(word, { japanese: '急ぐ', reading: 'いそぐ', meanings: ['hurry'] });
      const example = {
        ...f.examples[0],
        japanese: '急いだ。',
        targetSurface: '急いだ',
        contextMeanings: ['hurry'],
        translation: 'I hurried.',
        segments: [
          { text: '急いだ', blank: true, acceptedAnswers: ['急ぐ', '急いだ'] },
          { text: '。', blank: false, acceptedAnswers: [] },
        ],
      };
      const q = registry['sentence-completion'].generate(
        word,
        f.words,
        seeded(2),
        f.settings.config,
        1,
        [example],
      );
      f.examples = [example];
      f.attempts = [];
      f.sessions = [
        {
          id: 'guided-form',
          config: f.settings.config,
          questions: [q],
          seed: 1,
          startedAt: word.createdAt,
          status: 'active',
          index: 0,
          resolved: [],
          hintedQuestionIds: [],
          planned: 1,
        },
      ];
      await seedPack(page, f);
      await page.goto('/practice?session=guided-form');
      const field = page.getByLabel('Your answer');
      const check = page.getByRole('button', { name: 'Check answer', exact: true });
      await field.fill('急ぐ');
      const reveal = page.getByRole('button', { name: 'Reveal answer', exact: true });
      if (width > 600) {
        await reveal.hover();
        await expect(field).toBeFocused();
        const input = (await field.boundingBox())!;
        expect((await reveal.boundingBox())!.y).toBeGreaterThan(input.y + input.height + 4);
      }
      await capture(page, 'focus' + width);
      await check.click();
      const guidance = page.getByText('Correct word, but use the past tense.');
      await expect(guidance).toBeVisible();
      expect(await readTable(page, 'attempts')).toHaveLength(0);
      await page.reload();
      await expect(guidance).toBeVisible();
      await capture(page, 'form' + width);
      await field.fill('いそいだ');
      await check.click();
      await page.getByRole('button', { name: 'Continue', exact: true }).click();
      await page.getByRole('button', { name: 'Exercise history' }).click();
      await expect(page.locator('.history-count')).toHaveText('1 exercise');
      await expect(page.locator('.session-history-row')).toContainText('Correct with assistance');
      expect(await readTable<Attempt>(page, 'attempts')).toMatchObject([
        { hint: true, result: 'correct' },
      ]);
      await capture(page, 'history' + width);
    });
  });
}

test('keyboard focus and multi-file drop preserve per-file selection', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Import', exact: true }).first().click();
  const input = page.getByLabel('Import file', { exact: true });
  await input.focus();
  await expect(page.locator('.upload-zone')).toHaveCSS('outline-width', '2px');
  await page.keyboard.press('Tab');
  await expect(page.getByLabel('Import folder')).toBeFocused();
  const dataTransfer = await page.evaluateHandle(() => {
    const data = new DataTransfer();
    data.items.add(new File(['犬,いぬ,dog'], 'dog.csv'));
    data.items.add(new File(['水,みず,water'], 'water.txt'));
    data.items.add(new File(['犬,いぬ,dog'], 'again.csv'));
    return data;
  });
  await page.locator('.upload-zone').dispatchEvent('drop', { dataTransfer });
  await expect(page.getByText('Duplicate of dog.csv')).toBeVisible();
  await page.getByRole('checkbox', { name: 'water.txt' }).uncheck();
  await page.getByRole('button', { name: 'Import 1 file', exact: true }).click();
  await expect(page.getByText('Skipped', { exact: true })).toHaveCount(2);
  expect((await readTable<Pack>(page, 'packs')).map((p) => p.name)).toEqual(['dog']);
});
