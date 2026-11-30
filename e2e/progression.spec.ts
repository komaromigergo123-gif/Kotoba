import { test, expect } from './fixtures';
import { refinementFixture } from './refinement-fixture';
import { registry, seeded } from '../src/practice/exercises';
import { defaultConfig } from '../src/domain/models';

test('official exam resumes, scores incomplete work, and preserves pack preparation', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const fixture = refinementFixture();
  fixture.words = fixture.words.slice(0, 2);
  fixture.attempts = [];
  fixture.sessions = [];
  const config = { ...defaultConfig, adaptive: false, count: 2, maxRetries: 0 };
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
      planned: 2,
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
  await page.goto('/packs');
  await expect(page.getByRole('button', { name: 'Take final exam', exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('pack-preparation-1280.png'), fullPage: true });
  await page.getByRole('button', { name: 'Take final exam', exact: true }).click();
  await expect(page.getByLabel('Your answer')).toBeVisible();
  await page.setViewportSize({ width: 2560, height: 1440 });
  await page.screenshot({ path: info.outputPath('official-exam-2560.png') });
  await expect(page.getByRole('button', { name: 'Reveal answer', exact: true })).toBeHidden();
  await page.getByRole('button', { name: 'Save & exit', exact: true }).click();
  await page.goto('/packs');
  await page.getByRole('button', { name: 'Resume final exam' }).click();
  page.on('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Finish session', exact: true }).click();
  await expect(page.getByText('Incomplete submission', { exact: true })).toBeVisible();
  await expect(
    page.getByText('0 correct · 0 incorrect · 2 unanswered', { exact: true }),
  ).toBeVisible();
  await page.goto('/packs');
  await expect(page.getByRole('button', { name: 'Take final exam', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Take final exam', exact: true }).click();
  for (let index = 0; index < 2; index++) {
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
    await page.getByRole('button', { name: index === 1 ? /See results/ : /Next question/ }).click();
  }
  await expect(page.getByText('Pack learned for these contents', { exact: true })).toBeVisible();
  await page.goto('/packs');
  await expect(page.getByRole('button', { name: 'Retake exam', exact: true })).toBeVisible();
  await expect(page.getByText(/Learned · Best 100.0%/)).toBeVisible();
});
