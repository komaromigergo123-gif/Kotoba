import { test, expect, type BrowserContext, type Page } from './fixtures';
import { refinementFixture } from './refinement-fixture';
import { registry, seeded } from '../src/practice/exercises';
import { defaultConfig, type Attempt, type Session, type Word } from '../src/domain/models';
import { packContents } from '../src/progression/policy';
import { localDay, type StudyTime } from '../src/study/ledger';

type ClockWindow = Window & {
  studyClock: { advance: (ms: number, event?: string) => void };
};

async function deterministicTime(context: BrowserContext) {
  await context.addInitScript(() => {
    const start = Date.now();
    let elapsed = 0;
    let visible = true;
    let focused = true;
    Date.now = () => start + elapsed;
    performance.now = () => elapsed;
    Object.defineProperty(document, 'visibilityState', {
      get: () => (visible ? 'visible' : 'hidden'),
    });
    document.hasFocus = () => focused;
    (window as ClockWindow).studyClock = {
      advance(ms, event) {
        elapsed += ms;
        if (event === 'hidden' || event === 'visible') {
          visible = event === 'visible';
          document.dispatchEvent(new Event('visibilitychange'));
        } else if (event === 'freeze' || event === 'resume') {
          document.dispatchEvent(new Event(event));
        } else if (event) {
          focused = event === 'focus';
          window.dispatchEvent(new Event(event));
        }
      },
    };
  });
}

async function tick(page: Page, ms: number, event?: string) {
  await page.evaluate(({ ms, event }) => (window as ClockWindow).studyClock.advance(ms, event), {
    ms,
    event,
  });
}

async function clockHeld(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const locks = await navigator.locks.query();
        return (
          locks.held?.some((lock) => lock.name === 'kotoba-study-time') &&
          !locks.pending?.some((lock) => lock.name === 'kotoba-study-time')
        );
      }),
    )
    .toBe(true);
}

async function seed(page: Page, tables: Record<string, unknown[]>) {
  await page.goto('/');
  await page.getByRole('heading', { name: 'Home', exact: true }).waitFor();
  await page.evaluate(
    (tables) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('kotoba');
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction(Object.keys(tables), 'readwrite');
          for (const [table, rows] of Object.entries(tables))
            for (const row of rows) tx.objectStore(table).put(row);
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    tables,
  );
}

async function ledger(page: Page) {
  return page.evaluate(
    () =>
      new Promise<StudyTime[]>((resolve, reject) => {
        const open = indexedDB.open('kotoba');
        open.onsuccess = () => {
          const tx = open.result.transaction('studyTime');
          const read = tx.objectStore('studyTime').getAll();
          tx.oncomplete = () => {
            open.result.close();
            resolve(read.result);
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
  );
}

test('tracks foreground prompts and feedback across tabs, interruptions, and undo', async ({
  context,
  page,
}, info) => {
  await deterministicTime(context);
  const fixture = refinementFixture();
  const packId = fixture.packs[0].id;
  await seed(page, {
    words: fixture.words,
    packs: fixture.packs,
    settings: [
      {
        ...fixture.settings,
        config: {
          ...fixture.settings.config,
          packIds: [packId],
          count: 1,
          adaptive: false,
          exercises: ['ja-en-type'],
        },
      },
    ],
  });
  await page.reload();
  await page.getByRole('button', { name: 'Quick practice' }).click();
  await expect(page.getByLabel('Your answer')).toBeVisible();
  await clockHeld(page);
  await tick(page, 4000);
  await page.getByLabel('Your answer').fill('incorrect fixture answer');
  await page.getByRole('button', { name: 'Check answer', exact: true }).click();
  await expect(page.locator('.feedback-incorrect')).toBeVisible();
  const sessionUrl = page.url();

  const second = await context.newPage();
  await second.goto(sessionUrl);
  await expect(second.locator('.feedback-incorrect')).toBeVisible();
  await expect
    .poll(() =>
      second.evaluate(async () =>
        (await navigator.locks.query()).pending?.some((lock) => lock.name === 'kotoba-study-time'),
      ),
    )
    .toBe(true);
  await tick(second, 12000);
  expect(await ledger(second)).toEqual([]);
  await tick(page, 3000, 'blur');
  await tick(page, 5000, 'hidden');
  await clockHeld(second);
  await tick(second, 5000, 'hidden');
  await tick(second, 20000, 'visible');
  await second.getByRole('button', { name: 'Save & exit', exact: true }).click();
  await expect
    .poll(async () => (await ledger(second)).reduce((sum, row) => sum + row.durationMs, 0))
    .toBe(12000);
  await second.reload();
  await second.goto(sessionUrl);
  await expect(second.locator('.feedback-incorrect')).toBeVisible();
  await clockHeld(second);
  await tick(second, 8000);
  await second.getByRole('button', { name: /^Undo/ }).click();
  await second.getByRole('button', { name: 'Reveal answer', exact: true }).click();
  await expect(second.locator('.feedback-revealed')).toBeVisible();
  await tick(second, 4000);
  second.on('dialog', (dialog) => dialog.accept());
  await second.getByRole('button', { name: 'Finish session', exact: true }).click();
  await expect(second.locator('.results-metrics')).toContainText('24s');
  await expect(second.locator('.results-metrics')).toContainText('Not assessed');
  await second.screenshot({
    animations: 'disabled',
    path: info.outputPath('study-results-desktop.png'),
  });
  await tick(second, 20000, 'blur');
  await tick(second, 0, 'focus');
  await second.getByRole('link', { name: 'Statistics' }).click();
  await expect(second.locator('.study-statistics')).toContainText('General practice');
  await expect(second.locator('.study-statistics')).toContainText('24s');
  const recorded = await ledger(second);
  expect(recorded).toHaveLength(3);
  expect(recorded.every((row) => row.exercise === 'ja-en-type' && !row.packId)).toBe(true);
});

function finishedExam(id: string, packId: string, words: Word[], complete: boolean) {
  const startedAt = '2026-01-03T12:00:00.000Z';
  const config = { ...defaultConfig, mode: 'exam' as const, count: words.length };
  const questions = words.map((word, i) =>
    registry['ja-en-type'].generate(word, words, seeded(i), config),
  );
  const session: Session = {
    id,
    config,
    questions,
    startedAt,
    endedAt: startedAt,
    seed: 1,
    index: questions.length,
    resolved: [],
    hintedQuestionIds: [],
    planned: words.length,
    status: complete ? 'completed' : 'abandoned',
    officialExam: { packId, contents: packContents(words), configuration: 'word-building-v1' },
  };
  const attempts = complete
    ? questions.map((question): Attempt => ({
        id: question.id,
        sessionId: id,
        vocabularyId: question.targets[0].id,
        questionId: question.id,
        exercise: question.exercise,
        variant: question.exercise,
        skill: question.skill,
        prompt: question.prompt,
        expected: question.expected,
        answer: question.expected[0],
        result: 'correct',
        hint: false,
        reveal: false,
        timestamp: startedAt,
        durationMs: 99_000_000,
      }))
    : [];
  return { session, attempts };
}

test('Packs shows larger stage cards, recorded pack time and keyboard-accessible secondary actions', async ({
  context,
  page,
}, info) => {
  await deterministicTime(context);
  const fixture = refinementFixture();
  const names = [
    '01 — Game menus and settings',
    '02 — Village shops and market conversations',
    '03 — Travel and directions',
    '04 — Quest rewards and equipment',
    '05 — Character abilities',
  ];
  const packs = names.map((name, i) => ({
    id: 'pack-' + i,
    name,
    description: 'Synthetic visual fixture',
    starter: false,
    folderId: 'games',
  }));
  const words = fixture.words.map((word) => ({ ...word, packIds: packs.map((pack) => pack.id) }));
  const members = words.filter((word) => !word.archived);
  const folders = [
    { id: 'games', name: 'Adventure games and Japanese interface vocabulary' },
    { id: 'reading', name: 'Reading and notes' },
    { id: 'reference', name: 'Reference' },
  ];
  const started = finishedExam('historical-exam', packs[2].id, members, false);
  const learned = finishedExam('learned-exam', packs[3].id, members, true);
  const journeys = packs.slice(0, 4).map((pack, i) => ({
    version: 1,
    packId: pack.id,
    completedCollection: i !== 1,
    preferences: {
      groupSize: 10,
      objective: 'balanced',
      retrieval: 'typed',
      includePrevious: false,
    },
    groups: [
      {
        id: 'group-' + i,
        wordIds: members.map((word) => word.id),
        phase: i === 1 ? 'discover' : 'complete',
        introduced: Object.fromEntries(
          (i === 1 ? members.slice(0, 3) : members).map((word) => [
            word.id,
            { source: 'discovered', familiarity: 'familiar' },
          ]),
        ),
        sessionIds: [],
      },
    ],
  }));
  const now = new Date();
  const history: StudyTime[] = [
    {
      id: crypto.randomUUID(),
      exercise: 'matching',
      packId: packs[0].id,
      day: localDay(+now),
      durationMs: 46000,
    },
    {
      id: crypto.randomUUID(),
      exercise: 'introduction',
      packId: packs[0].id,
      day: localDay(+now),
      durationMs: 4995000,
    },
    { id: crypto.randomUUID(), exercise: 'reading', day: localDay(+now), durationMs: 190000 },
  ];
  await seed(page, {
    words,
    packs,
    folders,
    studyTime: history,
    packLearning: journeys,
    examples: fixture.examples,
    settings: [{ ...fixture.settings, theme: 'dark' }],
    sessions: [started.session, learned.session],
    attempts: learned.attempts,
  });
  await page.setViewportSize({ width: 1440, height: 980 });
  await page.goto('/packs');
  const folder = page.locator('.folder-card').filter({ hasText: folders[0].name });
  await expect(folder).toContainText('5 packs · 7 words');
  expect((await folder.boundingBox())!.width).toBeGreaterThan(500);
  await page.screenshot({
    animations: 'disabled',
    path: info.outputPath('study-folders-desktop.png'),
  });
  await folder.getByRole('link').click();
  const folderUrl = page.url();
  const card = (i: number) =>
    page
      .locator('.pack-card')
      .filter({ has: page.getByRole('heading', { name: names[i], exact: true }) });
  await expect(card(0)).toContainText('7 words · 1h 24m');
  await expect(card(0).getByRole('button', { name: 'Continue practice' })).toBeVisible();
  await expect(card(1)).toContainText('3 of 7 words introduced');
  await expect(card(1).getByRole('button', { name: 'Resume learning' })).toBeVisible();
  await expect(card(2).getByRole('button', { name: 'Take exam' })).toBeVisible();
  await expect(card(3)).toContainText('Learned');
  await expect(card(4)).toContainText('Not started');
  await expect(card(4).getByRole('button', { name: 'Start learning' })).toBeVisible();
  expect((await card(0).boundingBox())!.width).toBeGreaterThan(500);
  await page.screenshot({
    animations: 'disabled',
    path: info.outputPath('study-packs-desktop.png'),
    fullPage: true,
  });

  const more = card(0).getByRole('button', { name: /More actions for/ });
  await more.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByRole('group', { name: 'Learning actions' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Delete pack' })).toBeVisible();
  await page.screenshot({
    animations: 'disabled',
    path: info.outputPath('study-pack-actions-desktop.png'),
  });
  await page.keyboard.press('Escape');
  await expect(more).toBeFocused();
  await more.blur();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({
    animations: 'disabled',
    path: info.outputPath('study-packs-mobile.png'),
  });
  await page.evaluate(() => (document.documentElement.dataset.theme = 'light'));
  await page.screenshot({
    animations: 'disabled',
    path: info.outputPath('study-packs-light-mobile.png'),
  });
  await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'));
  await more.click();
  await page.screenshot({
    animations: 'disabled',
    path: info.outputPath('study-pack-actions-mobile.png'),
  });
  await page.keyboard.press('Escape');

  await page.goto('/packs');
  await page.screenshot({
    animations: 'disabled',
    path: info.outputPath('study-folders-mobile.png'),
  });
  await page.goto(folderUrl);
  await card(2).getByRole('button', { name: 'Take exam' }).click();
  await clockHeld(page);
  await tick(page, 7000);
  await page.getByRole('button', { name: 'Save & exit' }).click();
  await expect(page.getByRole('button', { name: 'Resume exam' })).toBeVisible();
  await page.getByRole('button', { name: 'Resume exam' }).click();
  await clockHeld(page);
  await tick(page, 5000);
  page.on('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Finish session' }).click();
  await expect(page.getByRole('heading', { name: 'Exam unfinished' })).toBeVisible();
  await expect(page.locator('.exam-metrics').getByText('12s', { exact: true })).toBeVisible();
  await page.screenshot({
    animations: 'disabled',
    path: info.outputPath('study-exam-results-mobile.png'),
  });

  await page.goto('/statistics');
  await expect(page.locator('.study-statistics')).toContainText('1h 27m');
  await expect(page.locator('.study-statistics')).toContainText('Vocabulary introduction');
  await expect(page.locator('.study-statistics')).toContainText('General practice');
  await expect(page.locator('.study-statistics')).toContainText('03 — Travel and directions');
  await page
    .locator('.study-statistics')
    .screenshot({ animations: 'disabled', path: info.outputPath('study-statistics-mobile.png') });
  await page.setViewportSize({ width: 1440, height: 980 });
  await page
    .locator('.study-statistics')
    .screenshot({ animations: 'disabled', path: info.outputPath('study-statistics-desktop.png') });
  await page.getByLabel('Group study time by').selectOption('week');
  await expect(page.getByRole('heading', { name: 'Last 8 weeks' })).toBeVisible();
  await page.getByLabel('Group study time by').selectOption('month');
  await expect(page.getByRole('heading', { name: 'Last 6 months' })).toBeVisible();
  await page.getByLabel('Pack', { exact: true }).selectOption(packs[4].id);
  await expect(page.getByText('No study time recorded for this pack.')).toBeVisible();
});

test('guided introduction counts reveal viewing and pauses on a mobile freeze', async ({
  context,
  page,
}) => {
  await deterministicTime(context);
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = refinementFixture();
  const pack = fixture.packs[0];
  const word = { ...fixture.words[0], packIds: [pack.id], familiarity: undefined };
  await seed(page, { words: [word], packs: [pack] });
  await page.goto('/packs/folders');
  await page.getByRole('button', { name: 'Start learning' }).click();
  await expect(page.locator('.discovery-question .question-prompt')).toBeVisible();
  await clockHeld(page);
  await tick(page, 5000);
  await page
    .locator('.discovery-question')
    .getByRole('button', { name: /Show|Reveal/ })
    .first()
    .click();
  await expect(page.locator('.discovery-question')).toContainText(word.meanings[0]);
  await tick(page, 6000, 'freeze');
  await tick(page, 25000, 'resume');
  await clockHeld(page);
  await tick(page, 13000);
  await page.getByRole('button', { name: 'Save & exit', exact: true }).click();
  await expect(page.locator('.pack-card')).toContainText('1 word · 24s');
  const rows = await ledger(page);
  expect(rows).toEqual([
    expect.objectContaining({ packId: pack.id, exercise: 'introduction', durationMs: 24000 }),
  ]);
  await page.getByRole('button', { name: 'Resume learning', exact: true }).click();
  await expect(page.locator('.discovery-question')).toContainText(word.meanings[0]);
});
