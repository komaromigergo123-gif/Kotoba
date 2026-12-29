import type { Attempt, Session } from '../src/domain/models';
import { examReadyFixture, rows, seedPack, uncoverExam } from './exam-fixture';
import {
  confirmDialog,
  customPractice,
  expect,
  restrictExercises,
  test,
  type Page,
  type TestInfo,
} from './fixtures';

// v0.17.0 (issue #22), practice, progress and exams. Synthetic libraries in fresh profiles only;
// touch, visibility and composition are emulated in Chromium.

const packId = 'synthetic-pack';
const active = async (page: Page) =>
  (await rows<Session>(page, 'sessions')).find((s) => s.status === 'active')!;
const attempts = (page: Page) => rows<Attempt>(page, 'attempts');
/** The fixture's words without history, one pack, practiced with one exercise. */
async function library(page: Page, words = 12, difficult = 0) {
  const data = examReadyFixture(words);
  data.attempts = [];
  data.sessions = [];
  data.words.forEach((word, i) => (word.manuallyDifficult = i < difficult || undefined));
  await seedPack(page, data);
  return data;
}
async function practice(page: Page, exercise: string, count = 4) {
  const setup = await customPractice(page, [exercise], { count });
  await setup.getByRole('button', { name: 'Start practice', exact: true }).click();
  await expect(page.locator('.question-area')).toBeVisible();
}
/** Emulates the page going into the background and returning. */
async function visibility(page: Page, state: 'hidden' | 'visible') {
  await page.evaluate((value) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value });
    Object.defineProperty(document, 'hidden', { configurable: true, value: value === 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  }, state);
}
async function shot(page: Page, info: TestInfo, name: string) {
  for (const theme of ['dark', 'light'] as const) {
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
    await page.screenshot({
      path: info.outputPath(`${name}-${theme}.png`),
      animations: 'disabled',
    });
  }
  await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'));
}
const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

test('a repeated Enter or Space after Continue never reveals the next question (75B)', async ({
  page,
}) => {
  await library(page);
  await practice(page, 'Japanese → English', 5);
  const feedback = page.locator('.feedback');
  for (const key of ['Enter', 'Space']) {
    await page.locator('.answer-card').first().click();
    await expect(feedback).toBeVisible();
    const index = (await active(page)).index;
    // The learner's Continue, then the same key again 180 ms later.
    await page.keyboard.press(key);
    await expect.poll(async () => (await active(page)).index).toBe(index + 1);
    await page.waitForTimeout(180);
    await page.keyboard.press(key);
    await page.waitForTimeout(150);
    await expect(feedback).toHaveCount(0);
  }
  // A key held across the transition repeats nothing either.
  await page.keyboard.down('Enter');
  await page.waitForTimeout(100);
  for (let i = 0; i < 4; i++) await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  const answered = (await attempts(page)).length;
  // The binding itself is unchanged: R at once, and Enter once the question has settled.
  if (!(await feedback.count())) {
    await page.waitForTimeout(450);
    await page.keyboard.press('Enter');
  }
  await expect(feedback).toContainText('Answer revealed');
  expect((await attempts(page)).length).toBeGreaterThanOrEqual(answered);
  await page.waitForTimeout(450);
  await page.keyboard.press('Enter');
  await expect(feedback).toHaveCount(0);
  await page.keyboard.press('r');
  await expect(feedback).toContainText('Answer revealed');
});

test('typing keeps its answer keys: a quick Enter checks once and composition is never submitted', async ({
  page,
}) => {
  await library(page);
  await practice(page, 'Type the reading', 3);
  const input = page.getByLabel('Your answer');
  await input.fill('みず');
  // Enter that confirms a Japanese candidate belongs to the input method.
  await input.evaluate((node) => {
    node.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    node.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        code: 'Enter',
        bubbles: true,
        cancelable: true,
        isComposing: true,
      }),
    );
  });
  await page.waitForTimeout(200);
  expect(await attempts(page)).toHaveLength(0);
  await input.evaluate((node) =>
    node.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: 'みず' })),
  );
  await input.press('Enter');
  await expect(page.locator('.feedback')).toBeVisible();
  expect(await attempts(page)).toHaveLength(1);
  // The next question accepts a fast typed answer without waiting.
  await page.keyboard.press('Enter');
  await expect(page.locator('.feedback')).toHaveCount(0);
  await input.fill('みず');
  await input.press('Enter');
  await expect(page.locator('.feedback')).toBeVisible();
  expect(await attempts(page)).toHaveLength(2);
});

test('an exam in the background is covered and paused until Resume (24A)', async ({
  page,
}, info) => {
  await seedPack(page, examReadyFixture(12));
  await page.goto(`/packs/${packId}/exam`);
  await page.getByRole('button', { name: 'Begin exam' }).click();
  await page.getByLabel('Your answer').fill('kept answer');
  const prompt = await page.locator('.question-prompt').innerText();
  await visibility(page, 'hidden');
  const cover = page.locator('.exam-cover');
  await expect(cover).toBeVisible();
  await expect.poll(async () => (await active(page)).exam!.timing!.state).toBe('paused');
  await visibility(page, 'visible');
  // Returning is not resuming: nothing of the question, its answer or the navigator is reachable.
  await expect(cover).toBeVisible();
  await expect(page.locator('.question-prompt')).toBeHidden();
  await expect(page.getByLabel('Your answer')).toBeHidden();
  await expect(page.getByRole('navigation', { name: 'Exam questions' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Submit exam' })).toBeDisabled();
  expect(await page.locator('main').innerText()).not.toContain(prompt);
  await shot(page, info, 'exam-cover-desktop');
  await page.setViewportSize({ width: 390, height: 844 });
  await shot(page, info, 'exam-cover-phone');
  expect(await overflow(page)).toBeLessThanOrEqual(1);
  const clock = page.getByRole('timer', { name: 'Time remaining' });
  const paused = await clock.innerText();
  await page.waitForTimeout(1300);
  await expect(clock).toHaveText(paused);
  await cover.getByRole('button', { name: 'Resume exam' }).click();
  await expect(cover).toHaveCount(0);
  await expect(page.getByLabel('Your answer')).toHaveValue('kept answer');
  await expect.poll(async () => (await active(page)).exam!.timing!.state).toBe('running');

  // A Submit exam dialog left behind by the background does not return with outdated numbers.
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByRole('button', { name: 'Submit exam', exact: true }).first().click();
  await expect(page.locator('.confirm-dialog')).toBeVisible();
  await visibility(page, 'hidden');
  await expect(page.locator('.confirm-dialog')).toHaveCount(0);
  await visibility(page, 'visible');
  await uncoverExam(page);
  await expect(page.locator('.confirm-dialog')).toHaveCount(0);
  await page.getByRole('button', { name: 'Submit exam', exact: true }).first().click();
  await expect(page.locator('.confirm-dialog')).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();

  // A reload is covered as well, whatever its unload could save; no answer became an attempt.
  const before = (await attempts(page)).length;
  await page.reload();
  await expect(cover).toBeVisible();
  await uncoverExam(page);
  await expect(page.getByLabel('Your answer')).toHaveValue('kept answer');
  expect((await attempts(page)).length).toBe(before);
  // Save & exit then Resume exam from the pack opens the question at once.
  await page.getByRole('button', { name: 'Save & exit' }).click();
  await page.getByRole('button', { name: 'Resume exam' }).click();
  await expect(page.getByLabel('Your answer')).toHaveValue('kept answer');
  await expect(cover).toHaveCount(0);
});

test('an edit and an exclusion in Vocabulary reach the unanswered current question (33A, 34A)', async ({
  page,
}) => {
  await library(page, 6);
  await page.goto(`/practice?activity=custom&pack=${packId}`);
  const setup = page.getByRole('dialog', { name: 'Custom practice' });
  await restrictExercises(setup, ['Word building']);
  await setup.getByLabel('Choose exercises adaptively').uncheck();
  await setup.getByLabel('Question count').fill('4');
  await setup.getByRole('button', { name: 'Start practice', exact: true }).click();
  await expect(page.locator('.word-building')).toBeVisible();
  const started = await active(page);
  const [first, second] = started.questions;
  const word = first.targets[0];
  await page.getByRole('button', { name: 'Save & exit' }).click();

  await page.goto('/vocabulary');
  await page.getByRole('button', { name: `Edit ${word.japanese}`, exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Edit word' });
  await editor.getByRole('button', { name: `Edit ${word.meanings[0]}`, exact: true }).click();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type('edited while paused');
  await page.keyboard.press('Enter');
  await editor.getByRole('button', { name: 'Save changes' }).click();
  await expect(editor).toHaveCount(0);
  await page.goto(`/practice?session=${started.id}`);
  await expect(page.locator('.question-prompt')).toHaveText('edited while paused');
  // The same question, with its tiles where they were.
  expect((await active(page)).questions[0]).toMatchObject({ id: first.id, tiles: first.tiles });

  await page.getByRole('button', { name: 'Save & exit' }).click();
  await page.goto('/vocabulary');
  await page.getByRole('button', { name: `Edit ${word.japanese}`, exact: true }).click();
  await editor.getByRole('button', { name: 'Exclude from practice' }).click();
  await confirmDialog(page);
  await expect
    .poll(async () => (await active(page)).questions.map((q) => q.id))
    .toEqual(started.questions.slice(1).map((q) => q.id));
  await page.goto(`/practice?session=${started.id}`);
  await expect(page.locator('.question-prompt')).toHaveText(second.targets[0].meanings[0]);
  expect(await attempts(page)).toHaveLength(0);
});

test('one setup screen changes Quick practice only through its own action (11A)', async ({
  page,
}, info) => {
  await library(page);
  const saved = async () => (await rows<{ config: Session['config'] }>(page, 'settings'))[0].config;
  const before = await saved();
  await page.goto('/practice');
  await page.getByRole('button', { name: 'Preferences', exact: true }).click();
  const setup = page.getByRole('dialog', { name: 'Custom practice' });
  await setup.getByLabel('Question count').fill('3');
  await expect(setup.getByRole('button', { name: 'Save as Quick default' })).toBeEnabled();
  await shot(page, info, 'setup-desktop');
  await page.setViewportSize({ width: 320, height: 568 });
  await setup.getByRole('button', { name: 'Start practice' }).scrollIntoViewIfNeeded();
  await shot(page, info, 'setup-phone');
  expect(await setup.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await setup.getByRole('button', { name: 'Start practice' }).click();
  await expect(page.locator('.question-area')).toBeVisible();
  expect((await active(page)).config.count).toBe(3);
  expect(await saved()).toEqual(before);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole('button', { name: 'Finish session', exact: true }).click();
  await confirmDialog(page);
  await page.goto('/practice?activity=custom');
  await setup.getByLabel('Question count').fill('7');
  await setup.getByRole('button', { name: 'Save as Quick default' }).click();
  await expect(page.getByText('Quick practice updated.')).toBeVisible();
  await expect(page.locator('.learning-hero')).toContainText('7 questions');
  expect((await saved()).count).toBe(7);
});

test('a prepared pack with difficult words warns and still opens its first exam (16A)', async ({
  page,
}, info) => {
  const data = examReadyFixture(6);
  delete data.sessions[0].officialExam;
  data.words[0].manuallyDifficult = true;
  // The fixture's typing evidence, repeated for every exercise its words can use.
  const exercises = ['ja-en-choice', 'en-ja-choice', 'matching', 'reading', 'mental'] as const;
  const typed = data.attempts.filter((a) => a.sessionId === 'evidence-0');
  for (const exercise of exercises)
    data.attempts.push(
      ...typed.map((a) => ({
        ...a,
        id: `${a.id}-${exercise}`,
        sessionId: `evidence-${exercise}`,
        exercise,
        variant: exercise,
        ...(exercise === 'mental'
          ? {
              result: 'self-assessed' as const,
              assessment: 'knew' as const,
              readingAssisted: false,
              recallDirection: 'meaning' as const,
            }
          : {}),
      })),
    );
  await seedPack(page, data);
  await page.goto(`/packs/${packId}`);
  await page.getByRole('button', { name: 'Take exam' }).click();
  const warning = page.locator('.exam-difficult-warning');
  await expect(warning).toContainText('1 word is still difficult');
  await expect(page.getByRole('button', { name: 'Begin exam' })).toBeEnabled();
  await shot(page, info, 'exam-warning-desktop');
  await page.setViewportSize({ width: 360, height: 640 });
  await shot(page, info, 'exam-warning-phone');
  expect(await overflow(page)).toBeLessThanOrEqual(1);
  await page.getByRole('button', { name: 'Begin exam' }).click();
  await expect(page.locator('.exam-session .question-area')).toBeVisible();
});

test('a failed retake keeps the pass and names the latest attempt apart (15A, 23A)', async ({
  page,
}, info) => {
  const data = examReadyFixture(6);
  const later = '2026-02-01T00:00:00.000Z';
  const pass = data.sessions[0];
  data.sessions.push({ ...pass, id: 'retake', startedAt: later, endedAt: later });
  data.attempts.push(
    ...data.attempts
      .filter((a) => a.sessionId === pass.id)
      .map((a) => ({
        ...a,
        id: `${a.id}-retake`,
        sessionId: 'retake',
        result: 'incorrect' as const,
        answer: 'wrong',
        timestamp: later,
      })),
  );
  await seedPack(page, data);
  await page.goto(`/packs/${packId}`);
  const stage = page.locator('.pack-stage');
  await expect(stage.locator('.pack-stage-heading')).toContainText('Exam passed100.0% · Grade S');
  await expect(stage).toContainText('Latest attempt · 0.0% · Grade F · Exam not passed');
  // Twelve correct answers, then six wrong ones.
  await expect(stage).toContainText('Recent accuracy 66% · last 18 checked answers');
  await shot(page, info, 'pack-card-retake');
  await page.goto(`/packs/${packId}/overview`);
  const exam = page.getByRole('region', { name: 'Final exam' });
  await expect(exam).toContainText('Exam passed100.0% · Grade S');
  await expect(exam).toContainText('Latest attempt · 0.0%');
  await shot(page, info, 'overview-retake');
  await page.setViewportSize({ width: 390, height: 844 });
  await shot(page, info, 'overview-retake-phone');
});

test('Vocabulary shows one plain status with a difficult flag and details on tap (22A)', async ({
  page,
}, info) => {
  await library(page, 5, 1);
  await page.goto('/vocabulary');
  const status = page.locator('.word-status');
  await expect(status).toHaveCount(5);
  await expect(page.locator('.word-status-flag')).toHaveCount(1);
  const flagged = page.getByRole('button', { name: /: New, difficult\. Show details$/ });
  await flagged.click();
  const dialog = page.getByRole('dialog', { name: /· New$/ });
  await expect(dialog).toContainText('Not practiced yet.');
  await expect(dialog).toContainText('Marked difficult');
  await shot(page, info, 'word-status');
  await page.keyboard.press('Escape');
  await expect(page.getByLabel('Filter status').locator('option')).toHaveText([
    'All statuses',
    'New',
    'Learning',
    'Familiar',
    'Strong',
    'Difficult',
  ]);
  await page.getByLabel('Filter status').selectOption('Difficult');
  await expect(status).toHaveCount(1);
  await page.setViewportSize({ width: 390, height: 844 });
  await shot(page, info, 'word-status-phone');
});

test('the Statistics date range limits every time-based panel and labels current state (25A)', async ({
  page,
}, info) => {
  const data = examReadyFixture(6);
  await seedPack(page, data);
  // One study row and one answer per local day: today, the first day inside 7 days, and the day before.
  await page.evaluate(() => {
    const day = (ago: number) => {
      const d = new Date();
      d.setDate(d.getDate() - ago);
      return [d.getFullYear(), d.getMonth() + 1, d.getDate()]
        .map((n) => String(n).padStart(2, '0'))
        .join('-');
    };
    return new Promise<void>((resolve, reject) => {
      const open = indexedDB.open('kotoba');
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction(['studyTime', 'attempts'], 'readwrite');
        const attempts = tx.objectStore('attempts');
        const get = attempts.getAll();
        get.onsuccess = () => {
          for (const [i, ago] of [0, 6, 7].entries()) {
            tx.objectStore('studyTime').put({
              id: `00000000-0000-4000-8000-00000000000${i}`,
              day: day(ago),
              exercise: i === 2 ? 'reading' : 'ja-en-type',
              packId: 'synthetic-pack',
              durationMs: 60_000 * (i + 1),
            });
            // The last minute of the day before the range, and the first of its first day.
            const time = new Date(day(ago) + (i === 2 ? 'T23:59:30' : 'T00:00:10'));
            attempts.put({
              ...get.result[i],
              id: `boundary-${i}`,
              sessionId: 'boundary',
              timestamp: time.toISOString(),
            });
          }
        };
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      };
    });
  });
  await page.goto('/statistics');
  const summary = page.getByRole('region', { name: 'History summary' });
  const chart = page.locator('.study-statistics');
  await expect(summary).toContainText('Study time6m');
  await expect(chart).toContainText('Type the reading');
  await page.getByLabel('Date range').selectOption('7');
  await expect(summary).toContainText('Study time3m');
  await expect(summary).toContainText('2 checked answers');
  await expect(chart).not.toContainText('Type the reading');
  await expect(page.locator('.difficult-statistics')).toContainText(
    'Current status · all vocabulary · not limited by the date range',
  );
  await page.getByLabel('Group study time by').selectOption('month');
  await expect(chart.getByRole('heading', { name: 'Last 7 days' })).toBeVisible();
  await shot(page, info, 'statistics');
  await page.setViewportSize({ width: 390, height: 844 });
  await shot(page, info, 'statistics-phone');
  expect(await overflow(page)).toBeLessThanOrEqual(1);
});

for (const [width, height] of [
  [320, 568],
  [360, 640],
  [390, 844],
  [425, 900],
] as const)
  test(`answer choices sit near the thumb on a ${width}px phone and feedback stays in view (73A)`, async ({
    page,
  }, info) => {
    // A layout change must never raise a window error: the startup guard would cover the app.
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await library(page);
    await page.setViewportSize({ width, height });
    await practice(page, 'Japanese → English', 2);
    const options = page.locator('.answer-options');
    const footer = page.locator('.exercise-footer');
    const edges = async () => {
      const [o, f, p] = await Promise.all([
        options.boundingBox(),
        footer.boundingBox(),
        page.locator('.question-prompt').boundingBox(),
      ]);
      return { gap: f!.y - (o!.y + o!.height), prompt: p!.y + p!.height, top: o!.y };
    };
    await shot(page, info, `choices-${width}`);
    const before = await edges();
    // Directly above the footer where the screen has room, never beneath it, clear of the prompt.
    expect(before.gap).toBeGreaterThanOrEqual(0);
    expect(before.gap).toBeLessThan(40);
    expect(before.top).toBeGreaterThan(before.prompt);
    // The prompt stays with its choices instead of the top of a tall screen (v0.17.6).
    expect(before.top - before.prompt).toBeLessThan(120);
    await page.locator('.answer-card').first().click();
    await expect(page.locator('.feedback')).toBeVisible();
    await expect(page.getByRole('button', { name: /^Continue/ })).toBeInViewport();
    await shot(page, info, `choices-feedback-${width}`);
    const feedback = (await page.locator('.feedback').boundingBox())!;
    const after = await edges();
    expect(feedback.y).toBeGreaterThan(after.top);
    expect(after.top - after.prompt).toBeLessThan(120);
    await expect(page.getByText('Kotoba could not open')).toBeHidden();
    expect(errors).toEqual([]);
    expect(await overflow(page)).toBeLessThanOrEqual(1);
  });

test('an unfinished group shows its real percentage against the 40% marker (21A)', async ({
  page,
}, info) => {
  const data = examReadyFixture(14);
  data.attempts = [];
  data.sessions = [];
  await seedPack(page, data);
  // Ten introduced words; four more form the next group.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const open = indexedDB.open('kotoba');
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction('packLearning', 'readwrite');
          const store = tx.objectStore('packLearning');
          const get = store.get('synthetic-pack');
          get.onsuccess = () => {
            const row = get.result;
            const [group] = row.groups;
            group.wordIds = group.wordIds.slice(0, 10);
            group.introduced = Object.fromEntries(
              group.wordIds.map((id: string) => [id, { source: 'discovered' }]),
            );
            store.put(row);
          };
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
        };
      }),
  );
  await page.goto(`/packs/${packId}`);
  const unlock = page.locator('.pack-stage .next-group-unlock');
  await expect(unlock).toContainText('Next group0%');
  await expect(unlock).toContainText('unlocks at 40%');
  const [bar, marker] = await Promise.all([
    unlock.getByRole('progressbar').boundingBox(),
    unlock.locator('.threshold-marker').boundingBox(),
  ]);
  expect((marker!.x + marker!.width / 2 - bar!.x) / bar!.width).toBeCloseTo(0.4, 2);
  await shot(page, info, 'next-group');
  // Practicing it names the group; the pack's own progress stays visible on Home meanwhile.
  await page.locator('.pack-card').getByRole('button', { name: 'Practice', exact: true }).click();
  await expect(page.locator('.exercise-header h1')).toHaveText('Practice');
  await page.goto('/');
  await expect(page.locator('.learning-hero .next-group-unlock')).toBeVisible();
  await shot(page, info, 'home-pack-practice');
});

test('a passed exam offers its weak words on demand; a pack without groups left prepares for the exam (10A, 14A)', async ({
  page,
}, info) => {
  const data = examReadyFixture(6);
  data.words[0].manuallyDifficult = true;
  await seedPack(page, data);
  await page.goto(`/packs/${packId}/session?session=evidence-0`);
  await expect(page.getByRole('heading', { name: 'Exam passed', exact: true })).toBeVisible();
  const weak = page.getByRole('button', { name: 'Weak words (1)' });
  await shot(page, info, 'exam-passed');
  await weak.click();
  await expect(page.getByRole('dialog', { name: 'Weak words' })).toContainText('Marked difficult');
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 390, height: 844 });
  await shot(page, info, 'exam-passed-phone');

  // Every group introduced and nothing prepared yet: mixed exam preparation, named as such.
  await library(page, 6);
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
  await page.goto(`/packs/${packId}`);
  await expect(page.locator('.pack-stage')).toContainText('Preparation progress');
  await page.locator('.pack-card').getByRole('button', { name: 'Practice', exact: true }).click();
  await expect(page.locator('.exercise-header h1')).toHaveText('Exam preparation');
});
