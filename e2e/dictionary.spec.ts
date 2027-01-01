import { confirmDialog, expect, readTable, test, type Page } from './fixtures';
import { appearanceFixture, seedAppearance, useDesign } from './appearance-fixture';
import { examReadyFixture, openExamQuestion, seedPack } from './exam-fixture';
import type { Attempt, Session } from '../src/domain/models';

async function miss(page: Page, answer: string, exercise: 'reading' | 'ja-en-type' = 'reading') {
  const fixture = appearanceFixture();
  const session = fixture.make('active', [exercise, exercise], 1);
  session.questions[0].phase = 'corrective';
  fixture.sessions.push(session);
  await seedAppearance(page, { fixture });
  await page.goto('/practice?session=active');
  await expect(page.locator('.retry-status')).toBeVisible();
  await page.getByLabel('Your answer').fill(answer);
  await page.getByRole('button', { name: /^Check answer/ }).click();
  await expect(page.locator('.feedback-incorrect')).toBeVisible();
  return page.getByRole('button', { name: 'Look up ' + answer });
}

test('English lookup uses the submitted meaning locally, leaves acceptance and the attempt intact', async ({
  page,
}) => {
  const requests: string[] = [];
  page.on('request', (req) => {
    if (req.url().includes('/jmdict/')) requests.push(req.url());
  });
  const lookup = await miss(page, 'ticket gate', 'ja-en-type');
  const before = await readTable<Attempt>(page, 'attempts');
  await lookup.click();
  const dialog = page.getByRole('dialog', { name: 'Dictionary' });
  await expect(dialog).toContainText('改札');
  await expect(dialog).toContainText('Your vocabulary');
  await expect(dialog).not.toContainText('終電');
  await dialog.getByRole('button', { name: 'Close' }).click();
  expect(await readTable<Attempt>(page, 'attempts')).toEqual(before);
  expect(requests).toEqual([]);
  await page.getByRole('button', { name: /^Accept once/ }).click();
  await expect(lookup).toHaveCount(0);
});

test('local kana first, then an explicitly requested dictionary check, offline and retry', async ({
  page,
  context,
}) => {
  await useDesign(page, 'paper', { mode: 'dark', studySize: 120, textSize: 115, palette: 'moss' });
  await page.setViewportSize({ width: 360, height: 640 });
  const requests: string[] = [];
  page.on('request', (req) => {
    if (req.url().includes('/jmdict/')) requests.push(req.url());
  });
  const lookup = await miss(page, 'かいさつ');
  await page.evaluate(async () => void (await navigator.serviceWorker.ready));
  await page.reload();
  await expect(lookup).toBeVisible();
  await context.setOffline(true);
  await lookup.click();
  const dialog = page.getByRole('dialog', { name: 'Dictionary' });
  await expect(dialog).toContainText('改札');
  expect(requests).toEqual([]);
  await dialog.getByRole('button', { name: /Check JMdict/ }).click();
  await expect(dialog).toContainText('Offline');
  await context.setOffline(false);
  await dialog.getByRole('button', { name: 'Try again' }).click();
  await expect(dialog).toContainText('改札');
  await expect(dialog).toContainText('EDRDG');
  await expect
    .poll(() =>
      page.evaluate(async () => (await (await caches.open('kotoba-jmdict')).keys()).length),
    )
    .toBe(1);
  await page.keyboard.press('Escape');
  await context.setOffline(true);
  await lookup.click();
  await dialog.getByRole('button', { name: /Check JMdict/ }).click();
  await expect(dialog).toContainText('EDRDG');
  await expect(dialog).toContainText('改札');
  await page.keyboard.press('Escape');
  await expect(lookup).toBeFocused();
});

test.describe('unavailable dictionary', () => {
  test.use({ serviceWorkers: 'block' });
  test('a failed file, a cancelled request and no entry leave feedback usable', async ({
    page,
  }) => {
    const lookup = await miss(page, 'つかえる');
    let calls = 0;
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route('**/jmdict/**', async (route) => {
      calls++;
      if (calls === 1) return route.fulfill({ status: 503 });
      if (calls === 2) await pending;
      await route.fulfill({ json: {} });
    });
    await lookup.click();
    const dialog = page.getByRole('dialog', { name: 'Dictionary' });
    await expect(dialog).toContainText('Dictionary unavailable');
    await dialog.getByRole('button', { name: 'Try again' }).click();
    await expect.poll(() => calls).toBe(2);
    await expect(dialog).toContainText('Looking up');
    await page.keyboard.press('Escape');
    release();
    await expect(lookup).toBeFocused();
    await lookup.click();
    await expect(dialog).toContainText('No matching word found');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: /^Continue/ }).click();
    await expect(page.getByLabel('Your answer')).toBeEnabled();
  });
});

test('a protected exam offers lookup only on submitted responses in review', async ({ page }) => {
  await seedPack(page, examReadyFixture(12));
  await page.goto('/packs/synthetic-pack/exam');
  await page.getByRole('button', { name: 'Begin exam' }).click();
  await expect(page.locator('.question-area[data-exercise]')).toBeVisible();
  const session = (await readTable<Session>(page, 'sessions')).find(
    (s) => s.status === 'active' && s.exam,
  )!;
  await openExamQuestion(
    page,
    session.questions.findIndex((q) => q.exercise === 'reading'),
  );
  await page.getByLabel('Your answer').fill('つかえる');
  await expect(page.locator('.lookup-field,.lookup-inline')).toHaveCount(0);
  await page.getByRole('button', { name: 'Submit exam', exact: true }).first().click();
  await confirmDialog(page);
  await page.getByRole('button', { name: 'Review mistakes' }).click();
  const saved = await readTable<Attempt>(page, 'attempts');
  await page.getByRole('button', { name: 'Look up つかえる' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dictionary' });
  await expect(dialog).toContainText('使える');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'Mistakes' })).toBeVisible();
  expect(await readTable<Attempt>(page, 'attempts')).toEqual(saved);
});
