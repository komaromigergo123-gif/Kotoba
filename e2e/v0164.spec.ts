import type { Session } from '../src/domain/models';
import type { PackLearning } from '../src/guided/models';
import { examReadyFixture, rows, seedPack } from './exam-fixture';
import { confirmDialog, expect, openPackSettings, test, type Page } from './fixtures';

// v0.16.4 (owner issue #15): questions per readiness practice session per pack (D34 option A).
// The seeded pack has one complete group, so its next practice is readiness practice, and its
// saved preferences predate the setting (no questionCount, earlier extra fields kept).

const preferences = async (page: Page) =>
  (await rows<PackLearning>(page, 'packLearning'))[0].preferences;
const active = async (page: Page) =>
  (await rows<Session>(page, 'sessions')).find((session) => session.status === 'active');
const count = (dialog: ReturnType<Page['getByRole']>) =>
  dialog.getByRole('group', { name: 'Questions per session presets' });

async function practice(page: Page) {
  await page.goto('/packs/synthetic-pack');
  await page
    .locator('.pack-card')
    .first()
    .getByRole('button', { name: 'Practice', exact: true })
    .click();
  await page.locator('.question-area').waitFor();
  return (await active(page))!;
}

test('Questions per session: legacy default, presets, custom count and validation', async ({
  page,
}) => {
  const data = examReadyFixture(12);
  await seedPack(page, data);
  const dialog = await openPackSettings(page, 'synthetic-pack');
  await expect(dialog.getByRole('group', { name: 'Questions per session presets' })).toBeVisible();
  // Existing preferences without the field read the default and stay unwritten.
  await expect(count(dialog).getByRole('button', { name: '10', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(dialog.getByLabel('Question count')).toHaveValue('10');
  await expect(dialog.getByText(/Applies to exam preparation once every group/)).toBeVisible();
  // After the exam a pack stays unlimited until a count is chosen (issue #27 phase 5).
  const after = dialog.getByRole('group', { name: 'After the exam is passed presets' });
  await expect(after.getByRole('button', { name: 'Unlimited' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  expect('questionCount' in (await preferences(page))).toBe(false);
  await count(dialog).getByRole('button', { name: '20', exact: true }).click();
  await expect.poll(async () => (await preferences(page)).questionCount).toBe(20);
  // The other saved preferences are untouched.
  expect(await preferences(page)).toMatchObject({
    groupSize: 10,
    objective: 'balanced',
    retrieval: 'typed',
    includePrevious: false,
  });
  await dialog.getByLabel('Question count').fill('15');
  await expect.poll(async () => (await preferences(page)).questionCount).toBe(15);
  await expect(count(dialog).getByRole('button', { name: '20', exact: true })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  // Invalid values are explained and never saved.
  await dialog.getByLabel('Question count').fill('0');
  await expect(dialog.getByText('Enter a whole number from 1 to 10,000.')).toBeVisible();
  await dialog.getByLabel('Question count').fill('');
  await dialog.getByLabel('Question count').blur();
  await expect(dialog.getByLabel('Question count')).toHaveValue('15');
  expect((await preferences(page)).questionCount).toBe(15);
  await page.reload();
  const reopened = await openPackSettings(page, 'synthetic-pack');
  await expect(reopened.getByLabel('Question count')).toHaveValue('15');
});

test('readiness practice plans the chosen count; a running session keeps its plan', async ({
  page,
}) => {
  const data = examReadyFixture(12);
  data.attempts = [];
  data.sessions = [];
  await seedPack(page, data);
  const first = await practice(page);
  expect(first.config).toMatchObject({ preparation: true, count: 10 });
  await expect(page.locator('.exercise-count')).toHaveText('1 / 10');
  // Changing the preference during the session leaves its planned questions unchanged.
  const dialog = await openPackSettings(page, 'synthetic-pack');
  await count(dialog).getByRole('button', { name: '20', exact: true }).click();
  await expect.poll(async () => (await preferences(page)).questionCount).toBe(20);
  await page.goto(`/practice?session=${first.id}`);
  await expect(page.locator('.exercise-count')).toHaveText('1 / 10');
  expect((await active(page))!.questions).toEqual(first.questions);
  await page.getByRole('button', { name: 'Finish session', exact: true }).click();
  await confirmDialog(page);
  const next = await practice(page);
  expect(next.id).not.toBe(first.id);
  expect(next.config.count).toBe(20);
  await expect(page.locator('.exercise-count')).toHaveText('1 / 20');
  await page.reload();
  await expect(page.locator('.exercise-count')).toHaveText('1 / 20');
});

for (const [theme, viewport] of [
  ['light', { width: 1440, height: 900 }],
  ['dark', { width: 1440, height: 900 }],
  ['light', { width: 390, height: 844 }],
  ['dark', { width: 390, height: 844 }],
] as const)
  test(`Pack settings screenshot ${theme} ${viewport.width}`, async ({ page }, info) => {
    await page.setViewportSize(viewport);
    await page.emulateMedia({ colorScheme: theme });
    const data = examReadyFixture(12);
    data.settings = { ...data.settings, theme };
    await seedPack(page, data);
    const dialog = await openPackSettings(page, 'synthetic-pack');
    await dialog.getByLabel('Question count').fill('0');
    await expect(dialog.getByText('Enter a whole number from 1 to 10,000.')).toBeVisible();
    // Nothing overflows horizontally, and the new controls never touch.
    expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
    const boxes = await dialog
      .locator('.setup-length')
      .nth(1)
      .locator('button, input')
      .evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().toJSON()));
    for (const [i, a] of boxes.entries())
      for (const b of boxes.slice(i + 1))
        expect(
          a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top,
        ).toBe(true);
    await dialog.getByLabel('Question count').fill('25');
    await dialog.locator('.setup-length').nth(1).scrollIntoViewIfNeeded();
    await page.screenshot({
      path: info.outputPath(`pack-settings-${theme}-${viewport.width}.png`),
    });
    if (process.env.KOTOBA_SCREENSHOTS)
      await page.screenshot({
        path: `${process.env.KOTOBA_SCREENSHOTS}/pack-settings-${theme}-${viewport.width}.png`,
      });
  });
