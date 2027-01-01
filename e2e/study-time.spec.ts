import {
  readTable,
  test,
  captureDialog,
  confirmDialog,
  expect,
  type BrowserContext,
  type Page,
  startQuickPractice,
} from './fixtures';
import { examReadyFixture, seedPack, uncoverExam } from './exam-fixture';
import { countdown } from '../src/practice/examTiming';
import { refinementFixture } from './refinement-fixture';
import { registry, seeded } from '../src/practice/exercises';
import { defaultConfig, type Attempt, type Session, type Word } from '../src/domain/models';
import { packContents } from '../src/progression/policy';
import { localDay, type StudyTime } from '../src/study/ledger';
import { checkpointMs } from '../src/study/tracker';

type ClockWindow = Window & {
  studyClock: {
    watchNewTimers: () => void;
    advance: (ms: number, event?: string) => void;
    counting: () => boolean;
  };
};

async function deterministicTime(context: BrowserContext) {
  await context.addInitScript((checkpointDelay) => {
    const start = Date.now();
    let elapsed = 0;
    let visible = true;
    let focused = true;
    const checkpoints = new Set<number>();
    const timers: Window = window;
    const schedule = timers.setTimeout.bind(timers);
    const cancel = timers.clearTimeout.bind(timers);
    timers.setTimeout = (handler, delay, ...args) => {
      if (delay !== checkpointDelay || typeof handler !== 'function')
        return schedule(handler, delay, ...args);
      const id = schedule(() => {
        checkpoints.delete(id);
        handler(...args);
      }, delay);
      checkpoints.add(id);
      return id;
    };
    timers.clearTimeout = (id) => {
      if (id !== undefined) checkpoints.delete(id);
      cancel(id);
    };
    Date.now = () => start + elapsed;
    performance.now = () => elapsed;
    Object.defineProperty(document, 'visibilityState', {
      get: () => (visible ? 'visible' : 'hidden'),
    });
    document.hasFocus = () => focused;
    (window as unknown as ClockWindow).studyClock = {
      watchNewTimers: () => checkpoints.clear(),
      counting: () => checkpoints.size > 0,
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
  }, checkpointMs);
}

async function tick(page: Page, ms: number, event?: string) {
  await page.evaluate(
    ({ ms, event }) => (window as unknown as ClockWindow).studyClock.advance(ms, event),
    {
      ms,
      event,
    },
  );
}

async function clockHeld(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const locks = await navigator.locks.query();
        return (
          // Lock acquisition precedes the asynchronous generation read that starts the timer.
          (window as unknown as ClockWindow).studyClock.counting() &&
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
  await startQuickPractice(page);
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
  await second.getByRole('button', { name: 'Finish session', exact: true }).click();
  await confirmDialog(second);
  await expect(second.locator('.results-metrics')).toContainText('24s');
  await expect(second.locator('.results-metrics')).toContainText('Not assessed');
  await second.screenshot({
    animations: 'disabled',
    path: info.outputPath('study-results-desktop.png'),
  });
  await second.goto('/');
  await expect(second.locator('.today-panel')).toContainText('24s');
  await expect(second.locator('.today-panel')).not.toContainText('Accuracy');
  await tick(second, 20000, 'blur');
  await tick(second, 0, 'focus');
  await second.locator('.sidebar').getByRole('link', { name: 'Statistics' }).click();
  await expect(second.locator('.study-statistics')).toContainText('General practice');
  await expect(second.locator('.study-statistics')).toContainText('24s');
  const recorded = await ledger(second);
  expect(recorded).toHaveLength(3);
  expect(recorded.every((row) => row.exercise === 'ja-en-type' && !row.packId)).toBe(true);
});

test('a tab holding the clock discards time from before another tab replaced the ledger (A37)', async ({
  context,
  page,
}) => {
  await deterministicTime(context);
  const fixture = refinementFixture();
  const packId = fixture.packs[0].id;
  const old: StudyTime = {
    id: crypto.randomUUID(),
    day: '2026-01-01',
    exercise: 'reading',
    durationMs: 60000,
  };
  await seed(page, {
    words: fixture.words,
    packs: fixture.packs,
    studyTime: [old],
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
  await startQuickPractice(page);
  await expect(page.getByLabel('Your answer')).toBeVisible();
  await clockHeld(page);
  await tick(page, 9000);
  const sessionUrl = page.url();
  // Another tab resets study time: same transaction as Settings, a fresh generation. It runs on
  // a separate raw connection so this tab keeps focus (opening a page would blur and flush it).
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('kotoba');
        open.onsuccess = () => {
          const tx = open.result.transaction(['studyTime', 'metadata'], 'readwrite');
          tx.objectStore('studyTime').clear();
          tx.objectStore('metadata').put({
            key: 'study-time-generation',
            value: crypto.randomUUID(),
          });
          tx.oncomplete = () => {
            open.result.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
  );
  await tick(page, 3000);
  await page.getByRole('button', { name: 'Save & exit', exact: true }).click();
  await page.getByRole('heading', { name: 'Practice', exact: true }).waitFor();
  // The held checkpoint belongs to the replaced ledger and is never written (a late write would
  // also appear in the final ledger below).
  expect(await ledger(page)).toEqual([]);
  await page.goto(sessionUrl);
  await expect(page.getByLabel('Your answer')).toBeVisible();
  await clockHeld(page);
  await tick(page, 5000);
  await page.getByRole('button', { name: 'Save & exit', exact: true }).click();
  await expect.poll(async () => (await ledger(page)).map((row) => row.durationMs)).toEqual([5000]);
});

function finishedExam(id: string, packId: string, words: Word[], complete: boolean) {
  const startedAt = '2026-01-03T12:00:00.000Z';
  const config = { ...defaultConfig, mode: 'exam' as const, count: words.length };
  const questions = words.map((word, i) =>
    registry['ja-en-type'].generate(word, words, seeded(i), config, words.length),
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
    officialExam: {
      packId,
      // An earlier-format exam saved before F03 fingerprinted word fields only.
      contents: JSON.stringify(JSON.parse(packContents(words, [])).slice(0, -1)),
      configuration: 'word-building-v1',
    },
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
    '02 — Village shops and market conversations ' + 'LongUnbrokenPackName'.repeat(4),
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
  const words = fixture.words.map((word, i) => ({
    ...word,
    packIds: packs.map((pack) => pack.id),
    manuallyDifficult: i === 0 || i === 4,
  }));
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
  // v0.17.0 (56): Packs lists every pack; a folder is a filter with its own counts.
  const folder = page
    .getByRole('navigation', { name: 'Folders' })
    .getByRole('link', { name: folders[0].name, exact: true });
  await page.screenshot({
    animations: 'disabled',
    path: info.outputPath('study-folders-desktop.png'),
  });
  await folder.click();
  await expect(page.locator('.folder-summary')).toContainText('5 packs · 7 words');
  const folderUrl = page.url();
  const card = (i: number) =>
    page
      .locator('.pack-card')
      .filter({ has: page.getByRole('heading', { name: names[i], exact: true }) });
  await expect(card(0)).toContainText('7 words · 1h 24m');
  await expect(card(0).getByRole('button', { name: 'Practice', exact: true })).toBeVisible();
  await expect(card(1)).toContainText('3 of 7 words introduced');
  await expect(card(1).getByRole('button', { name: 'Resume introduction' })).toBeVisible();
  const difficult = card(1).getByRole('button', { name: /^Practice difficult words/ });
  await expect(difficult).toHaveAccessibleName('Practice difficult words (1)');
  await expect(difficult).toBeEnabled();
  // v0.15.3: the smaller quiet action keeps visible hover, press and focus states.
  const normalBackground = await difficult.evaluate(
    (button) => getComputedStyle(button).backgroundColor,
  );
  await expect(difficult).toHaveCSS('opacity', '1');
  await difficult.hover();
  await expect(difficult).not.toHaveCSS('background-color', normalBackground);
  await page.mouse.down();
  await expect(difficult).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, 1)');
  await page.mouse.move(0, 0);
  await page.mouse.up();
  await page.keyboard.press('Tab');
  await difficult.focus();
  await expect(difficult).toBeFocused();
  await expect(difficult).toHaveCSS('outline-style', 'solid');
  // Compare the same variant under its native disabled state.
  await difficult.evaluate((button: HTMLButtonElement) => {
    button.disabled = true;
  });
  await expect(difficult).toHaveCSS('opacity', '0.45');
  await difficult.evaluate((button: HTMLButtonElement) => {
    button.disabled = false;
  });
  await expect(card(2).getByRole('button', { name: 'Retake exam' })).toBeVisible();
  // A passed pack: one exam status, the two large actions, then the smaller ones.
  await expect(card(3)).toContainText('Exam passed');
  await expect(card(3)).not.toContainText('Learned');
  const main = card(3).locator('.pack-main-actions').getByRole('button');
  await expect(main).toHaveCount(2);
  await expect(main.first()).toHaveAccessibleName(/Practice/);
  await expect(main.last()).toHaveAccessibleName('Retake exam');
  const minor = card(3).locator('.pack-minor-actions');
  await expect(minor.getByRole('button')).toHaveAccessibleName(
    /^Practice difficult words \(\d+\)$/,
  );
  await expect(card(3).getByRole('button', { name: 'Exam history' })).toHaveCount(0);
  await expect(card(4)).toContainText('Not started');
  await expect(card(4).getByRole('button', { name: 'Start learning' })).toBeVisible();
  // No difficult word yet: the action stays visible with (0), disabled (v0.14.5).
  const none = card(4).locator('.pack-minor-actions').getByRole('button');
  await expect(none).toHaveCount(1);
  await expect(none).toHaveAccessibleName('Practice difficult words (0)');
  await expect(none).toBeDisabled();
  expect((await card(0).boundingBox())!.width).toBeGreaterThan(500);
  for (const i of [0, 1, 2, 3, 4]) {
    const overview = (await card(i).getByRole('link', { name: 'Overview' }).boundingBox())!;
    const cardBox = (await card(i).boundingBox())!;
    const primary = (await card(i).locator('.pack-main-actions .btn').first().boundingBox())!;
    // Full-width primary action; Overview below it, inside the card, with a 44 px target.
    expect(primary.width).toBeGreaterThan(cardBox.width * 0.8);
    expect(overview.y).toBeGreaterThan(primary.y + primary.height);
    expect(overview.x + overview.width).toBeLessThanOrEqual(cardBox.x + cardBox.width);
    expect(overview.height).toBeGreaterThanOrEqual(44);
  }
  await page.screenshot({
    animations: 'disabled',
    path: info.outputPath('study-packs-desktop.png'),
    fullPage: true,
  });

  const more = card(0).getByRole('button', { name: /^Manage / });
  await more.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  // v0.16.0: Manage pack holds management only (PD-05).
  await expect(page.getByRole('group', { name: 'Learning actions' })).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Pack management' })).toBeVisible();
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

  await page.setViewportSize({ width: 320, height: 700 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await expect(card(1).getByRole('link', { name: 'Overview' })).toHaveCSS('white-space', 'nowrap');
  await card(1)
    .getByRole('button', { name: /^Practice difficult words/ })
    .click();
  await clockHeld(page);
  const review = (await readTable<Session>(page, 'sessions')).find((s) => s.status === 'active')!;
  expect(review.config).toMatchObject({
    packActivity: 'difficult',
    packIds: [packs[1].id],
    introducedOnly: true,
  });
  expect([
    ...new Set(
      review.questions.flatMap((question) =>
        question.targets
          .filter((target) => !question.matchingSupportIds?.includes(target.id))
          .map((target) => target.id),
      ),
    ),
  ]).toEqual([members[0].id]);
  expect(
    review.questions
      .flatMap((q) => [...q.targets, ...q.choices])
      .every(({ id }) => members.slice(0, 3).some((word) => word.id === id)),
  ).toBe(true);
  await tick(page, 4000);
  await page.getByRole('button', { name: 'Save & exit' }).click();
  await expect(page.getByRole('button', { name: 'Resume practice', exact: true })).toBeVisible();
  // An active session no longer hides the action (v0.14.5).
  await expect(page.getByRole('button', { name: /^Practice difficult words/ })).toBeVisible();
  await page.getByRole('button', { name: 'Resume practice', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`session=${review.id}$`));
  await page.getByRole('button', { name: 'Finish session' }).click();
  await confirmDialog(page);
  await expect(page.getByRole('heading', { name: 'Session results' })).toBeVisible();
  await expect
    .poll(async () => (await ledger(page)).find((row) => row.sessionId === review.id)?.packId)
    .toBe(packs[1].id);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/packs');
  await page.screenshot({
    animations: 'disabled',
    path: info.outputPath('study-folders-mobile.png'),
  });
  await page.goto(folderUrl);
  await card(2).getByRole('button', { name: 'Retake exam' }).click();
  // The entrance is not learning time; the exam counts from Begin exam (D14).
  await page.getByRole('button', { name: 'Begin exam' }).click();
  await clockHeld(page);
  await tick(page, 7000);
  await page.getByRole('button', { name: 'Save & exit' }).click();
  await expect(page.getByRole('button', { name: 'Resume exam' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Retake exam' })).toBeVisible();
  await page.getByRole('button', { name: 'Resume exam' }).click();
  await clockHeld(page);
  await tick(page, 5000);
  await page.locator('.exam-submit-footer button').click();
  await confirmDialog(page);
  await expect(page.getByRole('heading', { name: 'Submitted incomplete' })).toBeVisible();
  await expect(page.locator('.exam-metrics').getByText('12s', { exact: true })).toBeVisible();
  await page.screenshot({
    animations: 'disabled',
    path: info.outputPath('study-exam-results-mobile.png'),
  });

  await page.goto('/statistics');
  // The total is in the History summary; the panel keeps chart and breakdowns (PA-16).
  await expect(page.locator('.statistics-summary')).toContainText('1h 27m');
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

test('study statistics opens both complete breakdowns when six rows are available', async ({
  page,
}, info) => {
  const basePack = refinementFixture().packs[0];
  const packs = Array.from({ length: 5 }, (_, i) => ({
    ...basePack,
    id: `study-detail-${i}`,
    name: `Synthetic study pack ${i + 1}`,
  }));
  const exercises = [
    'introduction',
    'matching',
    'ja-en-type',
    'reading',
    'mental',
    'word-building',
  ] as const;
  await seed(page, {
    packs,
    studyTime: exercises.map(
      (exercise, i) =>
        ({
          id: `study-detail-${i}`,
          exercise,
          durationMs: (i + 1) * 60000,
          day: localDay(Date.now()),
          packId: packs[i]?.id,
        }) satisfies StudyTime,
    ),
  });
  await page.goto('/statistics');
  for (const [title, slug] of [
    ['By pack', 'study-by-pack'],
    ['By exercise', 'study-by-exercise'],
  ] as const) {
    const breakdown = page
      .locator('.study-breakdowns > div')
      .filter({ has: page.getByRole('heading', { name: title }) });
    await breakdown.getByRole('button', { name: 'View all 6', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: title });
    await expect(dialog.locator('dt')).toHaveCount(6);
    await captureDialog(page, title, slug, info);
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  }
});

test('Today stays compact with large totals and formats hours, minutes and seconds', async ({
  page,
}) => {
  const fixture = refinementFixture();
  const timestamp = new Date().toISOString();
  const activity = finishedExam('today-example', fixture.packs[0].id, fixture.words, true);
  await seed(page, {
    attempts: Array.from({ length: 12345 }, (_, i) => ({
      ...activity.attempts[0],
      id: `today-attempt-${i}`,
      vocabularyId: `today-word-${i}`,
      timestamp,
    })),
    studyTime: [
      {
        id: crypto.randomUUID(),
        day: localDay(Date.parse(timestamp)),
        exercise: 'ja-en-type',
        durationMs: (123 * 3600 + 17 * 60 + 24) * 1000,
      },
    ],
  });
  await page.reload();
  const today = page.locator('.today-panel');
  for (const width of [1440, 320]) {
    await page.setViewportSize({ width, height: 900 });
    // v0.16.0: the study time leads Today; Words practiced and Sessions completed follow.
    const time = today.locator('.today-statistics-time');
    const words = today.locator('.summary-metric').first();
    await expect(time.locator('strong')).toHaveText('123h 17m 24s');
    await expect(time.locator('small')).toHaveText('24s');
    await expect(words.locator('strong')).toHaveText('12345');
    await expect(today.locator('.summary-metric')).toHaveCount(2);
    const top = (await time.boundingBox())!;
    const below = (await words.boundingBox())!;
    expect(below.y).toBeGreaterThanOrEqual(top.y + top.height);
    const left = (await words.boundingBox())!;
    const right = (await today.locator('.summary-metric').nth(1).boundingBox())!;
    expect(right.x - left.x - left.width).toBeGreaterThanOrEqual(18);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
  }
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
  const start = page.getByRole('button', { name: 'Start learning' });
  await expect(start).toBeVisible();
  // App schedules background packing at the same 30 s delay. Ignore timers already
  // registered on the pack page before the study clock requests its lock.
  await page.evaluate(() => (window as unknown as ClockWindow).studyClock.watchNewTimers());
  await start.click();
  await expect(page.locator('.discovery-question .question-prompt')).toBeVisible();
  await clockHeld(page);
  await tick(page, 5000);
  await expect(page.locator('.study-indicator')).toContainText('0m 05s');
  // The introduction's Continue sits in the action footer on phones (v0.14.11).
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.locator('.discovery-question')).toContainText(word.meanings[0]);
  await tick(page, 6000, 'freeze');
  await expect(page.locator('.study-indicator')).toContainText('0m 11s');
  await tick(page, 25000, 'resume');
  await expect(page.locator('.study-indicator')).toContainText('0m 11s');
  await clockHeld(page);
  await tick(page, 13000);
  await page.getByRole('button', { name: 'Save & exit', exact: true }).click();
  await expect(page.locator('.pack-card')).toContainText('1 word · 24s');
  const rows = await ledger(page);
  expect(rows).toEqual([
    expect.objectContaining({ packId: pack.id, exercise: 'introduction', durationMs: 24000 }),
  ]);
  await page.getByRole('button', { name: 'Resume introduction', exact: true }).click();
  await expect(page.locator('.discovery-question')).toContainText(word.meanings[0]);
});

test('backgrounding pauses Today and the official countdown until Resume (24A)', async ({
  page,
  context,
}) => {
  await deterministicTime(context);
  await seedPack(page, examReadyFixture(12));
  await page.goto('/packs/synthetic-pack/exam');
  await page.getByRole('button', { name: 'Begin exam' }).click();
  await clockHeld(page);
  const today = page.locator('.study-indicator');
  const clock = page.getByRole('timer');
  const start = await clock.innerText();
  const limit = start.split(':').reduce((seconds, part) => seconds * 60 + Number(part), 0) * 1000;
  await tick(page, 2000, 'hidden');
  await expect(today).toContainText('0m 02s');
  await tick(page, 10000, 'visible');
  // Returning keeps the exam covered; neither clock ran, and neither runs before Resume.
  await expect(page.locator('.exam-cover')).toBeVisible();
  await tick(page, 5000);
  await expect(clock).toHaveText(countdown(limit - 2000));
  await expect(today).toContainText('0m 02s');
  await uncoverExam(page);
  await clockHeld(page);
  await page.getByRole('button', { name: 'All questions' }).click();
  await page.locator('.exam-marker').last().click();
  await expect(page.getByRole('button', { name: /^Question 12,/ })).toHaveAttribute(
    'aria-current',
    'step',
  );
  await tick(page, 3000);
  await expect(today).toContainText('0m 05s');
  await expect(clock).toHaveText(countdown(limit - 5000));
  await page.getByRole('button', { name: 'Save & exit' }).click();
  await expect(clock).toHaveCount(0);
  await tick(page, 60000);
  await expect(today).toContainText('0m 05s');
});
