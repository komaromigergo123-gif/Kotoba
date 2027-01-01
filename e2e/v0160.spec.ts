import {
  test,
  expect,
  addStarter,
  chips,
  customPractice,
  fillWord,
  type Page,
  wordsPerGroup,
} from './fixtures';
import { examReadyFixture, rows, seedPack } from './exam-fixture';
import type { Attempt, Example, Session } from '../src/domain/models';

// v0.16.0 (owner issue #11): the responsive product redesign. Home, Practice, results, Overview,
// Manage pack, Settings, practice setup, the word editor and difficulty flags.

const later = '2026-02-01T00:00:00.000Z';
const at = (minute: number, second = 0) =>
  later.replace(
    '00:00.000',
    `${String(minute).padStart(2, '0')}:${String(second).padStart(2, '0')}.000`,
  );
/** An initial Reading recall answer for exam-word-0. */
const reading = (id: string, sessionId: string, timestamp: string, correct: boolean): Attempt => ({
  id,
  sessionId,
  vocabularyId: 'exam-word-0',
  questionId: id,
  exercise: 'reading',
  variant: 'reading',
  skill: 'reading',
  prompt: 'x',
  expected: ['x'],
  answer: correct ? 'x' : 'wrong',
  result: correct ? 'correct' : 'incorrect',
  automaticResult: correct ? 'correct' : 'incorrect',
  phase: 'initial',
  hint: false,
  reveal: false,
  durationMs: 1,
  timestamp,
});
/** The passed pack with exam-word-0 weak in Reading recall. */
function difficultFixture() {
  const fixture = examReadyFixture(6);
  fixture.attempts.push(
    reading('failure-0', 'failures', at(0, 1), false),
    reading('failure-1', 'failures', at(0, 2), false),
  );
  return fixture;
}
const noOverflow = async (page: Page) =>
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
  ).toBeLessThanOrEqual(1);

test('Home: the Continue learning hero and Today with the goal (PD-01, two panels since v0.16.3)', async ({
  page,
}) => {
  await seedPack(page, difficultFixture());
  await page.goto('/');
  // v0.16.3 (issue #14): Quick practice, Difficult words and Add word left Home for Practice,
  // Vocabulary and Packs; Home keeps exactly two panels.
  await expect(page.locator('.home-overview > *')).toHaveCount(2);
  await expect(page.getByRole('button', { name: 'Quick practice', exact: true })).toHaveCount(0);
  await expect(page.getByText('Custom practice')).toHaveCount(0);
  const today = page.locator('.today-panel');
  await expect(today.getByRole('heading', { name: 'Today' })).toBeVisible();
  await expect(today.locator('.daily-goal-progress')).toBeVisible();
  await expect(today.getByRole('link', { name: 'Statistics' })).toBeVisible();
  // Desktop: the hero and Today side by side.
  const [hero, panel] = await Promise.all([
    page.locator('.learning-hero').boundingBox(),
    today.boundingBox(),
  ]);
  expect(panel!.x).toBeGreaterThan(hero!.x + hero!.width);
  // Phones stack them, the hero's action above the navigation.
  await page.setViewportSize({ width: 390, height: 844 });
  const [heroPhone, todayPhone, action, nav] = await Promise.all([
    page.locator('.learning-hero').boundingBox(),
    today.boundingBox(),
    page.locator('.learning-hero .btn-primary').first().boundingBox(),
    page.locator('.sidebar').boundingBox(),
  ]);
  expect(todayPhone!.y).toBeGreaterThanOrEqual(heroPhone!.y + heroPhone!.height);
  expect(action!.y + action!.height).toBeLessThanOrEqual(nav!.y);
  await noOverflow(page);
});

test('Practice hub: Quick practice hero and activity rows that open their setup (PD-02)', async ({
  page,
}) => {
  await seedPack(page, difficultFixture());
  await page.goto('/practice');
  const list = page.locator('.activity-list');
  await expect(list.locator('.activity-row')).toHaveText([
    /Difficult words\s*1/,
    /Custom practice/,
    /Vocabulary review/,
  ]);
  await expect(page.getByRole('button', { name: 'Set up', exact: true })).toHaveCount(0);
  // v0.16.1: Difficult words starts at once; its options button opens the setup.
  for (const [title, opener] of [
    ['Difficult words', 'Difficult words options'],
    ['Custom practice', 'Custom practice'],
    ['Vocabulary review', 'Vocabulary review'],
  ]) {
    await list.getByRole('button', { name: new RegExp(`^${opener}`) }).click();
    const dialog = page.getByRole('dialog', { name: title });
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  }
  // Desktop: the rows sit beside the hero.
  const [hero, rowsBox] = await Promise.all([
    page.locator('.learning-hero').boundingBox(),
    list.boundingBox(),
  ]);
  expect(rowsBox!.x).toBeGreaterThan(hero!.x + hero!.width);
});

test('results keep the primary action near the top above the navigation (PD-03)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await addStarter(page);
  const setup = await customPractice(page, ['Type the meaning'], { count: 1 });
  await setup.getByRole('button', { name: 'Start practice', exact: true }).click();
  await page.getByLabel('Your answer').fill('synthetic wrong answer');
  await page.getByRole('button', { name: /^Check answer/ }).click();
  await page.getByRole('button', { name: /^Continue/ }).click();
  await expect(page.getByRole('heading', { name: 'Session results' })).toBeVisible();
  const footer = page.locator('.results-footer');
  await expect(footer.getByRole('button', { name: /New session/ })).toBeVisible();
  await expect(footer.getByRole('link', { name: 'Return to Practice' })).toBeVisible();
  const [box, nav, primary, back] = await Promise.all([
    footer.boundingBox(),
    page.locator('.sidebar').boundingBox(),
    footer.getByRole('button', { name: /New session/ }).boundingBox(),
    footer.getByRole('link', { name: 'Return to Practice' }).boundingBox(),
  ]);
  expect(box!.y + box!.height).toBeLessThanOrEqual(nav!.y);
  expect(back!.y).toBe(primary!.y);
  expect(back!.x).toBeGreaterThan(primary!.x + primary!.width);
  expect(back!.height).toBe(primary!.height);
  expect(primary!.height).toBeGreaterThanOrEqual(44);
  // Secondary actions sit with the metrics; v0.16.5: the ordinary difficult action appears only
  // with difficult words (one wrong answer makes none), and Review mistakes after a mistake.
  const secondary = page.locator('.results-secondary');
  await expect(secondary.getByRole('button', { name: 'Review mistakes' })).toBeVisible();
  await expect(secondary.getByRole('button', { name: /^Practice difficult words/ })).toHaveCount(0);
  await noOverflow(page);
});

test('results show only the recovery the session caused (PD-08)', async ({ page }) => {
  const fixture = difficultFixture();
  const source = fixture.sessions.find((s) => s.id === 'evidence-1')!;
  const session: Session = { ...source, id: 'recovery-session', startedAt: at(5), endedAt: at(6) };
  fixture.sessions.push(session);
  fixture.attempts.push(
    reading('recovery-0', 'recovery-session', at(5, 1), true),
    reading('recovery-1', 'recovery-session', at(5, 2), true),
  );
  await seedPack(page, fixture);
  await page.goto('/practice?session=recovery-session');
  const changes = page.getByRole('region', { name: 'Difficulty changes' });
  await expect(changes).toBeVisible();
  await expect(changes.locator('.difficult-list > li')).toHaveCount(1);
  await expect(changes).toContainText('Reading');
  await expect(changes).not.toContainText('/3');
  await expect(changes).toContainText('Still to practice:');
  await expect(changes.getByRole('img', { name: '2 of 3 correct in a row' })).toBeVisible();
  // v0.16.5: completed results no longer offer the Difficult words list button.
  await expect(page.getByRole('button', { name: /Difficult words list/ })).toHaveCount(0);
  // A third correct answer recovers the skill and the word.
  await page.evaluate(
    (attempt) =>
      new Promise<void>((resolve) => {
        const open = indexedDB.open('kotoba');
        open.onsuccess = () => {
          const tx = open.result.transaction('attempts', 'readwrite');
          tx.objectStore('attempts').put(attempt);
          tx.oncomplete = () => resolve();
        };
      }),
    reading('recovery-2', 'recovery-session', at(5, 3), true),
  );
  await page.reload();
  await expect(changes).toContainText('Skill corrected');
  await expect(changes).toContainText('Word recovered');
  await expect(page.getByRole('button', { name: /Difficult words list/ })).toHaveCount(0);
});

test('Overview informs without launching; tabs, group filter and exam history return (PD-06, PD-09, PD-11)', async ({
  page,
}) => {
  await seedPack(page, difficultFixture());
  await page.goto('/packs/synthetic-pack/overview');
  await expect(
    page.getByRole('heading', { name: 'Synthetic refinement collection', level: 1 }),
  ).toBeVisible();
  for (const name of [/^Practice/, /^Retake exam/, /^Continue/, /^Start/])
    await expect(page.locator('main').getByRole('button', { name })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Final exam' })).toContainText('Exam passed');
  const tabs = page.getByRole('tab');
  await expect(tabs).toHaveText(['Progress', 'Difficult (1)', 'Exams (1)', 'Excluded (0)']);
  // One group row selects the word readiness filter.
  await page.locator('.group-row').first().click();
  await expect(page.getByRole('dialog', { name: 'Group 1' })).toBeVisible();
  await expect(page.locator('.group-overview .preparation-list > li')).toHaveCount(6);
  await page.keyboard.press('Escape');
  await expect(page.locator('.preparation-list > li')).toHaveCount(6);
  await page.getByRole('tab', { name: 'Difficult (1)' }).click();
  await expect(page.getByRole('tabpanel')).toContainText('exam meaning 0');
  await expect(page.getByRole('tabpanel').getByRole('button', { name: /^Practice/ })).toHaveCount(
    0,
  );
  await page.getByRole('tab', { name: 'Exams (1)' }).click();
  await expect(page).toHaveURL(/tab=exams/);
  await page.locator('.exam-history-entry').first().click();
  await expect(page.getByRole('heading', { name: 'Final exam results' })).toBeVisible();
  await page.getByRole('link', { name: 'Return to Overview' }).click();
  await expect(page).toHaveURL(/\/packs\/synthetic-pack\/overview\?tab=exams$/);
  await expect(page.getByRole('tab', { name: 'Exams (1)' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
});

test('Manage pack holds management only, including Pack settings (PD-05, PD-07, v0.16.1)', async ({
  page,
}) => {
  await seedPack(page, difficultFixture());
  await page.goto('/packs/synthetic-pack');
  const card = page.locator('.pack-card');
  await expect(card.locator('.pack-card-icon')).toHaveCount(0);
  await expect(card.getByRole('button', { name: 'Practice difficult words (1)' })).toBeEnabled();
  await card.getByRole('button', { name: /^Manage / }).click();
  const menu = page.getByRole('dialog', { name: 'Manage pack' });
  await expect(menu.getByRole('group', { name: 'Pack management' }).getByRole('button')).toHaveText(
    ['Add word', 'Pack settings', 'Move to folder', 'Export pack', 'Edit pack', 'Delete pack'],
  );
  await menu.getByRole('button', { name: 'Pack settings' }).click();
  const preferences = page.getByRole('dialog', { name: 'Pack settings' });
  await expect(wordsPerGroup(preferences, 10)).toHaveAttribute('aria-pressed', 'true');
  await expect(preferences.getByLabel('Pack', { exact: true })).toHaveCount(0);
  await wordsPerGroup(preferences, 5).click();
  await expect(wordsPerGroup(preferences, 5)).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  const learning = await rows<{ packId: string; preferences: { groupSize: number } }>(
    page,
    'packLearning',
  );
  expect(learning[0].preferences.groupSize).toBe(5);
  // v0.16.1: global Study preferences no longer list packs.
  await page.goto('/settings?section=learning');
  await expect(page.getByRole('link', { name: /Synthetic refinement collection/ })).toHaveCount(0);
});

test('Settings categories have plain names and old links still open them', async ({ page }) => {
  await page.goto('/settings');
  await expect(
    page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button'),
  ).toHaveText([
    'Appearance',
    'Study preferences',
    'Audio',
    'Keyboard',
    'Data & backups',
    'Account',
    'About Kotoba',
  ]);
  await page.goto('/settings?section=learning');
  await expect(page.getByRole('button', { name: 'Study preferences' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.goto('/settings?section=app');
  await expect(page.getByRole('heading', { name: 'About Kotoba' })).toBeVisible();
  await expect(page.getByText(/^Version \d+\.\d+\.\d+$/)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Release notes' })).toBeVisible();
  await page.goto('/settings?section=data');
  await expect(page.getByRole('button', { name: 'Download backup' })).toBeVisible();
  await expect(page.getByText('Restore backup', { exact: true })).toBeVisible();
  // v0.16.6: no Storage section (persistent storage is requested automatically).
  await expect(page.getByRole('button', { name: 'Request persistent storage' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Reset Kotoba' })).toBeVisible();
});

test('a learner without packs adds a word with an example and practices it', async ({ page }) => {
  await page.goto('/vocabulary');
  await page.getByRole('button', { name: 'Add word', exact: true }).first().click();
  const form = page.getByRole('dialog');
  await fillWord(form, '水', 'みず', ['water']);
  // Notes, tags and source are in their own view (v0.16.7).
  await expect(form.getByLabel('Notes')).toHaveCount(0);
  await form.getByRole('button', { name: /Add sentence/ }).click();
  await expect(page.getByRole('dialog', { name: 'Add sentence' })).toBeVisible();
  await form.getByLabel('Japanese sentence').fill('水を飲みます。');
  await form.getByLabel('English translation').fill('I drink water.');
  // An example only: the preselected blank (v0.17.0) is turned off.
  await form.getByRole('switch', { name: 'Fill in the blank' }).click();
  await form.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Add word' })).toBeVisible();
  await form.getByRole('button', { name: 'Add word', exact: true }).click();
  await expect(form).toHaveCount(0);
  const examples = await rows<Example>(page, 'examples');
  const words = await rows<{ id: string; packIds: string[] }>(page, 'words');
  expect(words).toHaveLength(1);
  expect(words[0].packIds).toEqual([]);
  expect(examples).toEqual([
    expect.objectContaining({
      japanese: '水を飲みます。',
      translation: 'I drink water.',
      vocabularyIds: [words[0].id],
      segments: [],
    }),
  ]);
  // Custom practice over All vocabulary works without any pack.
  await page.goto('/practice');
  await page
    .locator('.activity-list')
    .getByRole('button', { name: /^Custom practice/ })
    .click();
  const setup = page.getByRole('dialog', { name: 'Custom practice' });
  await expect(setup.getByRole('radio', { name: 'Selected packs' })).toBeDisabled();
  await expect(setup.getByRole('status')).toContainText('1 word available');
  await setup.getByRole('radio', { name: /^Recall/ }).check();
  await setup.getByRole('button', { name: '20', exact: true }).click();
  await expect(setup.getByLabel('Question count')).toHaveValue('20');
  await setup.getByRole('button', { name: 'Start practice', exact: true }).click();
  await expect(page.locator('.practice-active')).toBeVisible();
  const session = (await rows<Session>(page, 'sessions')).find((s) => s.status === 'active')!;
  expect(session.config).toMatchObject({ objective: 'production', count: 20, packIds: [] });
});

test('editing an imported word keeps every advanced field (Add/Edit word)', async ({ page }) => {
  const fixture = examReadyFixture(2);
  fixture.words[0] = {
    ...fixture.words[0],
    readings: ['べつ'],
    acceptedJapanese: ['別形'],
    notes: 'A synthetic note',
    source: 'Synthetic source',
    tags: ['synthetic'],
    meaningDetails: [{ id: 'sense-1', meaning: 'exam meaning 0', acceptedAnswers: ['alt answer'] }],
    manuallyDifficult: true,
    difficultyRecovery: { enabled: false, markedAt: later },
  };
  await seedPack(page, fixture);
  const before = (await rows<Record<string, unknown>>(page, 'words')).find(
    (w) => w.id === 'exam-word-0',
  )!;
  await page.goto('/vocabulary');
  await page
    .getByRole('button', { name: /^Edit .*0$/ })
    .first()
    .click();
  const form = page.getByRole('dialog', { name: 'Edit word' });
  // Authored optional fields are summarized on their rows, so nothing is out of sight.
  await expect(form.getByRole('button', { name: /^Notes, tags & source/ })).toContainText(
    'synthetic',
  );
  await expect(chips(form, 'Other accepted answers')).toHaveText(['alt answer']);
  await form.getByRole('button', { name: 'Save changes' }).click();
  await expect(form).toHaveCount(0);
  const after = (await rows<Record<string, unknown>>(page, 'words')).find(
    (w) => w.id === 'exam-word-0',
  )!;
  expect({ ...after, updatedAt: '' }).toEqual({ ...before, updatedAt: '' });
});

test('automatic and manual difficulty flags look different and say why (PD-10)', async ({
  page,
}) => {
  await seedPack(page, difficultFixture());
  await page.goto('/vocabulary');
  const flag = page.getByRole('button', { name: /exam-word|as difficult|difficult marking/ });
  const automatic = page.locator('.difficulty-toggle[data-automatic]');
  await expect(automatic).toHaveCount(1);
  await expect(automatic).toHaveAttribute('aria-pressed', 'false');
  await expect(automatic).toHaveAccessibleDescription(
    'Automatically difficult: Recalling the reading',
  );
  expect(await flag.count()).toBeGreaterThan(1);
  const colors = await page.evaluate(() => {
    const auto = document.querySelector('.difficulty-toggle[data-automatic]')!;
    const plain = document.querySelector('.difficulty-toggle:not([data-automatic])')!;
    return [getComputedStyle(auto).color, getComputedStyle(plain).color];
  });
  expect(colors[0]).not.toEqual(colors[1]);
  // Both: the manual mark (violet) with the automatic dot.
  await automatic.click();
  await page.getByRole('dialog').getByRole('button', { name: 'No' }).click();
  await expect(automatic).toHaveAttribute('aria-pressed', 'true');
  expect(await automatic.evaluate((node) => getComputedStyle(node, '::after').content)).not.toBe(
    'none',
  );
});
