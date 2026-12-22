// Application-wide UI inventory: screenshots and layout metrics of every route, dialog,
// exercise state and result screen, on phones and desktop in both themes.
// Run through `node scripts/inspect-browser.mjs` (see docs/visual-baseline/README.md).
// Synthetic, isolated profiles only; audio is mocked by the shared fixtures.
import {
  test,
  expect,
  addStarter,
  restrictExercises,
  seedPracticeExam,
  type Page,
  type Locator,
} from '../fixtures';
import { refinementFixture } from '../refinement-fixture';
import { examReadyFixture, openExamQuestion, rows, seedPack } from '../exam-fixture';
import { registry, exercises, seeded } from '../../src/practice/exercises';
import type { ExerciseId, Session } from '../../src/domain/models';
import { Recorder, devices, type Device } from './audit';

const themes = ['dark', 'light'] as const;
const sections = ['appearance', 'learning', 'audio', 'keyboard', 'data', 'account', 'app'];
const long = 'A long authored meaning ' + 'vocabulary'.repeat(35);

test.describe.configure({ mode: 'parallel' });
// Deterministic word selection, so repeated captures of the same build compare pixel for pixel.
test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => {
    let seed = 1;
    Math.random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  });
});

/** Waits briefly for an optional element; false when it does not appear. */
const shown = (locator: Locator, timeout = 3000) =>
  locator
    .first()
    .waitFor({ timeout })
    .then(
      () => true,
      () => false,
    );
async function settled(page: Page) {
  await page.getByText('Opening page…').waitFor({ state: 'detached' });
  await page.locator('main h1, main h2, .question-area, .practice-active').first().waitFor();
}
async function setTheme(page: Page, theme: 'dark' | 'light') {
  await page.goto('/settings?section=appearance');
  await page.getByLabel('Theme', { exact: true }).selectOption(theme);
  await page.locator(`html[data-theme=${theme}]`).waitFor({ state: 'attached' });
}
/** Accepts the confirmation of an action, native or themed. */
/** Runs an action that asks for confirmation and accepts the themed confirmation. */
async function confirmAction(page: Page, action: () => Promise<void>) {
  await action();
  const confirmation = page.locator('.confirm-dialog');
  if (await shown(confirmation, 5000))
    await confirmation.locator('.dialog-actions > .btn').last().click();
}
/** Opens a dialog from its trigger, audits it and closes it with Escape. */
async function dialog(page: Page, rec: Recorder, name: string, trigger: Locator) {
  if (!rec.wants(`dialog-${name}`)) return;
  if (!(await shown(trigger))) {
    rec.missing.push(`dialog-${name}`);
    return;
  }
  await trigger.first().click();
  const open = page.getByRole('dialog').last();
  if (!(await shown(open, 5000))) {
    rec.missing.push(`dialog-${name}`);
    return;
  }
  await rec.audit(page, `dialog-${name}`, { fullPage: false });
  await page.keyboard.press('Escape');
  await open.waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
}

async function install(page: Page, fixture: ReturnType<typeof refinementFixture>) {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
  await page.evaluate(
    (f) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('kotoba');
        request.onsuccess = () => {
          const database = request.result;
          const names = ['words', 'packs', 'sessions', 'attempts', 'examples', 'settings'] as const;
          const tx = database.transaction([...names], 'readwrite');
          for (const name of names) {
            tx.objectStore(name).clear();
            const rows = name === 'settings' ? [f.settings] : f[name];
            for (const row of rows) tx.objectStore(name).put(row);
          }
          tx.oncomplete = () => {
            database.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    fixture,
  );
}

/** Seeds one active single-question session of an exercise and opens it. */
async function seedExercise(
  page: Page,
  id: ExerciseId,
  theme: 'dark' | 'light',
  variant: 'ordinary' | 'long' = 'ordinary',
) {
  const f = refinementFixture();
  f.settings.theme = theme;
  if (variant === 'long') {
    f.words[0].meanings = [long];
    f.words[2].meanings = [long];
    f.examples[0].translation = 'I eat a very long loaf of freshly baked bread every morning.';
  }
  const exercise = registry[id];
  const target = id.startsWith('sentence') || id === 'context-meaning' ? f.words[2] : f.words[0];
  const q = exercise.generate(target, f.words, seeded(42), f.settings.config, 6, f.examples);
  const session: Session = {
    id: 'inventory',
    config: { ...f.settings.config, exercises: [id], adaptive: false, maxRetries: 0 },
    questions: [q],
    seed: 42,
    startedAt: target.createdAt,
    status: 'active',
    index: 0,
    resolved: [],
    hintedQuestionIds: [],
    planned: q.targets.length,
  };
  f.sessions = [...f.sessions, session];
  await install(page, f);
  await page.goto('/practice?session=inventory');
  await page.locator('.question-area').waitFor();
  return q;
}

for (const device of Object.keys(devices) as Device[])
  for (const theme of themes) {
    test.describe(`${device} ${theme}`, () => {
      test.use(devices[device]);
      // Short-phone light adds the examination and difficult-practice screens under review.
      test.beforeEach(({}, info) => {
        test.skip(device === 'short' && theme === 'light' && info.title !== 'official final exam');
      });
      let rec: Recorder;
      test.afterEach(() => rec?.save());

      test('routes', async ({ page }, info) => {
        test.skip(device === 'short');
        rec = new Recorder(`${device}-${theme}-routes`, device, theme);
        rec.watch(page);
        await page.goto('/');
        if (theme === 'light') await setTheme(page, theme);
        await page.goto('/');
        await settled(page);
        await rec.audit(page, 'home-empty');
        await page.goto('/statistics');
        await settled(page);
        await rec.audit(page, 'statistics-empty');
        await addStarter(page);
        for (const route of [
          '',
          'practice',
          'vocabulary',
          'packs',
          'packs/folders',
          'statistics',
        ]) {
          await page.goto(`/${route}`);
          await settled(page);
          await rec.audit(page, route.replace('/', '-') || 'home');
        }
        await page.goto('/vocabulary');
        await page.getByLabel('Search vocabulary').fill('zzzz-no-match');
        await rec.audit(page, 'vocabulary-no-match');
        for (const section of sections) {
          // Phones have no Keyboard settings (v0.17.0).
          if (section === 'keyboard' && device !== 'desktop') continue;
          await page.goto(`/settings?section=${section}`);
          await settled(page);
          await page.getByText('Checking for updates…').waitFor({ state: 'detached' });
          await rec.audit(page, `settings-${section}`);
        }
        await page.goto('/packs/folders');
        await page.locator('.pack-card').first().waitFor();
        await page.getByRole('link', { name: 'Overview', exact: true }).first().click();
        await settled(page);
        await rec.audit(page, 'pack-overview');
        info.annotations.push({ type: 'screens', description: String(rec.entries.length) });
      });

      test('daily study indicator', async ({ page }) => {
        rec = new Recorder(`${device}-${theme}-daily-study`, device, theme);
        const phone = device !== 'desktop';
        rec.watch(page);
        await addStarter(page);
        await setTheme(page, theme);
        /** Raw ledger and settings writes, then a reload so the app reads them. */
        const write = (minutes: number, dailyGoal?: { enabled: boolean; minutes: number }) =>
          page.evaluate(
            ({ minutes, dailyGoal }) =>
              new Promise<void>((resolve) => {
                const open = indexedDB.open('kotoba');
                open.onsuccess = () => {
                  const tx = open.result.transaction(['studyTime', 'settings'], 'readwrite');
                  const d = new Date();
                  const pad = (n: number) => String(n).padStart(2, '0');
                  tx.objectStore('studyTime').clear();
                  if (minutes)
                    tx.objectStore('studyTime').put({
                      id: crypto.randomUUID(),
                      day: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
                      exercise: 'matching',
                      durationMs: minutes * 60_000 + 12_000,
                    });
                  const settings = tx.objectStore('settings');
                  const get = settings.get('user');
                  get.onsuccess = () => settings.put({ ...get.result, dailyGoal });
                  tx.oncomplete = () => {
                    open.result.close();
                    resolve();
                  };
                };
              }),
            { minutes, dailyGoal },
          );
        for (const [name, minutes, goal] of [
          ['zero', 0, undefined],
          ['partial', 14, undefined],
          ['reached', 20, undefined],
          ['exceeded', 34, undefined],
          ['disabled', 34, { enabled: false, minutes: 20 }],
        ] as const) {
          await write(minutes, goal);
          // Phones have no indicator (v0.14.10): Statistics' Today shows the same states.
          await page.goto(phone ? '/statistics' : '/');
          await settled(page);
          await page.locator(phone ? '.today-statistics' : '.study-indicator').waitFor();
          await rec.audit(page, `daily-study-${name}`, { fullPage: false });
        }
        await write(14);
        await page.goto(phone ? '/statistics' : '/packs');
        await settled(page);
        await dialog(
          page,
          rec,
          'daily-goal',
          phone
            ? page.locator('.today-statistics').getByRole('button', { name: 'Edit goal' })
            : page.locator('.study-indicator'),
        );
      });

      test('dialogs', async ({ page }) => {
        rec = new Recorder(`${device}-${theme}-dialogs`, device, theme);
        rec.watch(page);
        await addStarter(page);
        await setTheme(page, theme);
        const button = (name: string | RegExp) =>
          page.getByRole('button', { name, exact: typeof name === 'string' });
        await page.goto('/vocabulary');
        await settled(page);
        await dialog(page, rec, 'add-word', button('Add word'));
        await dialog(page, rec, 'vocabulary-details', page.locator('.word-link'));
        await dialog(page, rec, 'export-vocabulary', button('Export'));
        if (device !== 'desktop') await dialog(page, rec, 'vocabulary-filters', button('Filters'));
        await dialog(page, rec, 'manage-tags', button('Manage tags'));
        await page.locator('.vocab-select input').first().check();
        await dialog(page, rec, 'bulk-tags', button('Edit tags'));
        // v0.17.0 (76): the less common bulk actions are grouped under More actions.
        await dialog(page, rec, 'bulk-add-to-pack', button('Add to pack'));
        await dialog(page, rec, 'bulk-more', button('More actions'));
        await button('More actions').click();
        await dialog(page, rec, 'confirm-archive-selected', button(/^Archive selected/));
        await button('More actions').click();
        await dialog(page, rec, 'confirm-delete-selected', button(/^Permanently delete selected/));
        await page.goto('/packs/folders');
        await page.locator('.pack-card').first().waitFor();
        await dialog(page, rec, 'create-pack', button('New pack'));
        await dialog(page, rec, 'import-pack', button('Import'));
        await dialog(page, rec, 'pack-actions', page.getByRole('button', { name: /^Manage / }));
        await page.goto('/packs');
        await settled(page);
        await dialog(page, rec, 'create-folder', button('New folder'));
        for (const activity of ['custom', 'difficult', 'review', 'preferences']) {
          await page.goto(`/practice?activity=${activity}`);
          const open = page.getByRole('dialog');
          if (!(await shown(open, 5000))) {
            rec.missing.push(`dialog-setup-${activity}`);
            continue;
          }
          await rec.audit(page, `dialog-setup-${activity}`, { fullPage: false });
          if (activity === 'review') {
            const choose = open.getByRole('button', { name: 'Start review' });
            if (await shown(choose, 1000)) {
              await choose.click();
              await page.getByRole('dialog', { name: 'Quick familiarization' }).waitFor();
              await rec.audit(page, 'dialog-familiarization', { fullPage: false });
            }
          }
        }
        await page.goto('/packs/folders');
        await page.getByRole('link', { name: 'Overview', exact: true }).first().click();
        await settled(page);
        // v0.16.0: Manage pack and its Pack settings (v0.16.1) replace the readiness dialogs.
        await dialog(page, rec, 'manage-pack', page.getByRole('button', { name: /^Manage / }));
        await page.getByRole('button', { name: /^Manage / }).click();
        await dialog(page, rec, 'pack-settings', button('Pack settings'));
        await page.goto('/settings?section=data');
        await settled(page);
        await dialog(page, rec, 'delete-all', button('Reset Kotoba'));
        await page.goto('/vocabulary');
        await settled(page);
        await dialog(page, rec, 'import-vocabulary', button('Import'));
        // The import format help sits in Vocabulary → Import since v0.15.0 (PA-20).
        await button('Import').first().click();
        await page.getByRole('dialog').first().waitFor();
        await dialog(page, rec, 'import-format', button('Import format'));
        await page.keyboard.press('Escape');
      });

      test('exercises', async ({ page }) => {
        rec = new Recorder(`${device}-${theme}-exercises`, device, theme);
        rec.watch(page);
        const ids = [
          ...exercises.map((e) => e.id),
          'en-ja-type',
          'context-meaning',
        ] as ExerciseId[];
        const legacy = (id: string) =>
          ['en-ja-type', 'context-meaning'].includes(id) ? '-legacy' : '';
        for (const id of ids) {
          const name = `exercise-${id}${legacy(id)}`;
          if (!rec.wants(name)) continue;
          const q = await seedExercise(page, id, theme);
          await rec.audit(page, `${name}-question`);
          const input = page.getByLabel('Your answer');
          const typed = await shown(input, 1000);
          if (typed && device !== 'desktop') {
            // Simulated on-screen keyboard: the visual viewport shrinks while the field has focus.
            await input.focus();
            const { width, height } = devices[device].viewport;
            await page.setViewportSize({ width, height: Math.round(height * 0.55) });
            await rec.audit(page, `${name}-keyboard`, { fullPage: false });
            await page.setViewportSize({ width, height });
          }
          if (id === 'matching') {
            await page.locator('.japanese-card').first().click();
            await rec.audit(page, `${name}-selected`);
          } else if (id === 'mental') {
            await page
              .getByRole('button', { name: /^(Check answer|Reveal|Show answer)/ })
              .first()
              .click();
            await page.locator('.recall-ratings').waitFor();
            await rec.audit(page, `${name}-ratings`);
          } else if (id === 'word-building') {
            await page.locator('.word-building-tiles button, .word-building-tile').first().click();
            await rec.audit(page, `${name}-selected`);
          } else if (typed) {
            await input.fill('zzz');
            await input.press('Enter');
            await page.locator('.feedback').waitFor();
            await rec.audit(page, `${name}-incorrect`);
            await seedExercise(page, id, theme);
            await page.getByLabel('Your answer').fill(q.expected[0]);
            await page.getByLabel('Your answer').press('Enter');
            await page.locator('.feedback').waitFor();
            await rec.audit(page, `${name}-correct`);
          } else if (q.choices.length) {
            const wrong = q.choices.find(
              (c) => !q.expected.includes(c.label) && !q.targets.some((t) => t.id === c.id),
            );
            const cards = page.locator('.answer-card');
            if (wrong) {
              await cards.filter({ hasText: wrong.label }).first().click();
              await page.locator('.feedback').waitFor();
              await rec.audit(page, `${name}-incorrect`);
              await seedExercise(page, id, theme);
            }
          }
          if (!['mental', 'introduction'].includes(registry[id].render)) {
            await seedExercise(page, id, theme);
            const reveal = page.getByRole('button', { name: /^Reveal answer/ });
            if (await shown(reveal, 1000)) {
              await reveal.click();
              await page.locator('.feedback').waitFor();
              await rec.audit(page, `${name}-revealed`);
            }
          }
        }
        // Long vocabulary, sentences and translations.
        for (const id of [
          'ja-en-choice',
          'ja-en-type',
          'sentence-completion',
          'matching',
        ] as ExerciseId[]) {
          if (!rec.wants(`exercise-${id}-long`)) continue;
          await seedExercise(page, id, theme, 'long');
          await rec.audit(page, `exercise-${id}-long-question`);
          const reveal = page.getByRole('button', { name: /^Reveal answer/ });
          if (await shown(reveal, 1000)) {
            await reveal.click();
            await page.locator('.feedback').waitFor();
            await rec.audit(page, `exercise-${id}-long-revealed`);
          }
        }
        // Feedback dialogs, session options and session results.
        if (rec.wants('results') || rec.wants('dialog-')) {
          await seedExercise(page, 'ja-en-type', theme);
          await page.getByLabel('Your answer').fill('zzz');
          await page.getByLabel('Your answer').press('Enter');
          await page.locator('.feedback').waitFor();
          await dialog(
            page,
            rec,
            'edit-vocabulary',
            page.getByRole('button', { name: 'Edit word' }),
          );
          await seedExercise(page, 'ja-en-type', theme);
          if (device !== 'desktop')
            await dialog(
              page,
              rec,
              'confirm-finish-session',
              page.locator('button.mobile-finish-session'),
            );
          await page.getByLabel('Your answer').fill('zzz');
          await page.getByLabel('Your answer').press('Enter');
          await page.getByRole('button', { name: /^Continue/ }).click();
          await page
            .getByRole('heading', { name: /results/i })
            .first()
            .waitFor();
          await rec.audit(page, 'results');
        }
      });

      // v0.14.5 (audit T6): the sectioned official final exam of v0.14.4.
      test('official final exam', async ({ page }) => {
        rec = new Recorder(`${device}-${theme}-official-exam`, device, theme);
        rec.watch(page);
        const fixture = examReadyFixture(12, true);
        fixture.words[0].manuallyDifficult = true;
        fixture.settings.config.exercises = ['ja-en-type'];
        await seedPack(page, fixture);
        await setTheme(page, theme);
        await page.goto('/packs/synthetic-pack/exam');
        await expect(page.getByRole('button', { name: 'Begin exam' })).toBeEnabled();
        await rec.audit(page, 'official-exam-entrance');
        await page.getByRole('button', { name: 'Begin exam' }).click();
        await page.locator('.question-area[data-exercise]').waitFor();
        await rec.audit(page, 'official-exam-question');
        await page.getByRole('button', { name: 'All questions', exact: true }).click();
        await rec.audit(page, 'official-exam-all-questions');
        await page.getByRole('button', { name: 'Fewer questions', exact: true }).click();
        const exam = (await rows<Session>(page, 'sessions')).find(
          ({ status }) => status === 'active',
        )!;
        let index = 0;
        for (const section of exam.exam!.sections) {
          await openExamQuestion(page, index);
          if (section.exercise === 'word-building') {
            const tiles = page.getByRole('group', { name: 'Character tiles' }).getByRole('button');
            await tiles.nth(0).click();
            await tiles.nth(1).click();
          }
          await rec.audit(page, `official-exam-${section.exercise}`);
          if (section.exercise === 'word-building')
            await page.getByRole('button', { name: 'Clear answer', exact: true }).click();
          index += section.count;
        }
        await openExamQuestion(page, 0);
        const input = page.getByRole('textbox', { name: 'Your answer' });
        if (device !== 'desktop') {
          const viewport = devices[device].viewport;
          await input.focus();
          await page.setViewportSize({ width: viewport.width, height: 370 });
          await expect(page.locator('.exam-session')).toHaveAttribute('data-keyboard-open', 'true');
          await rec.audit(page, 'official-exam-keyboard', { fullPage: false });
          await page.setViewportSize(viewport);
          await input.blur();
        }
        await input.fill('Synthetic incorrect answer');
        await page.getByRole('button', { name: 'Submit exam', exact: true }).first().click();
        const submit = page.getByRole('dialog', { name: 'Submit exam?' });
        await submit.waitFor();
        await rec.audit(page, 'official-exam-submit');
        await submit.locator('.dialog-actions > .btn').last().click();
        await page.getByRole('heading', { name: 'Submitted incomplete', exact: true }).waitFor();
        await settled(page);
        await rec.audit(page, 'official-exam-results');
        await page.goto('/packs/synthetic-pack/overview?tab=exams');
        await page.locator('.exam-history-entry').first().waitFor();
        await rec.audit(page, 'official-exam-history');
        await page.locator('.exam-history-entry').first().click();
        await page.getByRole('heading', { name: 'Final exam results' }).waitFor();
        await rec.audit(page, 'official-exam-historical-results');
        await page.goto('/practice?activity=difficult');
        await restrictExercises(page.getByRole('dialog'), ['Type the meaning']);
        await page.getByRole('dialog').getByRole('button', { name: 'Start practice' }).click();
        await page.getByRole('textbox', { name: 'Your answer' }).fill(fixture.words[0].meanings[0]);
        await page.getByRole('button', { name: 'Check answer', exact: true }).click();
        await confirmAction(page, () =>
          page.getByRole('button', { name: 'Finish session' }).click(),
        );
        await page.getByRole('heading', { name: 'Session results' }).waitFor();
        await rec.audit(page, 'difficult-practice-results');
      });

      test('exam and guided', async ({ page }) => {
        rec = new Recorder(`${device}-${theme}-exam`, device, theme);
        rec.watch(page);
        await addStarter(page);
        await setTheme(page, theme);
        // An earlier Practice exam (PA-17: the activity is removed, saved ones still resume).
        await seedPracticeExam(page, ['Type the meaning'], { count: 2, feedback: 'deferred' });
        await page.locator('.question-area').waitFor();
        await rec.audit(page, 'exam-question');
        for (let i = 0; i < 2; i++) {
          await page.getByRole('button', { name: /^Skip/ }).click();
          await page.waitForTimeout(300);
        }
        await page.getByRole('heading', { name: /Exam/ }).first().waitFor();
        await settled(page);
        await rec.audit(page, 'exam-results');
        await dialog(
          page,
          rec,
          'exam-all-answers',
          page.getByRole('button', { name: 'Review all answers' }),
        );
        await dialog(
          page,
          rec,
          'exam-previous',
          page.getByRole('button', { name: 'Previous exam results' }),
        );
        // Guided introduction of the first starter pack.
        await page.goto('/packs/folders');
        await page.locator('.pack-card .pack-main-actions .btn-primary').first().click();
        await page.locator('.practice-active, .question-area').first().waitFor();
        await rec.audit(page, 'guided-activity');
        const advance = page.getByRole('button', { name: /^Continue/ }).first();
        if (await advance.count()) {
          await advance.click();
          await rec.audit(page, 'guided-next');
        }
        // Answer the remaining introductions to reach the final rating row.
        for (let i = 0; i < 20; i++) {
          const final = page.locator('.final-introduction-note');
          if (await shown(final, 1000)) break;
          const next = page.getByRole('button', { name: /^Continue/ }).first();
          const rating = page.locator('.recall-ratings .btn').first();
          if (await shown(next, 1000)) await next.click();
          else if (await shown(rating, 1000)) await rating.click();
          await page.waitForTimeout(150);
        }
        if (
          await page
            .locator('.final-introduction-note')
            .isVisible()
            .catch(() => false)
        )
          await rec.audit(page, 'guided-final-introduction');
        else rec.missing.push('guided-final-introduction');
        await confirmAction(page, async () => {
          if (device === 'desktop')
            await page
              .locator('.exercise-header')
              .getByRole('button', { name: 'Finish session' })
              .click();
          else await page.locator('button.mobile-finish-session').click();
        });
        await page.waitForURL(/packs\//);
        await settled(page);
        await rec.audit(page, 'guided-after-finish');
        await page.goto('/packs/folders');
        await page.getByRole('link', { name: 'Overview', exact: true }).first().click();
        await settled(page);
        // v0.16.0: Overview's tabs replace the group and exam history dialogs.
        for (const tab of ['difficult', 'exams']) {
          await page.getByRole('tab', { name: new RegExp(`^${tab}`, 'i') }).click();
          await rec.audit(page, `pack-overview-${tab}`);
        }
      });
    });
  }
