import { characters } from '../src/domain/characters';
import { generateQuestions } from '../src/practice/engine';
import { defaultConfig } from '../src/domain/models';
import { test, expect, addStarter as starter, readTable, writtenText, type Page } from './fixtures';
import path from 'node:path';
import type { Attempt, Session, Question } from '../src/domain/models';
async function sessions(page: Page): Promise<Session[]> {
  return page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const r = indexedDB.open('kotoba');
        r.onsuccess = () => {
          const db = r.result;
          const tx = db.transaction('sessions');
          const get = tx.objectStore('sessions').getAll();
          get.onsuccess = () => resolve(get.result);
          get.onerror = () => reject(get.error);
          tx.oncomplete = () => db.close();
        };
        r.onerror = () => reject(r.error);
      }),
  );
}
async function configure(page: Page, ids: string[], count = 2) {
  const words = await page.evaluate(
    () =>
      new Promise<any[]>((resolve) => {
        const open = indexedDB.open('kotoba');
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction('words');
          const request = tx.objectStore('words').getAll();
          request.onsuccess = () => resolve(request.result);
          tx.oncomplete = () => db.close();
        };
      }),
  );
  const config = {
    ...defaultConfig,
    adaptive: false,
    exercises: ids as typeof defaultConfig.exercises,
    count,
    maxRetries: 0,
  };
  const questions = generateQuestions(
    words.filter((w) => !w.archived),
    config,
    42,
  );
  const session: Session = {
    id: 'journey-' + Date.now(),
    config,
    questions,
    seed: 42,
    status: 'active',
    startedAt: new Date().toISOString(),
    index: 0,
    resolved: [],
    hintedQuestionIds: [],
    planned: questions.reduce((n, q) => n + q.targets.length, 0),
  };
  await page.evaluate(
    (session) =>
      new Promise<void>((resolve) => {
        const open = indexedDB.open('kotoba');
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction('sessions', 'readwrite');
          tx.objectStore('sessions').put(session);
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
        };
      }),
    session,
  );
  await page.goto('/practice?session=' + session.id);
  await expect(page.locator('.question-area')).toBeVisible();
}
async function answerQuestion(page: Page, q: Question, resolved: string[]) {
  if (q.exercise === 'matching') {
    const target = q.targets.find((w) => !resolved.includes(w.id))!;
    await page.locator('.japanese-card').filter({ hasText: target.japanese }).click();
    const index = q.choices.findIndex((c) => c.id === target.id);
    await page.locator('.matching-board>div').nth(1).locator('button').nth(index).click();
  } else if (q.exercise === 'word-building') {
    const tiles = page.locator('.word-building-tiles button');
    const available = [...q.tiles!];
    for (const part of characters(q.expected[0])) {
      const i = available.indexOf(part);
      await tiles.nth(i).click();
      available[i] = '';
    }
    await page.getByRole('button', { name: 'Check answer', exact: true }).click();
  } else if (q.choices.length) {
    const idx = q.choices.findIndex((c) => c.id === q.targets[0].id);
    await page.keyboard.press(String(idx + 1));
  } else {
    await page.getByRole('textbox', { name: 'Your answer' }).fill(q.expected[0]);
    await page.getByRole('button', { name: 'Check answer', exact: true }).click();
  }
  if (q.exercise !== 'matching') await expect(page.locator('.feedback')).toBeVisible();
}
async function complete(page: Page) {
  for (let i = 0; i < 80; i++) {
    const active = (await sessions(page)).find((s) => s.status === 'active');
    if (!active) break;
    const q = active.questions[active.index];
    if (!active.feedback) {
      await answerQuestion(page, q, active.resolved);
      // Each matching pair saves at once; a completed board then waits for Continue.
      if (q.exercise === 'matching') {
        await expect
          .poll(async () => (await sessions(page)).find((s) => s.id === active.id)?.revision)
          .not.toBe(active.revision);
        continue;
      }
    }
    await page.locator('.feedback').getByRole('button', { name: 'Continue', exact: true }).click();
    await expect
      .poll(async () => {
        const s = (await sessions(page)).find((s) => s.id === active.id);
        return s?.status !== 'active' || !s.feedback;
      })
      .toBeTruthy();
  }
  await expect(page.getByRole('heading', { name: 'Session results' })).toBeVisible();
}
test('first launch offers optional curated content without fake statistics', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Choose a pack to start learning.', { exact: true })).toBeVisible();
  await expect(page.locator('main')).not.toContainText('%');
  await starter(page);
  await expect(page.locator('.exercise-card')).toHaveCount(0);
});
test('vocabulary creation, editing, pack assignment, and detail', async ({ page }) => {
  await page.goto('/vocabulary');
  await page.getByRole('button', { name: 'Add word', exact: true }).click();
  await page.getByLabel('Japanese written form *').fill('空');
  await page.getByLabel('Kana reading *').fill('そら');
  await page.getByLabel('English meanings · one per line *').fill('sky');
  await page.getByRole('button', { name: 'Save word', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Edit 空', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Edit 空', exact: true }).click();
  await page.getByLabel('English meanings · one per line *').fill('sky\nthe sky');
  await page.getByRole('button', { name: 'Save word', exact: true }).click();
  await expect(page.getByText('sky / the sky', { exact: true })).toBeVisible();
  await page.locator('.word-link').click();
  const details = page.getByRole('dialog', { name: 'Vocabulary details' });
  await expect(details.getByRole('heading', { name: 'the sky', exact: true })).toBeVisible();
  await expect(details.getByRole('heading', { name: 'Recent attempts' })).toBeVisible();
});
test('XLSX spreadsheet preview and transactional import', async ({ page }) => {
  await page.goto('/vocabulary');
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await page
    .getByLabel('Vocabulary import file')
    .setInputFiles(path.resolve('examples/vocabulary.xlsx'));
  await expect(page.getByText('2 new', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Confirm import', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Edit 水', exact: true })).toBeVisible();
  await page.locator('.word-link').filter({ hasText: '水' }).click();
  // The sentence is shown as authored, with furigana over its kanji (v0.14.9).
  const sentence = page.locator('.word-examples .learning-sentence');
  await expect(sentence).toBeVisible();
  expect(await writtenText(sentence)).toBe('水を飲みます。');
});
test('matching records attempts per target and completes the round', async ({ page }) => {
  await starter(page);
  await configure(page, ['matching'], 5);
  await expect(page.locator('.japanese-card')).toHaveCount(5);
  await complete(page);
  const metrics = page.locator('.results-metrics > div');
  await expect(metrics.filter({ hasText: 'Accuracy' }).locator('strong')).toHaveText('100%');
  // v0.14.12: session results no longer repeat Words practiced (Statistics keeps it).
  await expect(metrics.filter({ hasText: 'Words practiced' })).toHaveCount(0);
  // v0.16.5: completed Session results offer no Undo, and its shortcut changes nothing there.
  await expect(page.getByRole('button', { name: /^Undo/ })).toHaveCount(0);
  await page.keyboard.press('Alt+z');
  await expect(page.getByRole('heading', { name: 'Session results' })).toBeVisible();
});
test('both multiple-choice variants work with keyboard controls', async ({ page }) => {
  await starter(page);
  await configure(page, ['ja-en-choice', 'en-ja-choice'], 4);
  await expect(page.locator('.answer-card')).toHaveCount(4);
  await complete(page);
  const metrics = page.locator('.results-metrics > div');
  await expect(metrics.filter({ hasText: 'Accuracy' }).locator('strong')).toHaveText('100%');
  await expect(metrics.filter({ hasText: 'Words practiced' })).toHaveCount(0);
});
test('reading accepts kana answers and respects Japanese IME Enter', async ({ page }) => {
  await starter(page);
  await configure(page, ['reading'], 1);
  const input = page.getByRole('textbox', { name: 'Your answer' });
  const s = (await sessions(page)).find((s) => s.status === 'active')!;
  await input.fill(s.questions[0].expected[0]);
  await input.dispatchEvent('compositionstart');
  await input.dispatchEvent('keydown', {
    key: 'Enter',
    code: 'Enter',
    keyCode: 229,
    isComposing: true,
    bubbles: true,
  });
  await expect(page.locator('.feedback')).toHaveCount(0);
  await input.dispatchEvent('compositionend');
  await input.press('Enter');
  await expect(page.locator('.feedback-correct')).toBeVisible();
  await page.keyboard.press('Tab');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.locator('.results-metrics').getByText('100%', { exact: true })).toBeVisible();
});
test('mixed session completes and reports actual results', async ({ page }) => {
  await starter(page);
  await configure(
    page,
    ['matching', 'ja-en-choice', 'en-ja-choice', 'ja-en-type', 'word-building', 'reading'],
    12,
  );
  // A18: the progress total is the requested count; matching support is not a question.
  await expect(page.getByText(/^1 \/ 12$/)).toBeVisible();
  await complete(page);
  await expect(page.locator('.results-metrics').getByText('100%', { exact: true })).toBeVisible();
  const saved = (await sessions(page))[0];
  expect(saved.status).toBe('completed');
  expect(saved.planned).toBe(12);
  const scored = saved.questions.flatMap((q) =>
    q.targets.filter((t) => !q.matchingSupportIds?.includes(t.id)),
  );
  expect(scored).toHaveLength(12);
  const attempts = await readTable<Attempt>(page, 'attempts');
  expect(
    new Set(attempts.filter((a) => !a.preparationSupport).map((a) => a.questionId + a.vocabularyId))
      .size,
  ).toBe(12);
});
test('submitted answers resume after refresh and statistics persist', async ({ page }) => {
  await starter(page);
  await configure(page, ['reading'], 2);
  let s = (await sessions(page))[0];
  await answerQuestion(page, s.questions[0], []);
  await page.reload();
  await expect(page.locator('.feedback-correct')).toBeVisible();
  await complete(page);
  await page.getByRole('link', { name: 'Statistics', exact: true }).click();
  await expect(
    page.locator('.exercise-stat').filter({ hasText: 'Type the reading' }).getByText('100%'),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.locator('.exercise-stat').filter({ hasText: 'Type the reading' }).getByText('100%'),
  ).toBeVisible();
});
test('export and reimport keep learning history and full Unicode values', async ({ page }) => {
  await starter(page);
  await configure(page, ['ja-en-type'], 1);
  await complete(page);
  await page.getByRole('link', { name: 'Vocabulary', exact: true }).click();
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const downloadPromise = page.waitForEvent('download');
  await page
    .getByRole('dialog', { name: 'Export vocabulary' })
    .getByRole('button', { name: 'XLSX', exact: true })
    .click();
  const download = await downloadPromise;
  const filepath = await download.path();
  expect(filepath).toBeTruthy();
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await page.getByLabel('Vocabulary import file').setInputFiles({
    name: 'reimport.xlsx',
    buffer: await (await import('node:fs/promises')).readFile(filepath!),
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  await expect(page.getByText('60 unchanged', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('link', { name: 'Statistics', exact: true }).click();
  await expect(page.getByText(/^1 checked answers?/)).toBeVisible();
  await expect(page.locator('main').getByText('100%', { exact: true }).first()).toBeVisible();
});
test('full backup, explicit reset, and restore recover actual progress', async ({ page }) => {
  await starter(page);
  await configure(page, ['ja-en-type'], 1);
  await complete(page);
  await page.goto('/settings?section=data');
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download backup' }).click();
  const download = await downloadPromise;
  const filepath = (await download.path())!;
  const buffer = await (await import('node:fs/promises')).readFile(filepath);
  await page.getByRole('button', { name: 'Reset all application data' }).click();
  await page.getByLabel('Reset confirmation').fill('RESET');
  await page.getByRole('button', { name: 'Reset all data', exact: true }).click();
  await expect(page.getByText('Application data reset.', { exact: true })).toBeVisible();
  await page
    .getByLabel('Restore backup file')
    .setInputFiles({ name: 'backup.json', buffer, mimeType: 'application/json' });
  await expect(
    page.getByText('This backup contains 60 words, 1 sessions, and 1 attempts.'),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Replace data & restore' }).click();
  await expect(page.getByText('Backup restored.', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Statistics', exact: true }).click();
  await expect(page.getByText(/^1 checked answers?/)).toBeVisible();
  await expect(page.locator('main').getByText('100%', { exact: true }).first()).toBeVisible();
});
