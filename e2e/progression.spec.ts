import { starterWords } from '../src/domain/starter';
import { characters } from '../src/domain/characters';
import { currentOfficialExam, finalExamConfig, packContents } from '../src/progression/policy';
import { packExercises } from '../src/progression/skills';
import { test, captureDialog, confirmDialog, expect, type Page } from './fixtures';
import { refinementFixture } from './refinement-fixture';
import { generateQuestions } from '../src/practice/engine';
import { registry, seeded } from '../src/practice/exercises';
import {
  defaultConfig,
  type Attempt,
  type Question,
  type Session,
  type Word,
} from '../src/domain/models';

async function seedPack(page: Page, fixture: ReturnType<typeof refinementFixture>) {
  await page.goto('/');
  await page.getByRole('heading', { name: 'Home', exact: true }).waitFor();
  await page.evaluate(
    (f) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('kotoba');
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction(
            [
              'words',
              'packs',
              'sessions',
              'attempts',
              'settings',
              'packLearning',
              'examples',
              'studyTime',
            ],
            'readwrite',
          );
          for (const name of ['words', 'packs', 'sessions', 'attempts', 'examples'] as const)
            for (const row of f[name]) tx.objectStore(name).put(row);
          tx.objectStore('settings').put(f.settings);
          if (f.sessions.some((s) => s.id === 'failed-final-exam'))
            tx.objectStore('studyTime').put({
              id: '2a204396-5902-47c6-9add-330a75356c5a',
              day: '2026-01-01',
              exercise: 'ja-en-type',
              packId: f.packs[0].id,
              sessionId: 'failed-final-exam',
              durationMs: 762_000,
            });
          tx.objectStore('packLearning').put({
            version: 1,
            preferences: {
              groupSize: 10,
              objective: 'balanced',
              retrieval: 'typed',
              includePrevious: false,
            },
            packId: 'synthetic-pack',
            groups: [
              {
                id: 'introduced',
                wordIds: f.words.map((w) => w.id),
                introduced: Object.fromEntries(
                  f.words.map((w) => [w.id, { source: 'discovered', familiarity: 'familiar' }]),
                ),
                phase: 'complete',
                sessionIds: [],
                createdAt: f.words[0].createdAt,
              },
            ],
            updatedAt: f.words[0].createdAt,
          });
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    fixture,
  );
}

async function rows<T>(page: Page, table: string) {
  return page.evaluate(
    (table) =>
      new Promise<T[]>((resolve, reject) => {
        const open = indexedDB.open('kotoba');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction(table);
          const get = tx.objectStore(table).getAll();
          get.onsuccess = () => resolve(get.result);
          get.onerror = () => reject(get.error);
          tx.oncomplete = () => db.close();
        };
      }),
    table,
  );
}

test('old preferences open with active exercises and Mental recall hides the reading until reveal', async ({
  page,
}) => {
  const fixture = refinementFixture();
  fixture.settings.config = {
    ...fixture.settings.config,
    packIds: ['synthetic-shared'],
    readingDisplay: 'always',
    count: 2,
    exercises: ['context-meaning'],
  };
  await seedPack(page, fixture);
  await page.goto('/practice');
  await expect(page.locator('.learning-hero')).toContainText('Meaning recall');
  await page.getByRole('button', { name: 'Preferences', exact: true }).click();
  const setup = page.getByRole('dialog');
  await expect(setup.getByLabel('Meaning in context', { exact: true })).toHaveCount(0);
  await expect(setup.getByLabel('Meaning recall', { exact: true })).toBeChecked();
  await setup.getByLabel('Mental recall', { exact: true }).check();
  await setup.getByLabel('Meaning recall', { exact: true }).uncheck();
  await setup.getByLabel('Choose exercises adaptively').uncheck();
  await setup.getByRole('button', { name: 'Save preferences' }).click();
  await page.getByRole('button', { name: 'Start practice', exact: true }).click();
  for (const [index, key] of ['Enter', 'Space'].entries()) {
    const area = page.locator('.question-area');
    await expect(area.getByText('Recall the meaning and reading.', { exact: true })).toBeVisible();
    await expect(area.getByText('みず', { exact: true })).toHaveCount(0);
    await expect(area.getByRole('button', { name: 'Show reading' })).toHaveCount(0);
    await expect(area.getByRole('button', { name: 'Pronounce word' })).toHaveCount(0);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press(key);
    if (index === 0) {
      await expect(area.getByRole('button', { name: 'Partially knew', exact: true })).toBeVisible();
      await page.reload();
    }
    await expect(area.locator('.learning-reading')).toContainText('水 · みず');
    await expect(area.locator('.learning-meaning')).toHaveText('water');
    await page.keyboard.press(index === 0 ? '2' : '3');
    if (index === 0) await expect(area.locator('.learning-meaning')).toHaveCount(0);
  }
  await expect(page.getByRole('heading', { name: 'Session results' })).toBeVisible();
  const ratings = (await rows<Attempt>(page, 'attempts')).filter(
    (attempt) => attempt.variant === 'mental-meaning-reading',
  );
  expect(ratings.map((attempt) => attempt.assessment).sort()).toEqual(['knew', 'partial']);
  expect(
    ratings.every((attempt) => attempt.result === 'self-assessed' && !attempt.automaticResult),
  ).toBe(true);
});

test('official exam resumes, scores incomplete work, and preserves pack preparation', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const fixture = refinementFixture();
  const original = fixture.words[0];
  fixture.words = Array.from({ length: 12 }, (_, i) => ({
    ...original,
    id: 'exam-word-' + i,
    japanese: original.japanese + i,
    meanings: ['exam meaning ' + i],
  }));
  const count = fixture.words.length;
  fixture.attempts = [];
  fixture.sessions = [];
  const config = { ...defaultConfig, adaptive: false, count, maxRetries: 0 };
  for (const [i, exercise] of (['ja-en-type', 'en-ja-type'] as const).entries()) {
    const questions = fixture.words.map((w) =>
      registry[exercise].generate(w, fixture.words, seeded(i + 1), config, count),
    );
    fixture.sessions.push({
      id: `evidence-${i}`,
      config,
      questions,
      seed: 1,
      startedAt: fixture.words[0].createdAt,
      endedAt: fixture.words[0].createdAt,
      status: 'completed',
      index: questions.length,
      resolved: [],
      hintedQuestionIds: [],
      planned: count,
    });
    for (const q of questions)
      fixture.attempts.push({
        id: q.id + i,
        sessionId: `evidence-${i}`,
        vocabularyId: q.targets[0].id,
        questionId: q.id,
        exercise,
        variant: exercise,
        skill: q.skill,
        prompt: q.prompt,
        expected: q.expected,
        answer: q.expected[0],
        result: 'correct',
        hint: false,
        reveal: false,
        durationMs: 1,
        timestamp: fixture.words[0].createdAt,
      });
  }
  fixture.sessions[0].officialExam = {
    packId: fixture.packs[0].id,
    contents: packContents(fixture.words, fixture.examples),
  };
  await seedPack(page, fixture);
  await page.goto('/packs/folders');
  await expect(page.getByText('Learned', { exact: true })).toBeVisible();
  await expect(page.getByText(/Best 100.0%/)).toHaveCount(0);
  await page
    .getByRole('button', { name: 'More actions for Synthetic refinement collection' })
    .click();
  await page.getByRole('button', { name: 'Final exam history', exact: true }).click();
  await expect(page.getByText(/Earlier exam format/)).toBeVisible();
  await captureDialog(page, 'Final exam history', 'final-exam-history', testInfo);
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page
    .getByRole('article')
    .filter({ has: page.getByRole('heading', { name: fixture.packs[0].name, exact: true }) })
    .getByRole('link', { name: 'Overview', exact: true })
    .click();
  await page.getByRole('button', { name: 'Final exam history', exact: true }).click();
  await captureDialog(page, 'Final exam history', 'overview-exam-history', testInfo);
  await page.goto('/packs/folders');
  await page.getByRole('button', { name: 'Retake exam', exact: true }).click();
  // D14: the entrance shows the generated plan before anything is saved.
  await expect(page).toHaveURL(/packs\/synthetic-pack\/exam$/);
  await expect(page.getByRole('heading', { name: 'Final exam', exact: true })).toBeVisible();
  const plan = page.getByRole('region', { name: 'Exam plan' });
  await expect(plan.locator('.exam-plan-sections li').first()).toBeVisible();
  expect(await rows<Session>(page, 'sessions')).toHaveLength(2);
  const planCounts = await plan.locator('.exam-plan-count').allInnerTexts();
  expect(planCounts.reduce((sum, text) => sum + parseInt(text), 0)).toBe(count);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.screenshot({ path: testInfo.outputPath('exam-entrance-desktop.png') });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByRole('button', { name: 'Begin exam' }).click();
  await expect(page.locator('.exam-transition')).toBeVisible();
  await expect(
    page.locator('.exercise-header').getByRole('heading', { name: 'Final exam' }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Finish session', exact: true })).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Group learning steps' })).toHaveCount(0);
  const exam = (await rows<Session>(page, 'sessions')).find(
    (session) => session.status === 'active',
  )!;
  expect(currentOfficialExam(exam)).toBe(true);
  expect(exam.exam!.sections.map((section) => section.count)).toEqual(
    planCounts.map((text) => parseInt(text)),
  );
  expect(exam.questions.some((q) => q.exercise === 'word-building')).toBe(true);
  expect(new Set(exam.questions.flatMap((q) => q.targets.map((word) => word.id)))).toEqual(
    new Set(fixture.words.map((word) => word.id)),
  );
  await page.keyboard.press('Enter');
  await expect(page.locator('.exam-transition')).toHaveCount(0);
  await page.setViewportSize({ width: 2560, height: 1440 });
  await expect(page.getByRole('button', { name: 'Reveal answer', exact: true })).toBeHidden();
  await page.getByLabel('Your answer').fill('draft answer');
  await page.getByRole('button', { name: 'Save & exit', exact: true }).click();
  await page.goto('/packs/folders');
  await page.getByRole('button', { name: 'Resume exam' }).click();
  // The draft survived leaving; it is never an attempt before submission.
  await expect(page.getByLabel('Your answer')).toHaveValue('draft answer');
  expect(
    (await rows<Attempt>(page, 'attempts')).filter((a) => a.sessionId === exam.id),
  ).toHaveLength(0);
  await page.getByRole('button', { name: 'Submit exam', exact: true }).first().click();
  await expect(page.getByRole('dialog', { name: 'Submit exam?' })).toContainText(
    `1 of ${count} answered`,
  );
  await confirmDialog(page);
  await expect(page.getByRole('heading', { name: 'Exam unfinished', exact: true })).toBeVisible();
  await expect(
    page.locator('.exam-metrics').getByText('Unanswered', { exact: true }),
  ).toBeVisible();
  await page.goto('/packs/folders');
  await page.getByRole('button', { name: 'Retake exam', exact: true }).click();
  await page.getByRole('button', { name: 'Begin exam' }).click();
  await expect(page.locator('.exam-transition')).toBeVisible();
  const retake = (await rows<Session>(page, 'sessions')).find(
    (session) => session.status === 'active',
  )!;
  const answer = async (q: Question) => {
    if (q.exercise === 'word-building') {
      await expect(page.getByLabel('Your answer')).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Pronounce word' })).toHaveCount(0);
      const tiles = page.locator('.word-building-tiles button');
      const available = [...q.tiles!];
      for (const part of characters(q.expected[0])) {
        const i = available.indexOf(part);
        await tiles.nth(i).click();
        available[i] = '';
      }
    } else await page.getByLabel('Your answer').fill(q.expected[0]);
  };
  for (const [index, q] of retake.questions.entries()) {
    if (await page.locator('.exam-transition').isVisible()) {
      await page.getByRole('button', { name: 'Continue', exact: true }).click();
    }
    await expect(page.locator('.feedback')).toHaveCount(0);
    if (index === 0) {
      // Answer, move on, return through the marker and edit the draft.
      await page.getByLabel('Your answer').fill('first try');
      await page.getByRole('button', { name: 'Next question' }).click();
      await page.getByRole('button', { name: 'Question 1, answered' }).click();
      await expect(page.getByLabel('Your answer')).toHaveValue('first try');
    }
    await answer(q);
    const last = index === retake.questions.length - 1;
    const submit = page
      .locator('.exam-navigation')
      .getByRole('button', { name: last ? 'Submit exam' : 'Next question' });
    if (index === 0) {
      await page.setViewportSize({ width: 1440, height: 1000 });
      await expect(submit.locator('kbd')).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath('exam-active-desktop.png') });
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(submit.locator('kbd')).toBeHidden();
      const marker = page.getByRole('button', { name: 'Question 1, answered' });
      await expect(marker).toBeVisible();
      // Phone markers are full touch targets, and the controls stay below the answer.
      expect((await marker.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
      await expect(page.locator('button.mobile-finish-session')).toHaveText('Submit exam');
      await page.screenshot({ path: testInfo.outputPath('exam-active-mobile.png') });
      await page.setViewportSize({ width: 1440, height: 1000 });
    }
    await submit.click();
    if (last) await confirmDialog(page);
    else
      await expect
        .poll(
          async () =>
            (await rows<Session>(page, 'sessions')).find((session) => session.id === retake.id)
              ?.index,
        )
        .toBe(index + 1);
  }
  await expect(page.getByRole('heading', { name: 'Exam passed', exact: true })).toBeVisible();
  await expect(page.getByText('Pack learned', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Final exam results' })).toBeVisible();
  await expect(page.locator('.exam-summary').getByLabel('Grade S')).toBeVisible();
  await expect(page.locator('.exam-summary')).toContainText('100.0%');
  await expect(page.locator('.exam-summary')).toContainText(`${count} / ${count} correct`);
  await expect(page.getByRole('heading', { name: 'Results by section' })).toBeVisible();
  await expect(page.locator('.exam-performance-row')).toHaveCount(retake.exam!.sections.length);
  await expect(page.getByRole('button', { name: 'Practice mistakes' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Review mistakes' })).toHaveCount(0);
  await expect(page.getByText('No mistakes recorded.')).toBeVisible();
  await page.getByRole('button', { name: 'Previous exam results' }).click();
  const previous = page.getByRole('dialog', { name: 'Previous exam results' });
  await expect(previous.getByText(/Earlier exam format/).first()).toBeVisible();
  // The earlier 100% exam keeps the personal best: an equal later score does not move it.
  await expect(previous.getByText('Personal best')).toHaveCount(1);
  await captureDialog(page, 'Previous exam results', 'previous-exam-results', testInfo);
  await previous.getByRole('button', { name: 'Close', exact: true }).click();
  await page.screenshot({ path: testInfo.outputPath('exam-passed-desktop.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: testInfo.outputPath('exam-passed-mobile.png'), fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/packs/folders');
  await expect(page.getByRole('button', { name: 'Retake exam', exact: true })).toBeVisible();
  await expect(page.getByText('Learned', { exact: true })).toBeVisible();
  await expect(page.getByText('Exam · 100.0% · Grade S')).toBeVisible();
  await expect(page.locator('.pack-grade')).toHaveText('Grade S');
  await page
    .getByRole('article')
    .filter({ has: page.getByRole('heading', { name: fixture.packs[0].name, exact: true }) })
    .getByRole('link', { name: 'Overview', exact: true })
    .click();
  await page.getByRole('button', { name: 'Final exam history', exact: true }).click();
  const historyDialog = page.getByRole('dialog', { name: 'Final exam history' });
  const entries = historyDialog.locator('.exam-history-entry');
  await expect(entries).toHaveCount(3);
  await expect(entries.first()).toContainText('100.0%');
  await expect(entries.first()).not.toContainText('Personal best');
  await expect(entries.last()).toContainText('Personal best');
  await captureDialog(page, 'Final exam history', 'exam-history-best', testInfo);
  await entries.nth(1).click();
  // An unfinished exam reviews its recorded answers read-only, from the saved snapshot.
  await expect(historyDialog.getByRole('button', { name: 'Mistakes (1)' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(historyDialog.locator('article')).toHaveCount(1);
  await expect(historyDialog.locator('article')).toContainText('draft answer');
  await historyDialog.getByRole('button', { name: `All answers (${count})` }).click();
  await expect(historyDialog.locator('article')).toHaveCount(Math.min(count, 8));
  await expect(historyDialog.getByRole('textbox')).toHaveCount(0);
  await captureDialog(page, 'Final exam history', 'exam-history-review', testInfo);
  await historyDialog.getByRole('button', { name: 'All exams' }).click();
  await expect(entries).toHaveCount(3);
  await page.keyboard.press('Escape');
  await page.getByRole('link', { name: 'Home', exact: true }).click();
  await page.getByRole('button', { name: 'Practice', exact: true }).click();
  await expect(page).toHaveURL(/packs\/synthetic-pack\/session/);
  const practice = (await rows<Session>(page, 'sessions')).find(
    (session) => session.status === 'active',
  )!;
  expect(practice.config).toMatchObject({
    packActivity: 'practice',
    selection: 'random',
    unlimited: true,
  });
  expect(new Set(practice.questions.flatMap((q) => q.targets.map((word) => word.id))).size).toBe(
    10,
  );
});

test('exam results show performance, snapshot answers and targeted practice on desktop and phones', async ({
  page,
}, testInfo) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const fixture = refinementFixture();
  const members = fixture.words.filter(
    (word) => !word.archived && word.packIds.includes(fixture.packs[0].id),
  );
  const pack = fixture.packs[0];
  const config = finalExamConfig(fixture.settings.config, pack.id, members);
  const questions = generateQuestions(members, config, 32, undefined, {
    officialExam: true,
    examples: fixture.examples,
  });
  const session: Session = {
    id: 'failed-final-exam',
    seed: 32,
    config,
    questions,
    index: questions.length - 1,
    status: 'completed',
    officialExam: { packId: pack.id, contents: packContents(members, fixture.examples) },
    startedAt: members[0].createdAt,
    endedAt: members[0].createdAt,
    hintedQuestionIds: [],
    resolved: [],
    planned: questions.length,
  };
  const incorrect = new Set([
    questions.find((q) => q.exercise === 'ja-en-type')!.id,
    questions.find((q) => q.exercise === 'sentence-completion')!.id,
  ]);
  fixture.sessions = [session, ...fixture.sessions];
  fixture.attempts = [
    ...fixture.attempts,
    ...questions.map((q): Attempt => ({
      id: `attempt-${q.id}`,
      questionId: q.id,
      sessionId: session.id,
      vocabularyId: q.targets[0].id,
      exercise: q.exercise,
      variant: q.exercise,
      skill: q.skill,
      prompt: q.prompt,
      expected: q.expected,
      answer: incorrect.has(q.id) ? 'my wrong answer' : q.expected[0],
      result: incorrect.has(q.id) ? 'incorrect' : 'correct',
      phase: 'initial',
      hint: false,
      reveal: false,
      durationMs: 2000,
      timestamp: session.startedAt,
    })),
  ];
  await seedPack(page, fixture);
  const href = `/packs/${pack.id}/session?session=${session.id}`;
  await page.goto(href);
  await expect(page.getByRole('heading', { name: 'Exam not passed', exact: true })).toBeVisible();
  await expect(page.locator('.exam-metrics')).toContainText('12m 42s');
  await expect(page.locator('.exam-metrics')).toContainText(String(members.length));
  await expect(page.getByRole('heading', { name: 'Performance by exercise' })).toBeVisible();
  await page.getByRole('button', { name: 'Review mistakes' }).click();
  const mistakes = page.getByRole('dialog', { name: 'Mistakes' });
  await expect(mistakes.locator('article')).toHaveCount(2);
  await expect(mistakes).toContainText('my wrong answer');
  await page.keyboard.press('Escape');
  await expect(page.getByText('Pack learned', { exact: true })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('exam-failed-desktop.png'), fullPage: true });
  await page.getByRole('button', { name: 'Review all answers' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByRole('dialog').locator('article')).toHaveCount(members.length);
  await expect(page.getByRole('dialog')).toContainText(/correct/i);
  await page.screenshot({ path: testInfo.outputPath('exam-answers-desktop.png') });
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.screenshot({ path: testInfo.outputPath('exam-failed-mobile.png'), fullPage: true });
  await page.getByRole('button', { name: 'Review all answers' }).click();
  await page.screenshot({ path: testInfo.outputPath('exam-answers-mobile.png') });
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'Practice mistakes' }).click();
  await expect(page.locator('.question-area')).toBeVisible();
  const practice = (await rows<Session>(page, 'sessions')).find((s) => s.status === 'active')!;
  expect(practice.config).toMatchObject({
    mode: 'practice',
    packActivity: 'practice',
    packIds: [pack.id],
  });
  expect(practice.questions.map((q) => [q.targets[0].id, q.exercise]).sort()).toEqual(
    questions
      .filter((q) => incorrect.has(q.id))
      .map((q) => [q.targets[0].id, q.exercise])
      .sort(),
  );
  await expect(page.getByRole('button', { name: 'Reveal answer', exact: true })).toBeVisible();
  expect(
    (await rows<Attempt>(page, 'attempts')).filter((attempt) => attempt.sessionId === session.id),
  ).toHaveLength(questions.length);
});
test('protected custom exams resume older feedback and advance choice, skip, and matching once', async ({
  page,
}) => {
  const fixture = refinementFixture();
  const words = fixture.words.filter((word) => !word.archived);
  const config = {
    ...defaultConfig,
    mode: 'exam' as const,
    feedbackMode: 'deferred' as const,
    unlimited: false,
    exercises: ['ja-en-type', 'ja-en-choice', 'matching'] as Session['config']['exercises'],
  };
  const make = (id: Session['config']['exercises'][number], wordIndex: number) => ({
    ...registry[id].generate(words[wordIndex], words.slice(wordIndex), seeded(24), config, 2),
    phase: 'initial' as const,
  });
  const [first, choice, skip, next, matching] = [
    make('ja-en-type', 0),
    make('ja-en-choice', 1),
    make('ja-en-type', 2),
    make('ja-en-type', 3),
    make('matching', 4),
  ];
  const session: Session = {
    id: 'legacy-confirmation',
    config,
    seed: 24,
    startedAt: words[0].createdAt,
    status: 'active',
    index: 0,
    resolved: [first.targets[0].id],
    hintedQuestionIds: [],
    questions: [first, choice, skip, next, matching],
    planned: 4 + matching.targets.length,
  };
  const saved: Attempt = {
    id: 'legacy-submission',
    questionId: first.id,
    sessionId: session.id,
    vocabularyId: first.targets[0].id,
    exercise: first.exercise,
    variant: first.exercise,
    skill: first.skill,
    prompt: first.prompt,
    expected: first.expected,
    answer: first.expected[0],
    result: 'correct',
    phase: 'initial',
    hint: false,
    reveal: false,
    durationMs: 1,
    timestamp: session.startedAt,
  };
  session.feedback = saved;
  const mental = make('mental', 0);
  const self = {
    ...session,
    id: 'self-assessment-history',
    status: 'completed' as const,
    feedback: undefined,
    config: { ...config, mode: 'assessment' as const, assessmentKind: 'self-assessed' as const },
    questions: [mental],
    planned: 1,
  };
  fixture.settings.shortcuts = { skip: ['Alt+KeyK'] };
  fixture.sessions = [session, self];
  fixture.attempts = [
    saved,
    {
      ...saved,
      id: 'self-rating',
      sessionId: self.id,
      questionId: mental.id,
      exercise: 'mental',
      variant: 'mental',
      result: 'self-assessed',
      assessment: 'knew',
      prompt: mental.prompt,
      expected: mental.expected,
    },
  ];
  await seedPack(page, fixture);
  const href = '/practice?session=legacy-confirmation';
  await page.goto(href);
  await expect(page.locator('.answer-options')).toBeVisible();
  expect(
    (await rows<Attempt>(page, 'attempts')).filter((a) => a.sessionId === session.id),
  ).toHaveLength(1);
  await page
    .locator('.answer-options')
    .getByRole('button', { name: choice.targets[0].meanings[0], exact: true })
    .click();
  await expect(page.locator('.question-prompt')).toContainText(skip.prompt);
  await expect(page.getByRole('button', { name: 'Skip', exact: true }).locator('kbd')).toHaveText(
    'Alt+K',
  );
  await page.keyboard.down('Alt');
  await page.keyboard.down('k');
  await expect(page.locator('.question-prompt')).toContainText(next.prompt);
  await page.keyboard.down('k');
  await page.keyboard.up('k');
  await page.keyboard.up('Alt');
  await expect(page.locator('.question-prompt')).toContainText(next.prompt);
  await page.getByLabel('Your answer').fill(next.expected[0]);
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.locator('.matching-board')).toBeVisible();
  for (const word of matching.targets) {
    await page
      .locator('.matching-board')
      .getByRole('button', { name: word.japanese, exact: true })
      .click();
    await page
      .locator('.matching-board')
      .getByRole('button', {
        name: matching.choices.find((c) => c.id !== word.id)!.label,
        exact: true,
      })
      .click();
    await expect(page.locator('.feedback, .incorrect-choice, .matched')).toHaveCount(0);
  }
  // F01: an explicitly skipped target is a submitted answer, so the exam is complete.
  await expect(page.getByRole('heading', { name: 'Exam completed' })).toBeVisible();
  await expect(page.locator('.exam-metrics').getByText('Skipped', { exact: true })).toBeVisible();
  await expect(page.locator('.exam-metrics').getByText('Unanswered', { exact: true })).toHaveCount(
    0,
  );
  expect(
    (await rows<Attempt>(page, 'attempts')).filter((a) => a.sessionId === session.id),
  ).toHaveLength(session.planned);
  await expect(page.getByRole('link', { name: 'Return to Practice' })).toBeVisible();
  await page.goto('/practice?session=self-assessment-history');
  await expect(page.getByRole('heading', { name: 'Exam completed' })).toBeVisible();
  await expect(page.locator('.exam-score-line, .exam-performance')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Practice mistakes' })).toHaveCount(0);
});
test('mobile pack preparation credits manual acceptance, resumes feedback and unlocks the exam', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 412, height: 892 });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { bottom: 24 } });
  const fixture = refinementFixture();
  fixture.words = fixture.words.slice(0, 2);
  fixture.examples = [];
  fixture.packs[0].lastLearningAt = fixture.words[0].createdAt;
  fixture.attempts = [];
  fixture.sessions = [];
  const config = { ...defaultConfig, adaptive: false, acceptKana: false, count: 2, maxRetries: 0 };
  const [first, second] = fixture.words;
  const questions = [];
  for (const word of fixture.words) {
    for (const exercise of packExercises.filter(
      (id) => registry[id].eligible(word, fixture.words) && (word !== first || id !== 'reading'),
    )) {
      const question = registry[exercise].generate(word, fixture.words, seeded(8), config, 2);
      questions.push(question);
      fixture.attempts.push({
        id: question.id,
        sessionId: 'old-evidence',
        vocabularyId: word.id,
        questionId: question.id,
        exercise,
        variant: exercise,
        skill: question.skill,
        prompt: question.prompt,
        expected: question.expected,
        answer: question.expected[0],
        result: exercise === 'mental' ? 'self-assessed' : 'correct',
        assessment: exercise === 'mental' ? 'knew' : undefined,
        readingAssisted: false,
        hint: false,
        reveal: exercise === 'mental',
        durationMs: 1,
        timestamp: word.createdAt,
        progressionPolicy: 'weighted-v1',
      });
    }
  }
  fixture.sessions.push({
    id: 'old-evidence',
    config,
    questions,
    seed: 8,
    startedAt: first.createdAt,
    endedAt: first.createdAt,
    status: 'completed',
    index: questions.length,
    resolved: [],
    hintedQuestionIds: [],
    planned: questions.length,
  });
  await seedPack(page, fixture);
  await page.goto('/vocabulary');
  const flag = (word: Word) =>
    page.getByRole('button', { name: new RegExp(`Mark ${word.japanese} as difficult`) });
  const choice = page.getByRole('dialog', {
    name: 'Remove automatically after a correct-answer streak?',
  });
  await flag(first).click();
  await expect(choice).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(flag(first)).toHaveAttribute('aria-pressed', 'false');
  await flag(first).click();
  await choice.getByRole('button', { name: 'Yes', exact: true }).click();
  await flag(second).click();
  await choice.getByRole('button', { name: 'No', exact: true }).click();
  await expect
    .poll(async () =>
      (await rows<Word>(page, 'words')).map((word) => word.difficultyRecovery?.enabled).sort(),
    )
    .toEqual([false, true]);

  await page.getByRole('link', { name: 'Home', exact: true }).click();
  await page.getByRole('button', { name: 'Practice', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Kanji reading', exact: true })).toBeVisible();
  const original = page.url();
  const question = page.locator('.question-area');
  const header = page.locator('.exercise-header');
  const input = page.getByLabel('Your answer');
  await expect(input).toBeVisible();
  await page.screenshot({ path: info.outputPath('mobile-pack-preparation.png') });
  const box = (await question.boundingBox())!;
  expect((await header.boundingBox())!.y).toBeLessThan(box.y);
  await expect(page.getByRole('list', { name: 'Group learning steps' })).toHaveCount(0);
  expect(
    (await header.getByRole('button', { name: 'Save & exit', exact: true }).boundingBox())!.height,
  ).toBeGreaterThanOrEqual(44);
  await input.focus();
  await page.setViewportSize({ width: 412, height: 430 });
  await expect(input).toBeFocused();
  const check = page.getByRole('button', { name: 'Check answer', exact: true });
  const checkBox = (await check.boundingBox())!;
  expect(checkBox.y + checkBox.height).toBeLessThanOrEqual(430 - 24);
  await input.fill('つづき');
  expect(await page.evaluate(() => scrollY)).toBe(0);
  await page.screenshot({ path: info.outputPath('mobile-pack-preparation-keyboard.png') });
  await check.click();
  await expect(page.locator('.feedback-incorrect')).toBeVisible();
  await page.getByRole('button', { name: 'Accept manually', exact: true }).click();
  await expect(page.locator('.feedback-correct')).toContainText('Accepted manually');
  await page.setViewportSize({ width: 412, height: 892 });
  await page.screenshot({ path: info.outputPath('mobile-pack-preparation-feedback.png') });
  await page.getByRole('button', { name: 'Save & exit', exact: true }).click();
  await expect(page).toHaveURL(/packs\/synthetic-pack$/);
  await page.getByRole('link', { name: 'Home', exact: true }).click();
  await page.getByRole('button', { name: 'Resume practice', exact: true }).click();
  await expect(page).toHaveURL(original);
  await page.reload();
  await expect(page).toHaveURL(original);
  await expect(page.locator('.feedback-correct')).toBeVisible();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Session results' })).toBeVisible();
  await expect(
    page.locator('.results-metrics').getByText('Exam preparation', { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Word progress' })).toBeVisible();
  const gain = page.locator('.results-metrics small.result-correct');
  await expect(
    page.locator('.results-metrics > div').filter({ hasText: 'Accuracy' }),
  ).toContainText('100%');
  await expect(gain).toHaveText(/^\+\d+(?:\.\d{1,2})?% this session$/);
  expect(
    (await rows<Word>(page, 'words')).find((word) => word.id === first.id)?.readings,
  ).not.toContain('つづき');
  await page.screenshot({ path: info.outputPath('mobile-pack-session-results.png') });
  await expect(page.locator('.word-progress-row')).toHaveCount(1);
  await expect(page.locator('.word-progress-row')).toContainText(first.japanese);
  await expect(page.locator('.word-progress-row .result-correct')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Return to pack' })).toHaveAttribute(
    'href',
    '/packs/synthetic-pack',
  );
  await expect(page.getByRole('button', { name: 'Practice difficult words' })).toBeEnabled();

  await page.getByRole('button', { name: 'Take exam', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Final exam', exact: true })).toBeVisible();
  expect(await rows<Session>(page, 'sessions')).not.toContainEqual(
    expect.objectContaining({ status: 'active' }),
  );
  await page.screenshot({ path: info.outputPath('mobile-exam-entrance.png') });
  await page.getByRole('button', { name: 'Begin exam' }).click();
  await expect(page.locator('.question-area')).toBeVisible();
  expect(page.url()).not.toBe(original);
  const sessions = await rows<Session>(page, 'sessions');
  const exam = sessions.find((session) => session.status === 'active')!;
  expect(exam.officialExam).toMatchObject({ packId: fixture.packs[0].id });
  expect(exam.config).toMatchObject({ packActivity: 'exam', feedbackMode: 'deferred' });
});

test('desktop Word building uses shortcuts and keeps session actions above long progress results', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const fixture = refinementFixture();
  const packId = fixture.packs[0].id;
  fixture.words = starterWords()
    .slice(0, 13)
    .map((w) => ({ ...w, packIds: [packId] }));
  fixture.words[0].manuallyDifficult = true;
  const current = {
    ...fixture.words[11],
    japanese: 'まま',
    reading: 'まま',
    meanings: ['As it is'],
  };
  fixture.words[11] = current;
  fixture.attempts = [];
  const config = {
    ...defaultConfig,
    adaptive: false,
    count: fixture.words.length,
    packIds: [packId],
    packActivity: 'practice' as const,
    exercises: ['word-building' as const],
    maxRetries: 0,
  };
  const id = 'desktop-word-building';
  const questions = fixture.words.map((word, i) =>
    registry['word-building'].generate(word, [], seeded(i + 1), config, 1),
  );
  for (const q of questions.slice(0, 11))
    fixture.attempts.push({
      id: q.id,
      sessionId: id,
      vocabularyId: q.targets[0].id,
      questionId: q.id,
      exercise: q.exercise,
      variant: q.exercise,
      skill: q.skill,
      prompt: q.prompt,
      expected: q.expected,
      answer: q.expected[0],
      result: q === questions[0] ? 'incorrect' : 'correct',
      phase: 'initial',
      hint: false,
      reveal: false,
      durationMs: 1,
      timestamp: fixture.words[0].createdAt,
    });
  fixture.sessions = [
    {
      id,
      config,
      questions,
      seed: 1,
      startedAt: fixture.words[0].createdAt,
      status: 'active',
      index: 11,
      resolved: [],
      hintedQuestionIds: [],
      planned: questions.length,
    },
  ];
  await seedPack(page, fixture);
  const url = '/packs/' + packId + '/session?session=' + id;
  await page.goto(url);
  const q = questions[11];
  const tiles = page.locator('.word-building-tiles button');
  const answer = page.locator('.word-building-answer');
  const select = (i: number) => page.keyboard.press(String((i + 1) % 10));
  const indices = q.tiles!.flatMap((tile, i) => (tile === 'ま' ? [i] : []));
  await expect(page.getByRole('heading', { name: 'Word building', exact: true })).toBeVisible();
  await expect(tiles.locator('.word-building-character')).toHaveText(q.tiles!);
  await expect(page.getByLabel('Your answer')).toHaveCount(0);
  expect((await tiles.first().boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await select(indices[0]);
  await expect(answer.locator('.word-building-character')).toHaveText(['ま']);
  await select(indices[0]);
  await expect(answer.locator('.word-building-character')).toHaveText(['ま']);
  await select(indices[1]);
  await expect(answer.locator('.word-building-character')).toHaveText(['ま', 'ま']);
  await page.screenshot({ path: info.outputPath('word-building-desktop.png') });
  await page.keyboard.press('Backspace');
  await expect(answer.locator('.word-building-character')).toHaveText(['ま']);
  await page.getByRole('button', { name: 'Save & exit' }).click();
  await expect(page).toHaveURL(new RegExp(`/packs/${packId}$`));
  await page.goto(url);
  await expect(tiles.locator('.word-building-character')).toHaveText(q.tiles!);
  await page.keyboard.press('Alt+r');
  await expect(page.locator('.feedback-revealed')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Pronounce word' })).toBeVisible();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(tiles.locator('.word-building-character')).toHaveText(q.tiles!);
  for (const index of indices) await select(index);
  await page.keyboard.press('Enter');
  await expect(page.locator('.feedback-correct')).toBeVisible();

  await page.getByRole('button', { name: 'Finish session', exact: true }).click();
  await confirmDialog(page);
  await expect(page.getByRole('heading', { name: 'Session results' })).toBeVisible();
  const metrics = page.locator('.results-metrics > div');
  await expect(metrics).toHaveText([
    /Accuracy/,
    /Words practiced/,
    /Exam preparation/,
    /Study time/,
  ]);
  await expect(metrics.nth(2).locator('small.result-correct')).toHaveText(
    /^\+\d+(?:\.\d{1,2})?% this session$/,
  );
  const [first, second, third, fourth] = await Promise.all(
    [0, 1, 2, 3].map((i) => metrics.nth(i).boundingBox()),
  );
  expect(first!.y).toBe(second!.y);
  expect(third!.y).toBe(fourth!.y);
  expect(third!.y).toBeGreaterThan(first!.y);
  expect([second, third, fourth].map((box) => box!.width)).toEqual(Array(3).fill(first!.width));

  const progress = page.locator('.word-progress-row');
  await expect(progress).toHaveCount(12);
  await expect(
    progress.filter({ hasText: fixture.words[0].japanese }).locator('.muted'),
  ).toHaveText('0%');
  await expect(page.getByRole('button', { name: 'Practice difficult words' })).toBeEnabled();
  await expect(progress.filter({ hasText: 'As it is' }).locator('.result-correct')).toHaveText(
    '+24%',
  );
  const row1 = (await progress.nth(0).boundingBox())!;
  const row2 = (await progress.nth(1).boundingBox())!;
  expect(row1.y).toBe(row2.y);
  expect(row1.x).toBeLessThan(row2.x);
  await page.screenshot({ path: info.outputPath('word-progress-desktop.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(progress).toHaveCount(12);
  const narrow1 = (await progress.nth(0).boundingBox())!;
  const narrow2 = (await progress.nth(1).boundingBox())!;
  expect(narrow1.x).toBe(narrow2.x);
  expect(narrow1.y).toBeLessThan(narrow2.y);
  const actions = (await page.locator('.results-actions').boundingBox())!;
  expect(actions.y + actions.height).toBeLessThan(narrow1.y);
  expect(actions.y + actions.height).toBeLessThan(844);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('word-progress-mobile.png') });
  await page.reload();
  await expect(progress).toHaveCount(12);
  await expect(progress.filter({ hasText: 'As it is' }).locator('.result-correct')).toHaveText(
    '+24%',
  );
});

test('A24: keyboard submission works immediately after a pointer Undo in a large library', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const fixture = refinementFixture();
  const packId = fixture.packs[0].id;
  const [template] = starterWords();
  const current = {
    ...template,
    id: 'a24-target',
    japanese: 'まま',
    reading: 'まま',
    meanings: ['As it is'],
    packIds: [packId],
  };
  // A large library makes the Undo availability query (it hashes the whole library) slower
  // than the session query, which is when the pointer-focused Undo button used to linger.
  const library = Array.from({ length: 4000 }, (_, i) => ({
    ...template,
    id: `a24-library-${i}`,
    japanese: `語${i}`,
    meanings: [`synthetic meaning ${i}`],
    packIds: [],
  }));
  fixture.words = [current, ...library];
  fixture.attempts = [];
  fixture.examples = [];
  const config = {
    ...defaultConfig,
    adaptive: false,
    count: 1,
    packIds: [packId],
    packActivity: 'practice' as const,
    exercises: ['word-building' as const],
    maxRetries: 0,
  };
  const q = registry['word-building'].generate(current, [], seeded(3), config, 1);
  fixture.sessions = [
    {
      id: 'a24',
      config,
      questions: [q],
      seed: 1,
      startedAt: current.createdAt,
      status: 'active',
      index: 0,
      resolved: [],
      hintedQuestionIds: [],
      planned: 1,
    },
  ];
  await seedPack(page, fixture);
  await page.goto('/packs/' + packId + '/session?session=a24');
  // A slower device widens the interval between the session and Undo availability updates.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const tiles = page.locator('.word-building-tiles button');
  await expect(tiles.locator('.word-building-character')).toHaveText(q.tiles!);
  const indices = q.tiles!.flatMap((tile, i) => (tile === 'ま' ? [i] : []));
  for (let round = 0; round < 3; round++) {
    await page.keyboard.press('Alt+r');
    await expect(page.locator('.feedback-revealed')).toBeVisible();
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    // On the frame the question returns, Enter must reach the shortcut dispatcher: a focused,
    // still-mounted Undo button would take it as a second Undo and the answer would be lost.
    const focused = await page.waitForFunction(
      () => !document.querySelector('.feedback') && `focus:${document.activeElement?.textContent}`,
      undefined,
      { polling: 'raf' },
    );
    expect(await focused.jsonValue()).not.toMatch(/^focus:Undo/);
    await expect(tiles.locator('.word-building-character')).toHaveText(q.tiles!);
    for (const index of indices) await page.keyboard.press(String((index + 1) % 10));
    await page.keyboard.press('Enter');
    await expect(page.locator('.feedback-correct')).toBeVisible();
    await expect(page.getByText('Undo unavailable', { exact: false })).toHaveCount(0);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(page.locator('.feedback')).toHaveCount(0);
  }
  const saved = await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const open = indexedDB.open('kotoba');
        open.onsuccess = () => {
          const request = open.result.transaction('attempts').objectStore('attempts').count();
          request.onsuccess = () => resolve(request.result);
        };
      }),
  );
  expect(saved).toBe(0);
});

test('A24: Enter after a pointer Skip submits the next Word building answer in an exam', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const fixture = refinementFixture();
  const packId = fixture.packs[0].id;
  const words = starterWords()
    .slice(0, 2)
    .map((w) => ({ ...w, packIds: [packId] }));
  words[1] = { ...words[1], japanese: 'まま', reading: 'まま', meanings: ['As it is'] };
  fixture.words = words;
  fixture.attempts = [];
  const config = {
    ...defaultConfig,
    adaptive: false,
    mode: 'exam' as const,
    feedbackMode: 'deferred' as const,
    count: 2,
    exercises: ['word-building' as const],
    maxRetries: 0,
  };
  const questions = words.map((w, i) =>
    registry['word-building'].generate(w, [], seeded(i + 1), config, 1),
  );
  fixture.sessions = [
    {
      id: 'a24-skip',
      config,
      questions,
      seed: 1,
      startedAt: words[0].createdAt,
      status: 'active',
      index: 0,
      resolved: [],
      hintedQuestionIds: [],
      planned: 2,
    },
  ];
  await seedPack(page, fixture);
  await page.goto('/practice?session=a24-skip');
  const tiles = page.locator('.word-building-tiles button');
  await expect(tiles.locator('.word-building-character')).toHaveText(questions[0].tiles!);
  await page.getByRole('button', { name: 'Skip', exact: true }).click();
  await expect(tiles.locator('.word-building-character')).toHaveText(questions[1].tiles!);
  const q = questions[1];
  for (const index of q.tiles!.flatMap((tile, i) => (tile === 'ま' ? [i] : [])))
    await page.keyboard.press(String((index + 1) % 10));
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Exam completed' })).toBeVisible();
  const attempts = await page.evaluate(
    () =>
      new Promise<{ result: string; answer: string }[]>((resolve) => {
        const open = indexedDB.open('kotoba');
        open.onsuccess = () => {
          const request = open.result.transaction('attempts').objectStore('attempts').getAll();
          request.onsuccess = () => resolve(request.result);
        };
      }),
  );
  expect(attempts.map((a) => a.result).sort()).toEqual(['correct', 'skipped']);
});

test.describe('touch Word building', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test('keeps tile geometry stable through selection, removal and clearing', async ({
    page,
  }, info) => {
    const fixture = refinementFixture();
    const word = {
      ...fixture.words[0],
      japanese: 'このままで取り戻す',
      meanings: ['Recover it as it is'],
    };
    fixture.words = [word];
    fixture.sessions = [];
    fixture.attempts = [];
    await seedPack(page, fixture);
    await page.goto('/practice?activity=custom');
    const setup = page.getByRole('dialog');
    await setup.getByLabel('Choose exercises adaptively').uncheck();
    const checked = setup.locator('.setup-exercises input:checked');
    while (await checked.count()) await checked.first().uncheck();
    await setup.getByLabel('Word building', { exact: true }).check();
    await setup.getByRole('button', { name: 'Start practice', exact: true }).tap();
    const tiles = page.locator('.word-building-tiles button');
    const answer = page.locator('.word-building-answer');
    const check = page.getByRole('button', { name: 'Check answer', exact: true });
    const first = tiles.first();
    await expect(first).toBeVisible();
    const tileBox = (await first.boundingBox())!;
    expect(tileBox.height).toBeGreaterThanOrEqual(44);
    expect(tileBox.width).toBeGreaterThanOrEqual(44);
    await expect(check).toBeDisabled();
    const active = (await rows<Session>(page, 'sessions')).find((s) => s.status === 'active')!;
    const q = active.questions[0];
    const available = [...q.tiles!];
    for (const part of characters(word.japanese)) {
      const i = available.indexOf(part);
      await tiles.nth(i).tap();
      available[i] = '';
    }
    await expect(answer.locator('.word-building-character')).toHaveText(characters(word.japanese));
    await expect(page.locator('.practice-active kbd:visible')).toHaveCount(0);
    expect((await first.boundingBox())!).toEqual(tileBox);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await expect(page.getByLabel('Your answer')).toHaveCount(0);
    await page.screenshot({ path: info.outputPath('word-building-mobile.png') });
    await answer.getByRole('button', { name: 'Remove す' }).tap();
    await expect(answer.locator('.word-building-character')).toHaveText(
      characters(word.japanese).slice(0, -1),
    );
    await page.getByRole('button', { name: 'Clear answer' }).tap();
    await expect(answer.getByRole('button')).toHaveCount(0);
    await expect(check).toBeDisabled();
    await first.tap();
    await check.tap();
    await expect(page.locator('.feedback-incorrect')).toBeVisible();
  });
});
