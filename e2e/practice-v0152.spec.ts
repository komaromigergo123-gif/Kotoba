import { plannedCount, type Attempt, type Session } from '../src/domain/models';
import { registry, seeded } from '../src/practice/exercises';
import { examReadyFixture, rows, seedPack } from './exam-fixture';
import { expect, restrictExercises, test, type Page } from './fixtures';

async function fixture(page: Page, scoped = false) {
  const data = examReadyFixture(12);
  data.attempts = [];
  data.sessions = [];
  data.words.forEach((word, i) => {
    word.manuallyDifficult = i < 4;
  });
  data.settings.config = {
    ...data.settings.config,
    adaptive: true,
    exercises: ['ja-en-type'],
    count: 12,
    maxRetries: 1,
    unlimited: true,
  };
  if (scoped) {
    data.settings.config.packIds = [data.packs[0].id];
    const outside = data.words.at(-1)!;
    outside.packIds = [data.packs[1].id];
    outside.manuallyDifficult = true;
  }
  await seedPack(page, data);
  return data;
}

async function current(page: Page) {
  return (await rows<Session>(page, 'sessions')).find((session) => session.status === 'active')!;
}

async function progress(page: Page, position: number, total: number, completed: number) {
  await expect(page.locator('.exercise-count')).toHaveText(`${position} / ${total}`);
  const bar = page.getByRole('progressbar', { name: /progress/ });
  await expect(bar).toHaveAttribute('value', String(completed));
  await expect(bar).toHaveAttribute('max', String(total));
}

async function answer(page: Page, value: string) {
  await page.getByRole('textbox', { name: 'Your answer' }).fill(value);
  await page.getByRole('button', { name: 'Check answer', exact: true }).click();
}

const advance = (page: Page) => page.getByRole('button', { name: 'Continue', exact: true }).click();

test('difficult practice uses ten questions and repeats from the current pool', async ({
  page,
}, info) => {
  const data = await fixture(page, true);
  await page.goto('/practice');
  // v0.16.1: Difficult words options opens the setup, which starts library-wide; this run
  // restricts it to one pack and Type the meaning (Practice's options since v0.16.3).
  await page.getByRole('button', { name: 'Difficult words options' }).click();
  const setup = page.getByRole('dialog', { name: 'Difficult words' });
  await setup.getByLabel('Selected packs').check();
  await setup.getByRole('group', { name: 'Packs' }).getByLabel(data.packs[0].name).check();
  await restrictExercises(setup, ['Type the meaning']);
  await setup.getByRole('button', { name: 'Start practice' }).click();

  await progress(page, 1, 10, 0);
  const started = await current(page);
  const packBefore = await rows(page, 'packLearning');
  for (let i = 0; i < 10; i++) {
    await progress(page, i + 1, 10, i);
    const saved = await current(page);
    const question = saved.questions[saved.index];
    expect(question.phase).toBe('initial');
    if (i === 0) await page.getByRole('button', { name: 'Show reading', exact: true }).click();
    await answer(page, question.expected[0]);
    await progress(page, i + 1, 10, i + 1);
    await advance(page);
  }
  await expect(page.getByRole('heading', { name: 'Session results' })).toBeVisible();
  const completed = (await rows<Session>(page, 'sessions')).find(({ id }) => id === started.id)!;
  expect(completed.questions).toHaveLength(10);
  expect(completed.status).toBe('completed');
  expect(await rows<Attempt>(page, 'attempts')).toHaveLength(10);
  expect(await rows(page, 'packLearning')).toEqual(packBefore);
  await expect(page.getByRole('link', { name: 'Return to Practice' })).toBeVisible();
  const repeatAction = page.getByRole('button', { name: /^Practice difficult words again/ });
  await expect(repeatAction).toHaveAccessibleName(/^Practice difficult words again(?! \()/);
  // The count is its own result card since v0.17.1, never repeated on the button.
  const left = page
    .locator('.results-metrics > div')
    .filter({ hasText: 'Difficult words' })
    .locator('strong');
  await expect(left).toHaveText('4');
  await expect(repeatAction).toBeEnabled();
  await page.screenshot({ path: info.outputPath('difficult-results.png'), fullPage: true });

  // Change eligibility through Vocabulary while the results page stays open in the first tab.
  const vocabulary = await page.context().newPage();
  await vocabulary.goto('/vocabulary');
  for (const [i, word] of data.words.slice(0, 4).entries()) {
    await vocabulary
      .getByRole('button', { name: `Remove difficult marking for ${word.japanese}`, exact: true })
      .click();
    await expect(left).toHaveText(String(3 - i));
  }
  await expect(repeatAction).toBeDisabled();
  // The fifth difficult word belongs to another pack and stays outside the repeat scope.
  await expect(page.getByText('No difficult words to practice')).toBeVisible();
  await page.screenshot({ path: info.outputPath('difficult-results-zero.png'), fullPage: true });
  await vocabulary
    .getByRole('button', { name: `Mark ${data.words[6].japanese} as difficult`, exact: true })
    .click();
  await vocabulary.getByRole('dialog').getByRole('button', { name: 'No', exact: true }).click();
  await expect(left).toHaveText('1');
  await expect(repeatAction).toBeEnabled();
  await vocabulary.close();
  await repeatAction.click();
  await progress(page, 1, 10, 0);
  const repeat = await current(page);
  expect(repeat.id).not.toBe(started.id);
  expect(repeat.config.packIds).toEqual(started.config.packIds);
  expect(repeat.questions).toHaveLength(10);
  expect(repeat.questions.every((question) => question.targets[0].id === data.words[6].id)).toBe(
    true,
  );
  expect(repeat.questions.every((q) => !started.questions.some(({ id }) => id === q.id))).toBe(
    true,
  );
});

test('wrong and revealed difficult questions add later retries and survive undo and resume', async ({
  page,
}) => {
  await fixture(page);
  await page.goto('/practice?activity=difficult');
  await restrictExercises(page.getByRole('dialog'), ['Type the meaning']);
  await page.getByRole('dialog').getByRole('button', { name: 'Start practice' }).click();
  await progress(page, 1, 10, 0);
  await answer(page, 'wrong');
  await progress(page, 1, 11, 1);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await progress(page, 1, 10, 0);
  expect(await rows(page, 'attempts')).toHaveLength(0);
  await answer(page, 'wrong');
  await advance(page);
  await progress(page, 2, 11, 1);
  await page.getByRole('button', { name: 'Reveal answer', exact: true }).click();
  await progress(page, 2, 12, 2);
  const saved = await current(page);
  const retries = saved.questions.filter((q) => q.phase === 'corrective');
  expect(retries.map((q) => q.retryOf)).toEqual([saved.questions[0].id, saved.questions[1].id]);
  expect(retries.map((q) => saved.questions.indexOf(q))).toEqual([4, 5]);
  await page.getByRole('button', { name: 'Save & exit' }).click();
  await page.getByRole('link', { name: /Resume practice/ }).click();
  await progress(page, 2, 12, 2);
  expect(await current(page)).toEqual(saved);
  await advance(page);
  for (let index = 2; index < 12; index++) {
    await progress(page, index + 1, 12, index);
    const active = await current(page);
    await answer(page, active.questions[index].expected[0]);
    await advance(page);
  }
  await expect(page.getByRole('heading', { name: 'Session results' })).toBeVisible();
  const attempts = await rows<Attempt>(page, 'attempts');
  expect(attempts).toHaveLength(12);
  expect(attempts.filter((a) => a.phase === 'corrective')).toHaveLength(2);
  expect(attempts.every((a) => a.sessionId === saved.id)).toBe(true);
});

test('matching support never advances the scored counter or sends it backwards on completion', async ({
  page,
}) => {
  const fixture = examReadyFixture(8);
  const config = { ...fixture.settings.config, exercises: ['matching' as const], count: 3 };
  const board = registry.matching.generate(fixture.words[0], fixture.words, seeded(22), config, 4);
  board.matchingSupportIds = board.targets.slice(2).map(({ id }) => id);
  const next = registry['ja-en-type'].generate(
    fixture.words[6],
    fixture.words,
    seeded(23),
    config,
    1,
  );
  const questions = [board, next];
  fixture.sessions = [
    {
      id: 'matching-counter',
      config,
      questions,
      seed: 22,
      startedAt: fixture.words[0].createdAt,
      status: 'active',
      index: 0,
      resolved: [],
      hintedQuestionIds: [],
      planned: plannedCount(questions),
    },
  ];
  fixture.attempts = [];
  await seedPack(page, fixture);
  await page.goto('/practice?session=matching-counter');
  await progress(page, 1, 3, 0);
  for (const [i, word] of board.targets.entries()) {
    await page.locator('.japanese-card').filter({ hasText: word.japanese }).click();
    await page.locator('.match-meaning').filter({ hasText: word.meanings[0] }).click();
    await progress(page, Math.min(i + 2, 2), 3, Math.min(i + 1, 2));
  }
  await expect(page.locator('.matching-complete')).toBeVisible();
  await page.reload();
  await progress(page, 2, 3, 2);
  await advance(page);
  await progress(page, 3, 3, 2);
});
