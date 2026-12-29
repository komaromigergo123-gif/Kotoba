import { test, addStarter, confirmDialog, customPractice, expect, type Page } from './fixtures';
import { seedPack } from './exam-fixture';
import { furiganaFixture, settled } from './furigana-fixture';
import { registry, seeded } from '../src/practice/exercises';
import { packContents } from '../src/progression/policy';
import { defaultConfig, type Session } from '../src/domain/models';

// The v0.14.9 review gallery (docs/v0.14.9): opt-in captures of the furigana and Sessions
// completed screens at desktop, tablet and phone widths in both themes.
//   KOTOBA_GALLERY=1 npx playwright test e2e/gallery.spec.ts
const out = 'docs/v0.14.9';
const layouts = [
  { width: 1440, height: 1000, touch: false },
  { width: 820, height: 1180, touch: true },
  { width: 390, height: 844, touch: true },
] as const;

async function capture(page: Page, name: string, width: number) {
  await page.mouse.move(0, 0);
  for (const theme of ['light', 'dark'] as const) {
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
    await page.screenshot({ path: `${out}/${name}-${width}-${theme}.png`, animations: 'disabled' });
  }
}

async function completion(page: Page, word: 'eat' | 'speak') {
  const fixture = furiganaFixture();
  fixture.examples = fixture.examples.filter((e) => e.targetVocabularyId === `synthetic-${word}`);
  await seedPack(page, fixture);
  const setup = await customPractice(page, ['Sentence completion']);
  await setup.getByRole('button', { name: 'Start practice', exact: true }).click();
  await expect(page.locator('.question-prompt.contextual-prompt')).toBeVisible();
}

for (const { width, height, touch } of layouts)
  test.describe(`gallery ${width}`, () => {
    test.skip(!process.env.KOTOBA_GALLERY, 'Opt-in review gallery capture');
    test.use({ viewport: { width, height }, hasTouch: touch, deviceScaleFactor: 2 });

    test('sentence completion and feedback', async ({ page }) => {
      await completion(page, 'eat');
      await settled(page, '.question-prompt');
      await capture(page, 'completion', width);
      await page.getByLabel('Your answer').fill('たべ');
      await page.getByRole('button', { name: 'Check answer', exact: true }).click();
      await settled(page, '.feedback');
      await capture(page, 'feedback', width);
    });

    test('long sentence and its loading state', async ({ page }) => {
      let release!: () => void;
      const held = new Promise<void>((resolve) => (release = resolve));
      await page.context().route(/\/furigana\//, async (route) => {
        await held;
        await route.continue();
      });
      await completion(page, 'speak');
      await expect(page.locator('.question-prompt .sentence-text')).toHaveAttribute(
        'data-furigana',
        'pending',
      );
      await capture(page, 'loading', width);
      release();
      await settled(page, '.question-prompt');
      await capture(page, 'long', width);
    });

    test('introduction example', async ({ page }) => {
      const fixture = furiganaFixture();
      fixture.examples = fixture.examples.slice(0, 1);
      for (const word of fixture.words) {
        word.packIds = word.id === 'synthetic-eat' ? ['synthetic-pack'] : ['synthetic-shared'];
        if (word.id === 'synthetic-eat') word.familiarity = undefined;
      }
      await page.goto('/');
      await page.getByRole('heading', { name: 'Home', exact: true }).waitFor();
      await page.evaluate(
        (f) =>
          new Promise<void>((resolve, reject) => {
            const open = indexedDB.open('kotoba');
            open.onsuccess = () => {
              const tx = open.result.transaction(
                ['words', 'packs', 'examples', 'settings'],
                'readwrite',
              );
              for (const name of ['words', 'packs', 'examples'] as const)
                for (const row of f[name]) tx.objectStore(name).put(row);
              tx.objectStore('settings').put(f.settings);
              tx.oncomplete = () => {
                open.result.close();
                resolve();
              };
              tx.onerror = () => reject(tx.error);
            };
          }),
        fixture,
      );
      await page.goto('/packs/synthetic-pack');
      await page.getByRole('button', { name: 'Start learning' }).first().click();
      await expect(page.locator('.discovery-question')).toBeVisible();
      // On phones Continue is in the persistent footer outside the question.
      await page.getByRole('button', { name: 'Continue', exact: true }).click();
      await settled(page, '.discovery-question');
      await capture(page, 'introduction', width);
    });

    test('official exam sentence completion', async ({ page }) => {
      const fixture = furiganaFixture();
      const words = fixture.words.filter((w) => !w.archived);
      const config = {
        ...defaultConfig,
        adaptive: false,
        exercises: ['sentence-completion' as const],
        count: 1,
        maxRetries: 0,
        mode: 'exam' as const,
        feedbackMode: 'deferred' as const,
      };
      const question = registry['sentence-completion'].generate(
        words.find((w) => w.id === 'synthetic-eat')!,
        words,
        seeded(1),
        config,
        1,
        fixture.examples,
      );
      const session: Session = {
        id: 'official-furigana',
        config,
        seed: 1,
        startedAt: new Date().toISOString(),
        status: 'active',
        index: 0,
        resolved: [],
        hintedQuestionIds: [],
        questions: [question],
        planned: 1,
        officialExam: { packId: 'synthetic-pack', contents: packContents(words, fixture.examples) },
        exam: {
          policy: 'sections-v1',
          sections: [{ exercise: 'sentence-completion', count: 1 }],
          responses: {},
          entered: [0],
        },
      };
      fixture.sessions = [session];
      await seedPack(page, fixture);
      await page.goto('/packs/synthetic-pack/session?session=official-furigana');
      await settled(page, '.question-area[data-deferred] .question-prompt');
      await capture(page, 'exam', width);
    });

    test('Home Today summary and Statistics summary', async ({ page }) => {
      await addStarter(page);
      await customPractice(page, ['Type the meaning'], { count: 3 });
      await page.getByRole('button', { name: 'Start practice', exact: true }).click();
      await page.getByLabel('Your answer').fill('not the meaning');
      await page.getByRole('button', { name: 'Check answer', exact: true }).click();
      await page.getByRole('button', { name: 'Finish session', exact: true }).click();
      await confirmDialog(page, 'Finish session');
      await expect(page.getByRole('heading', { name: 'Session results' })).toBeVisible();
      await page.goto('/');
      await expect(page.locator('.today-panel strong').last()).toHaveText('1');
      await capture(page, 'today', width);
      await page.goto('/statistics');
      await expect(page.locator('.statistics-summary')).toContainText('1 today');
      await capture(page, 'statistics', width);
    });
  });
