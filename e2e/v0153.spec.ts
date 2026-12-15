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
const difficultList = (page: Page) => page.getByRole('region', { name: 'Difficult words' });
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

test('Overview adapts to the stage and keeps Exam history and Word readiness', async ({
  page,
}, info) => {
  await seedPack(page, failedExamFixture());
  await page.goto('/packs/synthetic-pack/overview');
  await expect(page.locator('.overview-subtitle')).toContainText('6 words');
  // The oversized metric cards and the separate Learning stage metric are gone.
  await expect(page.locator('.summary-grid')).toHaveCount(0);
  await expect(page.getByText('Learning stage')).toHaveCount(0);
  const progress = page.getByRole('region', { name: 'Learning progress' });
  await expect(progress).toContainText('6 of 6 introduced');
  await expect(progress).toContainText('Latest exam');
  await expect(progress).toContainText('Exam not passed');
  await expect(progress.getByRole('button', { name: 'Retake exam' })).toBeVisible();
  await progress.getByRole('button', { name: 'Exam history' }).click();
  await expect(page.getByRole('dialog', { name: 'Exam history' })).toBeVisible();
  await page.keyboard.press('Escape');
  await progress.getByRole('button', { name: 'Word readiness' }).click();
  await expect(page.getByRole('dialog', { name: 'Word readiness' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(difficultList(page)).toContainText('No difficult words');
  // Vocabulary groups stay open while learning.
  await expect(page.getByRole('heading', { name: 'Vocabulary groups' })).toBeVisible();
  await expect(page.locator('details.overview-groups')).toHaveCount(0);
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.screenshot({
      path: info.outputPath(`overview-learning-${width}.png`),
      fullPage: true,
      animations: 'disabled',
    });
  }
});

test('Overview after passing puts the exam first and collapses the groups', async ({
  page,
}, info) => {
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
  await expect(exam.getByRole('button', { name: 'Retake exam' })).toBeVisible();
  await expect(exam.getByRole('button', { name: 'Exam history' })).toBeVisible();
  const groups = page.locator('details.overview-groups');
  await expect(groups).not.toHaveAttribute('open');
  await groups.locator('summary').click();
  await expect(groups.locator('.group-card').first()).toBeVisible();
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
  await overview.goto('/packs/synthetic-pack/overview');
  const list = difficultList(overview);
  await expect(list.getByRole('heading')).toContainText('(1)');
  await expect(list).toContainText('Reading recall');
  await expect(list).toContainText('0/3');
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
    if (streak < 3) await expect(list).toContainText(`${streak}/3`);
    if (step === 1)
      await overview.screenshot({
        path: info.outputPath('difficult-words-streak.png'),
        fullPage: true,
        animations: 'disabled',
      });
    await page.locator('.feedback').getByRole('button', { name: 'Continue', exact: true }).click();
    if (!(await active(page))) break;
  }
  expect(streak).toBe(3);
  // Cleared: the list, the count and the card follow the authoritative data.
  await expect(list).toContainText('No difficult words');
  await expect(list.getByRole('heading')).toContainText('(0)');
  await overview.goto('/packs/synthetic-pack');
  await expect(
    card(overview).getByRole('button', { name: /^Practice difficult words/ }),
  ).toHaveAccessibleName('Practice difficult words (0)');
  // No progression change: the journey is untouched.
  expect(await rows(page, 'packLearning')).toEqual(before);
});

test('difficult session results list the same scope with View all', async ({ page }) => {
  const fixture = examReadyFixture(6);
  for (const word of fixture.words.slice(0, 5)) word.manuallyDifficult = true;
  fixture.words[0] = {
    ...fixture.words[0],
    difficultyRecovery: { enabled: true, markedAt: later },
  };
  await seedPack(page, fixture);
  await page.goto('/packs/synthetic-pack/overview');
  const list = difficultList(page);
  await expect(list.getByRole('heading')).toContainText('(5)');
  await expect(list.locator('.difficult-list > li')).toHaveCount(3);
  await expect(list).toContainText('Stays until you remove the mark');
  await list.getByRole('button', { name: 'View all 5' }).click();
  const dialog = page.getByRole('dialog', { name: 'Difficult words' });
  await expect(dialog.locator('.difficult-list > li')).toHaveCount(5);
  // A recoverable mark shows its streak; a persistent one never invents one.
  await expect(dialog.locator('.difficult-list > li').filter({ hasText: '0/3' })).toHaveCount(1);
  await page.keyboard.press('Escape');
  await list.getByRole('button', { name: 'Practice difficult words (5)' }).click();
  await page.locator('.question-area').waitFor();
  await page.getByRole('button', { name: 'Finish session' }).click();
  await confirmDialog(page, 'Finish session');
  await expect(page.getByRole('heading', { name: 'Session results' })).toBeVisible();
  await expect(
    page.getByText('Difficult-word practice does not change exam readiness or group unlocks'),
  ).toBeVisible();
  await expect(difficultList(page).getByRole('heading')).toContainText('(5)');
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
