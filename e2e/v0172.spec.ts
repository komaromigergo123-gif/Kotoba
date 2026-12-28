import { mkdirSync } from 'node:fs';
import { badgeContrast, expect, readTable, test, type Page } from './fixtures';
import {
  defaultConfig,
  isolatedSessionId,
  type Attempt,
  type Session,
  type Skill,
  type ExerciseId,
  type Word,
} from '../src/domain/models';
import { groupAttempts } from '../src/analytics/metrics';
import { sessionRecoveryChanges } from '../src/progression/sessionRecovery';
import { registry, seeded } from '../src/practice/exercises';

// v0.17.2 (owner issue #24): difficult-word practice recovers what is difficult, and its results,
// header and badges say so. Synthetic data only.
const shots = process.env.KOTOBA_SHOTS ?? 'artifacts/v0172';
mkdirSync(shots, { recursive: true });
const t = '2026-01-01T00:00:00.000Z';
const packName = 'Zelda • 01 — Game menus and settings';
const words = (
  [
    ['now', '現在地', 'げんざいち', 'current location'],
    ['shake', '振動', 'しんどう', 'vibration'],
    ['sort', '並び替え', 'ならびかえ', 'sorting'],
    ['book', '本', 'ほん', 'book'],
    ['water', '水', 'みず', 'water'],
    ['dog', '犬', 'いぬ', 'dog'],
    ['sky', '空', 'そら', 'sky'],
    ['mountain', '山', 'やま', 'mountain'],
  ] as const
).map(([id, japanese, reading, meaning]): Word => ({
  id,
  japanese,
  reading,
  meanings: [meaning],
  readings: [],
  acceptedJapanese: [],
  notes: '',
  source: '',
  tags: [],
  packIds: ['zelda'],
  createdAt: t,
  updatedAt: t,
  archived: false,
}));
const exerciseOf: Partial<Record<Skill, ExerciseId>> = {
  meaning: 'ja-en-type',
  reading: 'reading',
  construction: 'word-building',
  contextual: 'sentence-completion',
  production: 'en-ja-type',
};
let serial = 0;
/** Recorded first answers: x is a miss, o a correct answer. */
const history = (id: string, skill: Skill, results: string) =>
  [...results].map((mark): Attempt => {
    const n = serial++;
    const result = mark === 'o' ? 'correct' : 'incorrect';
    return {
      id: `history-${n}`,
      sessionId: `history-${n}`,
      questionId: `history-${n}`,
      vocabularyId: id,
      exercise: exerciseOf[skill]!,
      variant: exerciseOf[skill]!,
      skill,
      prompt: 'x',
      expected: ['x'],
      answer: 'x',
      result,
      automaticResult: result,
      phase: 'initial',
      hint: false,
      reveal: false,
      durationMs: 1,
      timestamp: new Date(Date.parse(t) + n * 1000).toISOString(),
    };
  });
const sentence = {
  id: 'now-sentence',
  japanese: '現在地を見る。',
  translation: 'I look at my current location.',
  vocabularyIds: ['now'],
  targetVocabularyId: 'now',
  targetSurface: '現在地',
  segments: [
    { text: '現在地', blank: true, acceptedAnswers: ['現在地', 'げんざいち'] },
    { text: 'を見る。', blank: false, acceptedAnswers: [] },
  ],
};
async function put(page: Page, rows: Record<string, unknown[]>) {
  await page.evaluate(
    (rows) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('kotoba');
        open.onsuccess = () => {
          const tx = open.result.transaction(Object.keys(rows), 'readwrite');
          for (const [table, list] of Object.entries(rows))
            for (const row of list) tx.objectStore(table).put(row);
          tx.oncomplete = () => {
            open.result.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    rows,
  );
}
async function library(page: Page, rows: Record<string, unknown[]> = {}) {
  await page.goto('/');
  await page.getByRole('heading', { name: 'Home', exact: true }).waitFor();
  await put(page, {
    packs: [{ id: 'zelda', name: packName, description: '', starter: false }],
    words,
    examples: [sentence],
    ...rows,
  });
}
const active = async (page: Page) =>
  (await readTable<Session>(page, 'sessions')).find((s) => s.status === 'active');
const noOverflow = async (page: Page) =>
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
  ).toBeLessThanOrEqual(1);
async function both(page: Page, name: string) {
  for (const theme of ['dark', 'light'] as const) {
    await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
    await page.screenshot({ path: `${shots}/${name}-${theme}.png`, animations: 'disabled' });
  }
  await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'));
}
/** Answers the shown question like a learner. */
async function answer(page: Page, right = true) {
  const session = (await active(page))!;
  const q = session.questions[session.index];
  if (q.exercise === 'word-building') {
    const wanted = [...q.expected[0]];
    const left = [...q.tiles!];
    for (const tile of right ? wanted : [q.tiles!.find((x) => x !== wanted[0])!]) {
      const at = left.indexOf(tile);
      left[at] = '';
      await page.locator('.word-building-tiles button').nth(at).click();
    }
  } else if (registry[q.exercise].render === 'choice') {
    const pick = q.choices.find((c) => (c.id === q.targets[0].id) === right)!;
    await page
      .locator('.question-area')
      .getByRole('button', { name: pick.label, exact: true })
      .click();
    return q;
  } else await page.locator('[data-practice-answer]').fill(right ? q.expected[0] : 'まちがい');
  await page.getByRole('button', { name: /^Check answer/ }).click();
  await expect(page.locator('.feedback')).toBeVisible();
  return q;
}
const next = (page: Page) => page.getByRole('button', { name: /^Continue/ }).click();

for (const [name, viewport] of [
  ['desktop', { width: 1440, height: 900 }],
  ['phone', { width: 360, height: 780 }],
] as const)
  test(`ten correct answers all reach the results on ${name}`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize(viewport);
    await library(page, {
      attempts: [
        ...history('now', 'contextual', 'xxoo'),
        ...history('shake', 'meaning', 'xx'),
        ...history('shake', 'reading', 'xxoo'),
        ...history('sort', 'construction', 'xx'),
        ...history('sort', 'meaning', 'xx'),
        ...history('now', 'meaning', 'xx'),
        ...history('now', 'reading', 'xx'),
        ...history('sort', 'reading', 'xx'),
        ...history('dog', 'meaning', 'xx'),
        ...history('dog', 'reading', 'xx'),
        // Retired production stays in history only.
        ...history('dog', 'production', 'xx'),
      ],
    });
    await page.goto('/practice');
    const start = page.getByRole('button', { name: 'Difficult words (4)' });
    await expect(start.locator('.difficult-count')).toHaveText('4');
    for (const theme of ['dark', 'light']) {
      await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
      expect(await badgeContrast(start.locator('.difficult-count'))).toBeGreaterThanOrEqual(4.5);
    }
    await both(page, `hub-${name}`);
    await start.click();
    await expect(page.locator('.exercise-header h1')).toHaveText('Difficult words');
    await expect(page.locator('.exercise-count')).toHaveText('1 / 10');
    const started = (await active(page))!;
    for (let i = 0; i < 10; i++) {
      const q = await answer(page);
      expect(['sentence-completion', 'ja-en-type', 'reading', 'word-building']).toContain(
        q.exercise,
      );
      if (i === 4) {
        // The queue and streaks are saved data: a reload changes nothing.
        const saved = await active(page);
        await page.reload();
        await expect(page.locator('.feedback')).toBeVisible();
        expect(await active(page)).toEqual(saved);
      }
      await next(page);
      if (i < 9) await expect(page.locator('.exercise-count')).toHaveText(`${i + 2} / 10`);
    }
    await expect(page.getByRole('heading', { name: 'Session results' })).toBeVisible();
    await expect(page.locator('.results-metrics')).toContainText('100%');
    const attempts = await readTable<Attempt>(page, 'attempts');
    expect(attempts.filter((a) => a.sessionId === started.id)).toHaveLength(10);
    const changes = sessionRecoveryChanges(started.id, words, groupAttempts(attempts));
    const steps = changes.flatMap((change) => change.steps);
    // Every answer moved a streak by one, and the page shows exactly the stored evidence.
    expect(steps.reduce((n, s) => n + (s.status === 'recovered' ? 3 : s.after) - s.before, 0)).toBe(
      10,
    );
    const region = page.getByRole('region', { name: 'Difficulty changes' });
    await expect(region.locator('.recovery-meter')).toHaveCount(steps.length);
    await expect(region.getByText('Skill corrected')).toHaveCount(
      steps.filter((s) => s.status === 'recovered').length,
    );
    await expect(region.locator('.recovery-outcome[data-cleared]')).toHaveCount(
      changes.filter((c) => c.cleared).length,
    );
    await expect(region).not.toContainText(/\d\/\d|→/);
    const green = await page.evaluate(() => {
      const probe = document.body.appendChild(document.createElement('i'));
      probe.style.color = 'var(--green)';
      const { color } = getComputedStyle(probe);
      probe.remove();
      return color;
    });
    const filled = region.locator('.recovery-meter > [data-filled]');
    expect(await filled.first().evaluate((n) => getComputedStyle(n).backgroundColor)).toBe(green);
    const card = page.locator('.results-metrics > div').filter({ hasText: 'Difficult words' });
    await expect(card.locator('strong')).toHaveText(
      String(4 - changes.filter((c) => c.cleared).length),
    );
    await noOverflow(page);
    await region.scrollIntoViewIfNeeded();
    await both(page, `results-${name}`);
    // Only active skills explain difficulty.
    await page.goto('/statistics');
    await page.getByRole('button', { name: /^View list/ }).click();
    const dog = page.locator('.difficult-list > li').filter({ hasText: '犬' });
    await expect(dog).not.toContainText('The meaning you missed is no longer on this word');
    await both(page, `list-${name}`);
    // Home follows the finished practice and leads back to it.
    await page.goto('/');
    const hero = page.locator('.learning-hero');
    await expect(hero.getByRole('heading', { name: 'Difficult words' })).toBeVisible();
    await hero.getByRole('button', { name: /^Practice difficult words/ }).click();
    await expect(page.locator('.exercise-header h1')).toHaveText('Difficult words');
    await page.getByRole('button', { name: 'Save & exit' }).click();
    await page.goto('/');
    await expect(hero.getByRole('link', { name: 'Resume practice' })).toBeVisible();
    await both(page, `home-${name}`);
    const again = (await active(page))!;
    expect(isolatedSessionId(again.id)).toBe(true);
    await hero.getByRole('link', { name: 'Resume practice' }).click();
    await expect(page).toHaveURL(new RegExp(again.id));
  });

for (const [name, viewport] of [
  ['desktop', { width: 1440, height: 900 }],
  ['phone', { width: 320, height: 640 }],
] as const)
  test(`a miss shows a reset streak and its named retry on ${name}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await library(page, {
      attempts: [...history('shake', 'meaning', 'xxoo'), ...history('sort', 'reading', 'xxoo')],
    });
    await page.goto('/practice');
    await page.getByRole('button', { name: 'Difficult words (2)' }).click();
    await page.locator('.practice-active').waitFor();
    // Miss the word that was one answer from recovery, whenever it comes first.
    let missed = '';
    let retried = false;
    for (let i = 0; i < 14 && !retried; i++) {
      const s = (await active(page))!;
      const q = s.questions[s.index];
      if (q.phase === 'corrective') {
        const badge = page.locator('.retry-status');
        await expect(badge).toHaveText('Retry');
        expect(await badgeContrast(badge)).toBeGreaterThanOrEqual(4.5);
        await expect(page.locator('.exercise-retries')).toHaveCount(0);
        await expect(page.locator('.exercise-count')).toHaveText(/ \/ 3$/);
        await noOverflow(page);
        await both(page, `retry-${name}`);
        retried = true;
        break;
      }
      await expect(page.locator('.retry-status')).toHaveCount(0);
      const miss: boolean = !missed;
      if (miss) missed = q.targets[0].japanese;
      await answer(page, !miss);
      await next(page);
    }
    expect(retried).toBe(true);
    await page.getByRole('button', { name: /^Finish session/ }).click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: /^Finish session/ })
      .click();
    await expect(page.getByRole('heading', { name: 'Session results' })).toBeVisible();
    const row = page
      .getByRole('region', { name: 'Difficulty changes' })
      .locator('.difficult-list > li')
      .filter({ hasText: missed });
    await expect(row).toContainText('Streak reset');
    const meter = row.locator('.recovery-meter[data-tone="reset"]');
    await expect(meter).toBeVisible();
    const segment = await meter
      .locator('span:not([data-filled])')
      .first()
      .evaluate((n) => [getComputedStyle(n).borderTopColor, getComputedStyle(n).backgroundColor]);
    expect(segment).toEqual(['rgb(242, 153, 165)', 'rgba(0, 0, 0, 0)']);
    await row.scrollIntoViewIfNeeded();
    await both(page, `reset-${name}`);
  });

test('marks without automatic removal are practiced alone and say so', async ({ page }) => {
  await library(page, {
    words: words.map((w, i) => ({ ...w, manuallyDifficult: i === 0 })),
  });
  await page.goto('/practice');
  await page.getByRole('button', { name: 'Difficult words (1)' }).click();
  await expect(page.locator('.exercise-header-details')).toHaveText('All vocabulary');
  await page.getByRole('button', { name: /^Finish session/ }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /^Finish session/ })
    .click();
  await expect(page.getByText(/^Practice only: correct answers cannot clear/)).toBeVisible();
  await both(page, 'practice-only');
});

test('a long pack name and its group are never cut off in the header', async ({ page }) => {
  const config = {
    ...defaultConfig,
    packIds: ['zelda'],
    packActivity: 'preparation' as const,
    preparation: true,
    introducedOnly: true,
    preparationGroupId: 'g5',
    exercises: ['ja-en-type' as const],
  };
  const session: Session = {
    id: 'group-review',
    config,
    seed: 1,
    startedAt: t,
    status: 'active',
    questions: words.slice(0, 3).map((word, i) => ({
      ...registry['ja-en-type'].generate(word, words, seeded(i), config, 1),
      id: `q${i}`,
      phase: 'initial' as const,
    })),
    index: 0,
    resolved: [],
    hintedQuestionIds: [],
    planned: 3,
  };
  await library(page, {
    sessions: [session],
    packLearning: [
      {
        version: 1,
        packId: 'zelda',
        preferences: {
          groupSize: 10,
          objective: 'balanced',
          retrieval: 'mixed',
          includePrevious: true,
        },
        completedCollection: false,
        packDeleted: false,
        deletedVocabularyIds: [],
        groups: [
          {
            id: 'g5',
            wordIds: words.map(({ id }) => id),
            introduced: Object.fromEntries(words.map(({ id }) => [id, { source: 'discovered' }])),
            phase: 'complete',
            sessionIds: [],
            checkSkipped: false,
            finishedEarly: false,
          },
        ],
      },
    ],
  });
  for (const width of [1440, 1000, 820, 660]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/practice?session=group-review');
    await page.locator('[data-practice-answer]').waitFor();
    const details = page.locator('.exercise-header-details');
    await expect(details).toBeVisible();
    // A fully introduced group is only named: its “8 / 8” says nothing any more.
    await expect(details).toHaveText(`${packName} · Group 1 · 8 / 8 in pack`);
    expect(
      await details.evaluate((e) => [
        e.scrollWidth <= e.clientWidth,
        getComputedStyle(e).textOverflow,
      ]),
    ).toEqual([true, 'clip']);
    const [box, bar] = await Promise.all([
      details.boundingBox(),
      page.locator('.exercise-progress').boundingBox(),
    ]);
    expect(box!.y + box!.height).toBeLessThanOrEqual(bar!.y);
    await noOverflow(page);
    await page.screenshot({ path: `${shots}/header-${width}.png`, animations: 'disabled' });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('.exercise-header h1')).toBeVisible();
  await noOverflow(page);
  await both(page, 'header-390');
  await page.getByRole('button', { name: 'Voice volume' }).click();
  await both(page, 'volume-390');
});
