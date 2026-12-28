import { test, expect, confirmDialog, type Page } from './fixtures';
import { examReadyFixture, rows, seedPack } from './exam-fixture';
import type { Attempt, Session } from '../src/domain/models';

// v0.15.3: the redesigned pack card and Overview, and difficulty recovery through difficult-word
// practice, shown in the read-only Difficult words list.

const later = '2026-02-01T00:00:00.000Z';
/** Two failed initial Kanji reading answers make exam-word-0 weak in Reading recall. */
function readingFailures(): Attempt[] {
  return [0, 1].map((i) => ({
    id: `reading-failure-${i}`,
    sessionId: 'reading-failures',
    vocabularyId: 'exam-word-0',
    questionId: `reading-failure-${i}`,
    exercise: 'reading',
    variant: 'reading',
    skill: 'reading',
    prompt: 'x',
    expected: ['x'],
    answer: 'wrong',
    result: 'incorrect',
    automaticResult: 'incorrect',
    phase: 'initial',
    hint: false,
    reveal: false,
    durationMs: 1,
    timestamp: later.replace('00.000', `0${i}.000`),
  }));
}

async function seedDifficultPack(page: Page) {
  const fixture = examReadyFixture(6);
  fixture.attempts.push(...readingFailures());
  await seedPack(page, fixture);
  return fixture;
}

/** The final exam of the ready fixture, submitted again with half the answers wrong. */
function failedExamFixture() {
  const fixture = examReadyFixture(6);
  const exam = fixture.sessions[0];
  fixture.sessions.push({ ...exam, id: 'failed-exam', startedAt: later, endedAt: later });
  delete exam.officialExam;
  fixture.attempts.push(
    ...fixture.attempts
      .filter((a) => a.sessionId === exam.id)
      .map((a, i) => ({
        ...a,
        id: a.id + '-failed',
        sessionId: 'failed-exam',
        result: i % 2 ? ('incorrect' as const) : a.result,
        answer: i % 2 ? 'wrong' : a.answer,
      })),
  );
  return fixture;
}

const card = (page: Page) => page.locator('.pack-card').first();
const active = async (page: Page) =>
  (await rows<Session>(page, 'sessions')).find((s) => s.status === 'active');

test('the pack card leads with two full-width actions and a passed exam status', async ({
  page,
}, info) => {
  await seedPack(page, examReadyFixture(6));
  await page.goto('/packs/synthetic-pack');
  // Passed: one exam status with the latest score and grade, no Ready for exam or second grade.
  await expect(card(page).locator('.pack-stage')).toContainText('Exam passed');
  await expect(card(page)).not.toContainText('Ready for exam');
  await expect(card(page).getByText(/Grade [SABCDF]/)).toHaveCount(1);
  const main = card(page).locator('.pack-main-actions .btn');
  await expect(main).toHaveCount(2);
  await expect(main.nth(1)).toHaveText('Retake exam');
  const [primary, retake, cardBox] = await Promise.all([
    main.first().boundingBox(),
    main.nth(1).boundingBox(),
    card(page).boundingBox(),
  ]);
  expect(primary!.width).toBeCloseTo(retake!.width, 0);
  expect(primary!.height).toBeCloseTo(retake!.height, 0);
  expect(retake!.y).toBeGreaterThan(primary!.y + primary!.height);
  expect(primary!.width).toBeGreaterThan(cardBox!.width * 0.8);
  // The smaller actions: the full difficult-word label with its count, and Overview.
  const minor = card(page).locator('.pack-minor-actions');
  await expect(minor.getByRole('button')).toHaveAccessibleName('Practice difficult words (0)');
  await expect(minor.getByRole('button')).toBeDisabled();
  await expect(minor.getByRole('link', { name: 'Overview' })).toBeVisible();
  expect((await minor.boundingBox())!.y).toBeGreaterThan(retake!.y + retake!.height);
  // Exam history moved to Overview.
  await expect(card(page).getByRole('button', { name: 'Exam history' })).toHaveCount(0);
  for (const theme of ['dark', 'light'] as const)
    for (const width of [1280, 390, 360]) {
      await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
      await page.setViewportSize({ width, height: 900 });
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
      ).toBeLessThanOrEqual(1);
      await card(page).screenshot({
        path: info.outputPath(`pack-card-${theme}-${width}.png`),
        animations: 'disabled',
      });
    }
});

test('a failed exam is never labeled passed on the card', async ({ page }) => {
  await seedPack(page, failedExamFixture());
  await page.goto('/packs/synthetic-pack');
  const stage = card(page).locator('.pack-stage');
  await expect(stage).not.toContainText('Exam passed');
  await expect(stage).toContainText('Latest exam · 50.0% · Grade F · Exam not passed');
  await expect(card(page).getByRole('button', { name: 'Retake exam' })).toBeVisible();
});

test('Overview adapts to the stage and keeps exam history and word readiness in its tabs', async ({
  page,
}, info) => {
  await seedPack(page, failedExamFixture());
  await page.goto('/packs/synthetic-pack/overview');
  await expect(page.locator('.overview-subtitle')).toContainText('6 words');
  // The oversized metric cards and the separate Learning stage metric are gone.
  await expect(page.locator('.summary-grid')).toHaveCount(0);
  await expect(page.getByText('Learning stage')).toHaveCount(0);
  const progress = page.getByRole('region', { name: 'Learning progress' });
  await expect(progress).toContainText('Introduced6 of 6');
  await expect(progress).toContainText('Latest exam');
  await expect(progress).toContainText('Exam not passed');
  // v0.16.0 (PD-06): Overview informs; Retake exam stays on the pack card.
  await expect(page.getByRole('button', { name: 'Retake exam' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Word readiness' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Groups' })).toBeVisible();
  await page.getByRole('tab', { name: 'Exams (1)' }).click();
  await expect(page.locator('.exam-history-entry')).toHaveCount(1);
  await page.getByRole('tab', { name: 'Difficult (0)' }).click();
  await expect(page.getByRole('tabpanel')).toContainText('No difficult words');
  await page.getByRole('tab', { name: 'Progress' }).click();
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.screenshot({
      path: info.outputPath(`overview-learning-${width}.png`),
      fullPage: true,
      animations: 'disabled',
    });
  }
});

test('Overview after passing puts the exam result first', async ({ page }, info) => {
  const fixture = examReadyFixture(6);
  // A complete passing exam on the current contents.
  const evidence = fixture.sessions[1];
  fixture.sessions.push({
    ...evidence,
    id: 'passed-exam',
    officialExam: fixture.sessions[0].officialExam,
    startedAt: later,
    endedAt: later,
  });
  for (const a of fixture.attempts.filter((a) => a.sessionId === evidence.id))
    fixture.attempts.push({ ...a, id: a.id + '-passed', sessionId: 'passed-exam' });
  await seedPack(page, fixture);
  await page.goto('/packs/synthetic-pack');
  await expect(card(page).locator('.pack-stage')).toContainText('Exam passed');
  await expect(card(page)).not.toContainText('Ready for exam');
  await expect(card(page).getByText(/Grade [SABCDF]/)).toHaveCount(1);
  await page.goto('/packs/synthetic-pack/overview');
  const exam = page.getByRole('region', { name: 'Final exam' });
  await expect(exam).toContainText('Exam passed');
  await expect(exam).toContainText(/\d% · Grade [SA]/);
  await expect(page.getByRole('button', { name: 'Retake exam' })).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'Exams (2)' })).toBeVisible();
  await expect(page.locator('.group-row').first()).toBeVisible();
  for (const theme of ['dark', 'light'] as const) {
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
      ).toBeLessThanOrEqual(1);
      await page.screenshot({
        path: info.outputPath(`overview-passed-${theme}-${width}.png`),
        fullPage: true,
        animations: 'disabled',
      });
    }
  }
});

test('difficult-word practice advances and resets recovery live until the word clears', async ({
  page,
  context,
}, info) => {
  await seedDifficultPack(page);
  const overview = await context.newPage();
  // v0.16.0: Overview's Difficult tab, with its count in the tab name.
  await overview.goto('/packs/synthetic-pack/overview?tab=difficult');
  const list = overview.getByRole('tabpanel');
  await expect(overview.getByRole('tab', { name: 'Difficult (1)' })).toBeVisible();
  await expect(list).toContainText('Reading');
  const streakShown = (n: number) => list.getByRole('img', { name: `${n} of 3 correct in a row` });
  await expect(streakShown(0)).toBeVisible();
  await page.goto('/packs/synthetic-pack');
  const before = await rows<{ packId: string }>(page, 'packLearning');
  await card(page).getByRole('button', { name: 'Practice difficult words (1)' }).click();
  await page.locator('.question-area').waitFor();

  let streak = 0;
  // Correct, correct, reveal, then correct until the word clears; retries never count.
  const plan = ['correct', 'correct', 'reveal'];
  for (let step = 0; step < 12 && streak < 3; step++) {
    const session = (await active(page))!;
    const q = session.questions[session.index];
    expect(q.targets[0].id).toBe('exam-word-0');
    expect(q.exercise).toBe('reading');
    const action = plan[step] ?? 'correct';
    if (action === 'reveal') await page.getByRole('button', { name: 'Reveal answer' }).click();
    else {
      await page.getByRole('textbox', { name: 'Your answer' }).fill(q.expected[0]);
      await page.getByRole('button', { name: 'Check answer', exact: true }).click();
    }
    await expect(page.locator('.feedback')).toBeVisible();
    const attempts = await rows<Attempt>(page, 'attempts');
    const last = attempts.filter((a) => a.sessionId === session.id).at(-1)!;
    if (last.phase === 'initial') streak = action === 'reveal' ? 0 : streak + 1;
    if (step === 2) expect(streak).toBe(0);
    if (streak < 3) await expect(streakShown(streak)).toBeVisible();
    if (step === 1)
      await overview.screenshot({
        path: info.outputPath('difficult-words-streak.png'),
        fullPage: true,
        animations: 'disabled',
      });
    await page.locator('.feedback').getByRole('button', { name: 'Continue', exact: true }).click();
    if (streak < 3) {
      await page.getByRole('button', { name: /^Practice difficult words again/ }).click();
      await expect(page.locator('.exercise-count')).toHaveText('1 / 1');
    }
  }
  expect(streak).toBe(3);
  // Cleared: the list, the count and the card follow the authoritative data.
  await expect(list).toContainText('No difficult words');
  await expect(overview.getByRole('tab', { name: 'Difficult (0)' })).toBeVisible();
  await overview.goto('/packs/synthetic-pack');
  await expect(
    card(overview).getByRole('button', { name: /^Practice difficult words/ }),
  ).toHaveAccessibleName('Practice difficult words (0)');
  // No progression change: the journey is untouched.
  expect(await rows(page, 'packLearning')).toEqual(before);
});

test('difficult session results keep the same scope without the list (v0.16.5)', async ({
  page,
}) => {
  const fixture = examReadyFixture(6);
  for (const word of fixture.words.slice(0, 5)) word.manuallyDifficult = true;
  fixture.words[0] = {
    ...fixture.words[0],
    difficultyRecovery: { enabled: true, markedAt: later },
  };
  await seedPack(page, fixture);
  await page.goto('/packs/synthetic-pack/overview?tab=difficult');
  await expect(page.getByRole('tab', { name: 'Difficult (5)' })).toBeVisible();
  const list = page.getByRole('tabpanel');
  await expect(list.locator('.difficult-list > li')).toHaveCount(5);
  await expect(list).toContainText('Stays until you remove the mark');
  // A recoverable mark shows its streak; a persistent one never invents one.
  await expect(
    list
      .locator('.difficult-list > li')
      .filter({ has: page.getByRole('img', { name: '0 of 3 correct in a row' }) }),
  ).toHaveCount(1);
  // Practice starts from the pack card (v0.16.0, PD-06).
  await page.goto('/packs/synthetic-pack');
  await card(page).getByRole('button', { name: 'Practice difficult words (5)' }).click();
  await page.locator('.question-area').waitFor();
  await page.getByRole('button', { name: 'Finish session' }).click();
  await confirmDialog(page, 'Finish session');
  await expect(page.getByRole('heading', { name: 'Session results' })).toBeVisible();
  await expect(
    page.getByText('Difficult-word practice does not change exam readiness or group unlocks'),
  ).toHaveCount(0);
  // v0.16.5: completed results no longer offer the list; the repeat keeps the same scope.
  await expect(page.getByRole('button', { name: /Difficult words list/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Practice difficult words again/ })).toBeEnabled();
  await expect(
    page.locator('.results-metrics > div').filter({ hasText: 'Difficult words' }).locator('strong'),
  ).toHaveText('5');
});

test('two ordinary paused sessions are never described as group practice', async ({ page }) => {
  const fixture = examReadyFixture(6);
  fixture.words[0].manuallyDifficult = true;
  const evidence = fixture.sessions[1];
  for (const id of ['paused-a', 'paused-b'])
    fixture.sessions.push({
      ...evidence,
      id,
      status: 'active',
      index: 0,
      endedAt: undefined,
      config: { ...evidence.config, packIds: [] },
    });
  await seedPack(page, fixture);
  await page.goto('/packs/synthetic-pack');
  await card(page).getByRole('button', { name: 'Practice difficult words (1)' }).click();
  const dialog = page.getByRole('dialog', { name: 'Ongoing practice' });
  await expect(dialog).toContainText('You have an unfinished practice session.');
  await expect(dialog).not.toContainText('group practice');
  await expect(
    dialog.getByRole('button', { name: 'Finish session and practice difficult words' }),
  ).toBeVisible();
});
