import { packExercises } from '../src/progression/skills';
import { test, expect, type Page } from './fixtures';
import { refinementFixture } from './refinement-fixture';
import { registry, seeded } from '../src/practice/exercises';
import { defaultConfig, type Session, type Word } from '../src/domain/models';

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
            ['words', 'packs', 'sessions', 'attempts', 'settings', 'packLearning'],
            'readwrite',
          );
          for (const name of ['words', 'packs', 'sessions', 'attempts'] as const)
            for (const row of f[name]) tx.objectStore(name).put(row);
          tx.objectStore('settings').put(f.settings);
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

test('official exam resumes, scores incomplete work, and preserves pack preparation', async ({
  page,
}) => {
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
      registry[exercise].generate(w, fixture.words, seeded(i + 1), config),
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
        variant: q.variant,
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
  await seedPack(page, fixture);
  await page.goto('/packs');
  await expect(page.getByRole('button', { name: 'Take final exam', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Take final exam', exact: true }).click();
  await expect(page.getByLabel('Your answer')).toBeVisible();
  const exam = (await rows<Session>(page, 'sessions')).find(
    (session) => session.status === 'active',
  )!;
  expect(new Set(exam.questions.flatMap((q) => q.targets.map((word) => word.id)))).toEqual(
    new Set(fixture.words.map((word) => word.id)),
  );
  await page.setViewportSize({ width: 2560, height: 1440 });
  await expect(page.getByRole('button', { name: 'Reveal answer', exact: true })).toBeHidden();
  await page.getByRole('button', { name: 'Save & exit', exact: true }).click();
  await page.goto('/packs');
  await page.getByRole('button', { name: 'Resume final exam' }).click();
  page.on('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Finish session', exact: true }).click();
  await expect(page.getByText('Incomplete submission', { exact: true })).toBeVisible();
  await expect(
    page.getByText(`0 correct · 0 incorrect · ${count} unanswered`, { exact: true }),
  ).toBeVisible();
  await page.goto('/packs');
  await expect(page.getByRole('button', { name: 'Take final exam', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Take final exam', exact: true }).click();
  for (let index = 0; index < count; index++) {
    await expect(page.getByLabel('Your answer')).toBeVisible();
    await expect(page.getByLabel('Your answer')).toHaveValue('');
    await expect(page.locator('.feedback-saved')).toBeHidden();
    const expected = await page.evaluate(
      () =>
        new Promise<string>((resolve) => {
          const open = indexedDB.open('kotoba');
          open.onsuccess = () => {
            const db = open.result;
            const tx = db.transaction('sessions');
            const get = tx.objectStore('sessions').getAll();
            get.onsuccess = () => {
              const active = get.result.find((s) => s.status === 'active');
              resolve(active.questions[active.index].expected[0]);
            };
            tx.oncomplete = () => db.close();
          };
        }),
    );
    await page.getByLabel('Your answer').fill(expected);
    await page.getByRole('button', { name: 'Check answer', exact: true }).click();
    await expect(page.locator('.feedback-saved')).toBeVisible();
    await page
      .getByRole('button', { name: index === count - 1 ? /See results/ : /Next question/ })
      .click();
  }
  await expect(page.getByText('Pack learned for these contents', { exact: true })).toBeVisible();
  await page.goto('/packs');
  await expect(page.getByRole('button', { name: 'Retake exam', exact: true })).toBeVisible();
  await expect(page.getByText(/Learned · Best 100.0%/)).toBeVisible();
  await page.getByRole('link', { name: 'Home', exact: true }).click();
  await page.getByRole('button', { name: 'Resume pack', exact: true }).click();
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

test('mobile pack preparation resumes exactly, unlocks the exam and starts fresh in Packs', async ({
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
  await page.getByRole('button', { name: 'Resume pack', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Kanji reading', exact: true })).toBeVisible();
  const original = page.url();
  const question = page.locator('.question-area');
  const actions = page.locator('.session-controls');
  const input = page.getByLabel('Your answer');
  await expect(input).toBeVisible();
  await page.screenshot({ path: info.outputPath('mobile-pack-preparation.png') });
  const box = (await question.boundingBox())!;
  expect((await actions.boundingBox())!.y).toBeGreaterThanOrEqual(box.y + box.height);
  expect(
    (await actions.getByRole('button', { name: 'Save & exit', exact: true }).boundingBox())!.height,
  ).toBeGreaterThanOrEqual(44);
  await input.focus();
  await page.setViewportSize({ width: 412, height: 430 });
  await expect(input).toBeFocused();
  const check = page.getByRole('button', { name: 'Check answer', exact: true });
  const checkBox = (await check.boundingBox())!;
  expect(checkBox.y + checkBox.height).toBeLessThanOrEqual(430 - 24);
  await input.fill(first.reading);
  expect(await page.evaluate(() => scrollY)).toBe(0);
  await page.screenshot({ path: info.outputPath('mobile-pack-preparation-keyboard.png') });
  await check.click();
  await expect(page.locator('.feedback-correct')).toBeVisible();
  await page.setViewportSize({ width: 412, height: 892 });
  await page.screenshot({ path: info.outputPath('mobile-pack-preparation-feedback.png') });
  await page.getByRole('button', { name: 'Save & exit', exact: true }).click();
  await expect(page).toHaveURL(/packs\/synthetic-pack$/);
  await page.getByRole('link', { name: 'Home', exact: true }).click();
  await page.getByRole('button', { name: 'Resume pack', exact: true }).click();
  await page.reload();
  await expect(page).toHaveURL(original);
  await expect(page.locator('.feedback-correct')).toBeVisible();
  await page.getByRole('button', { name: 'See results', exact: false }).click();
  await expect(page.getByRole('heading', { name: 'Session results' })).toBeVisible();
  await expect(page.getByText('Pack preparation', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Return to pack' })).toHaveAttribute(
    'href',
    '/packs/synthetic-pack',
  );
  await expect(page.getByRole('button', { name: 'Practice difficult words' })).toBeEnabled();

  await page.getByRole('link', { name: 'Home', exact: true }).click();
  await page.getByRole('button', { name: 'Resume pack', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Take final exam' })).toBeVisible();
  await page.goto(original);
  await page.getByRole('button', { name: /New session/ }).click();
  await expect(page.locator('.question-area')).toBeVisible();
  expect(page.url()).not.toBe(original);
  const sessions = await rows<Session>(page, 'sessions');
  const fresh = sessions.find((session) => session.status === 'active')!;
  expect(fresh.config).toMatchObject({ packActivity: 'practice', unlimited: true });
  expect(fresh.questions[0].id).not.toBe(
    sessions.find((session) => original.endsWith(session.id))!.questions[0].id,
  );
});
