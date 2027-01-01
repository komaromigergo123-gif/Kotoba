import { confirmDialog, expect, openPackSettings, readTable, test } from './fixtures';
import { examReadyFixture, seedPack } from './exam-fixture';
import type { Session } from '../src/domain/models';

// Issue #27 phase 5: a learned pack is practiced for a chosen number of questions or without end.
// Synthetic data only.
const later = '2026-02-01T00:00:00.000Z';
const packId = 'synthetic-pack';

test('a learned pack ends after the chosen count and goes on with the other words', async ({
  page,
}) => {
  const fixture = examReadyFixture(12);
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
  const active = async () =>
    (await readTable<Session>(page, 'sessions')).find(({ status }) => status === 'active');
  const practice = page.locator('.pack-card').getByRole('button', { name: /^Practice$/ });

  // Until something is chosen the pack is unlimited, as before.
  await page.goto(`/packs/${packId}`);
  await practice.click();
  await expect(page.locator('.exercise-count')).toHaveText('0 completed');
  await page.getByRole('button', { name: 'Finish session' }).first().click();
  await confirmDialog(page);

  const dialog = await openPackSettings(page, packId);
  const presets = dialog.getByRole('group', { name: 'After the exam is passed presets' });
  await expect(presets.getByRole('button', { name: 'Unlimited' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await dialog.getByLabel('Questions after the exam').fill('4');
  await expect
    .poll(async () => {
      const [saved] = await readTable<{ preferences: { learnedQuestionCount?: number } }>(
        page,
        'packLearning',
      );
      return saved.preferences.learnedQuestionCount;
    })
    .toBe(4);

  await page.goto(`/packs/${packId}`);
  const seen = new Set<string>();
  await practice.click();
  for (let round = 0; round < 3; round++) {
    await expect(page.locator('.exercise-count')).toHaveText('1 / 4');
    const session = (await active())!;
    const ids = session.questions.flatMap((q) =>
      q.targets.map(({ id }) => id).filter((id) => !q.matchingSupportIds?.includes(id)),
    );
    // Twelve words in three sessions of four: no word comes back before all were asked.
    for (const id of ids) expect(seen.has(id), `${id} in session ${round + 1}`).toBe(false);
    ids.forEach((id) => seen.add(id));
    while (!(await page.getByRole('heading', { name: 'Session results' }).isVisible())) {
      // Whatever the exercise: rate, continue, reveal, or uncover a flashcard.
      for (const control of [
        page.locator('.recall-ratings button'),
        page.getByRole('button', { name: /^(Continue|Reveal answer)/ }),
        page.getByRole('button', { name: /^Check answer/ }),
      ])
        if (
          await control
            .first()
            .isEnabled({ timeout: 50 })
            .catch(() => false)
        ) {
          // A slow save can leave the old action visible for longer than a fixed pause.
          // Require a changed question or feedback before trying the next action.
          const step = () =>
            page.evaluate(() => ({
              position: document.querySelector('.exercise-count')?.textContent,
              ratings: !!document.querySelector('.recall-ratings'),
              feedback: !!document.querySelector('.feedback'),
              matched: document.querySelectorAll('.matching-board [data-result]').length,
              results: !!document.querySelector('.session-results'),
            }));
          const before = await step();
          await control.first().click();
          await expect.poll(step).not.toEqual(before);
          break;
        }
    }
    expect(await active()).toBeUndefined();
    // Results lead straight into the next session.
    if (round < 2)
      await page
        .getByRole('button', { name: /^Practice/ })
        .first()
        .click();
  }
  expect(seen.size).toBe(12);
});
