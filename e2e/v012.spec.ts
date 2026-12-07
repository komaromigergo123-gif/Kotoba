import { test, expect, type Page, type TestInfo } from './fixtures';
import { guidedFixture } from '../src/guided/fixture';
import { guidedPreferencesSchema, type PackLearning } from '../src/guided/models';
import { localDay } from '../src/study/ledger';

const packId = 'guided-pack';
const fixture = guidedFixture(15);
const selected = fixture.words.slice(0, 5);
const journey: PackLearning = {
  packId,
  version: 1,
  preferences: guidedPreferencesSchema.parse({ groupSize: 5 }),
  completedCollection: false,
  packDeleted: false,
  deletedVocabularyIds: [],
  groups: [
    {
      id: 'group-one',
      wordIds: selected.map((word) => word.id),
      introduced: Object.fromEntries(selected.map((word) => [word.id, { source: 'shared' }])),
      phase: 'complete',
      checkSkipped: true,
      finishedEarly: false,
      sessionIds: [],
    },
  ],
};

async function put(page: Page, tables: Record<string, unknown[]>) {
  await page.evaluate(
    (tables) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('kotoba');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const connection = request.result;
          const tx = connection.transaction(Object.keys(tables), 'readwrite');
          for (const [table, rows] of Object.entries(tables))
            for (const row of rows) tx.objectStore(table).put(row);
          tx.oncomplete = () => {
            connection.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    tables,
  );
}

async function shot(page: Page, info: TestInfo, name: string) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    page.viewportSize()!.width,
  );
  await page.screenshot({
    path: info.outputPath(name + '.png'),
    animations: 'disabled',
    fullPage: false,
  });
}

for (const mobile of [false, true]) {
  test.describe(mobile ? 'touch viewport' : 'desktop viewport', () => {
    test.use({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 },
      isMobile: mobile,
      hasTouch: mobile,
    });
    test('redesigned routes, tag management, read-only overview and central continuation', async ({
      page,
    }, info) => {
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto('/');
      await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
      await put(page, {
        words: fixture.words,
        packs: fixture.packs,
        sessions: fixture.sessions,
        attempts: fixture.attempts,
        examples: fixture.examples,
        settings: [fixture.settings],
        packLearning: [journey],
        studyTime: [
          {
            id: '2bb3edd8-3385-4db4-bf05-cfb0a794a177',
            day: localDay(Date.now()),
            exercise: 'introduction',
            packId,
            groupId: 'group-one',
            durationMs: 234000,
          },
        ],
      });
      await page.reload();
      await expect(page.getByRole('heading', { name: 'Synthetic 15-word pack' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Practice', exact: true })).toBeVisible();
      const duration = page.locator('.today-panel .summary-metric strong').first();
      await expect(duration).toHaveText('3m 54s');
      const minutes = (await duration.locator('span').boundingBox())!;
      const seconds = (await duration.locator('small').boundingBox())!;
      expect(seconds.x).toBeGreaterThan(minutes.x + minutes.width);
      await shot(page, info, 'home');
      await page.getByRole('link', { name: 'Practice', exact: true }).click();
      await expect(page.getByText('Matching pairs · All vocabulary · 7 questions')).toBeVisible();
      await shot(page, info, 'practice');
      await page.getByRole('button', { name: 'Preferences', exact: true }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await shot(page, info, 'practice-setup');
      await page.getByRole('button', { name: 'Cancel' }).click();
      await page.getByRole('link', { name: 'Vocabulary', exact: true }).click();
      await expect(page.getByRole('textbox', { name: 'Search vocabulary' })).toBeVisible();
      await expect(page.getByLabel('Filter part of speech')).toHaveCount(0);
      await shot(page, info, 'vocabulary');
      if (mobile) {
        await page.getByRole('button', { name: 'Filters', exact: true }).click();
        await shot(page, info, 'vocabulary-filters');
        await page.getByRole('button', { name: 'Done' }).click();
      }
      await page.getByRole('button', { name: 'Edit 水', exact: true }).click();
      const editor = page.getByRole('dialog');
      const picker = editor.getByRole('combobox', { name: 'Tags' });
      await picker.fill('ゲーム');
      await shot(page, info, 'word-editor');
      await picker.press('ArrowDown');
      await picker.press('Enter');
      await editor.getByRole('button', { name: 'Save word' }).click();
      await expect(editor).toHaveCount(0);
      await page.getByRole('button', { name: 'Manage tags' }).click();
      const manager = page.getByRole('dialog', { name: 'Manage tags' });
      await expect(manager.getByText('ゲーム', { exact: true })).toBeVisible();
      await shot(page, info, 'manage-tags');
      await manager.getByRole('button', { name: 'Rename ゲーム' }).click();
      await manager.getByLabel('New name').fill('冒険');
      await manager.getByRole('button', { name: 'Rename tag' }).click();
      await expect(manager.getByText('冒険', { exact: true })).toBeVisible();
      await manager.getByRole('button', { name: 'Close' }).click();
      await page.getByRole('checkbox', { name: 'Select 水', exact: true }).check();
      await page.getByRole('button', { name: 'Edit tags' }).click();
      await page.getByRole('combobox', { name: 'Tags' }).fill('復習');
      await page.getByRole('combobox', { name: 'Tags' }).press('Enter');
      await page.getByRole('button', { name: 'Add tags', exact: true }).click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(page.locator('.tag-chip').getByText('復習', { exact: true })).toBeVisible();
      await page.getByRole('link', { name: 'Statistics', exact: true }).click();
      await expect(page.getByRole('heading', { name: 'Accuracy by exercise' })).toBeVisible();
      await shot(page, info, 'statistics');
      await page.getByRole('link', { name: 'Settings', exact: true }).click();
      await expect(page.getByLabel('Theme')).toBeVisible();
      await shot(page, info, 'settings');
      await page.getByLabel('Theme').selectOption('light');
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
      await shot(page, info, 'settings-light');
      await page.getByLabel('Theme').selectOption('dark');
      await page.goto('/packs/' + packId + '/overview');
      await expect(page.getByRole('heading', { name: 'Vocabulary groups' })).toBeVisible();
      await expect(
        page.getByRole('progressbar', { name: 'Next group unlock', exact: true }),
      ).toBeVisible();
      await shot(page, info, 'overview-practice');
      await page.getByRole('button', { name: 'View words', exact: true }).click();
      const group = page.getByRole('dialog', { name: 'Group 1 vocabulary' });
      await expect(group.getByText('Introduction complete', { exact: false })).toBeVisible();
      await expect(group.getByRole('progressbar')).toHaveCount(6);
      await shot(page, info, 'group-vocabulary');
      await page.keyboard.press('Escape');
      await expect(page.getByRole('button', { name: 'View words', exact: true })).toBeFocused();
      await page.getByRole('button', { name: 'Word preparation', exact: true }).click();
      const wordPreparation = page.getByRole('dialog', { name: 'Word preparation' });
      await expect(
        wordPreparation.getByRole('progressbar', { name: 'Exam preparation', exact: true }),
      ).toBeVisible();
      await expect(
        wordPreparation.locator('.preparation-list').getByRole('progressbar'),
      ).toHaveCount(15);
      await shot(page, info, 'word-preparation');
      await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
      await page.getByRole('button', { name: 'Practice', exact: true }).click();
      await expect(page.getByRole('button', { name: 'Save & exit', exact: true })).toBeVisible();
      await shot(page, info, 'active-exercise');
      page.once('dialog', (confirmation) => confirmation.accept());
      if (!mobile) await page.getByRole('button', { name: 'Session options', exact: true }).click();
      await page.getByRole('button', { name: 'Finish session', exact: true }).click();
      await expect(page.getByRole('heading', { name: 'Session results' })).toBeVisible();
      await page.getByRole('link', { name: 'Return to pack' }).click();
      await expect(page.getByRole('button', { name: 'Practice', exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Resume practice', exact: true })).toHaveCount(
        0,
      );
      await page.goBack();
      if (mobile) {
        const accuracy = page
          .locator('.results-metrics > div')
          .first()
          .getByText('Accuracy', { exact: true });
        expect((await accuracy.boundingBox())!.height).toBeLessThan(26);
      }
      await shot(page, info, 'results');
      await put(page, {
        packLearning: [{ ...journey, groups: [{ ...journey.groups[0], nextGroupUnlocked: true }] }],
      });
      await page.reload();
      await expect(
        page.getByRole('button', { name: 'Learn new words', exact: true }),
      ).toBeVisible();
      await shot(page, info, 'results-introduce');
      await page.getByRole('button', { name: 'Learn new words', exact: true }).click();
      await expect(page.getByRole('heading', { name: 'Group 2', exact: true })).toBeVisible();
      expect(errors).toEqual([]);
    });
  });
}
