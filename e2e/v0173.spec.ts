import { mkdirSync } from 'node:fs';
import { badgeContrast, expect, readTable, test, type Page } from './fixtures';
import {
  defaultConfig,
  type Attempt,
  type ExerciseId,
  type Session,
  type Skill,
  type Word,
} from '../src/domain/models';
import { registry, seeded } from '../src/practice/exercises';

// v0.17.3 (owner issue #25): Retry as a status, clear results cards, and a way out of the
// difficulties that retired exercises recorded. Synthetic data only.
const shots = process.env.KOTOBA_SHOTS ?? 'artifacts/v0173';
mkdirSync(shots, { recursive: true });
const t = '2026-01-01T00:00:00.000Z';
const at = (n: number) => new Date(Date.parse(t) + n * 1000).toISOString();
const words = (
  [
    ['bridge', '橋', 'はし', 'bridge'],
    ['shake', '振動', 'しんどう', 'vibration'],
    ['sort', '並び替え', 'ならびかえ', 'sorting'],
    ['water', '水', 'みず', 'water'],
    ['dog', '犬', 'いぬ', 'dog'],
    ['sky', '空', 'そら', 'sky'],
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
  packIds: [],
  createdAt: t,
  updatedAt: t,
  archived: false,
}));
const sentence = {
  id: 'on-bridge',
  japanese: '橋を渡る。',
  translation: 'SECRET TRANSLATION.',
  vocabularyIds: ['bridge'],
  targetVocabularyId: 'bridge',
  targetSurface: '橋',
  contextMeanings: ['bridge'],
  segments: [
    { text: '橋', blank: true, acceptedAnswers: ['橋'] },
    { text: 'を渡る。', blank: false, acceptedAnswers: [] },
  ],
};
const exerciseOf: Partial<Record<Skill, ExerciseId>> = {
  meaning: 'ja-en-type',
  reading: 'reading',
  construction: 'word-building',
  production: 'en-ja-type',
  understanding: 'context-meaning',
};
let serial = 0;
/** Recorded first answers: x is a miss, o a correct answer. */
const history = (id: string, skill: Skill, results: string, sessionId?: string) =>
  [...results].map((mark): Attempt => {
    const n = serial++;
    const result = mark === 'o' ? 'correct' : 'incorrect';
    const [meaning] = words.find((word) => word.id === id)!.meanings;
    return {
      id: `history-${n}`,
      sessionId: sessionId ?? `history-${n}`,
      questionId: `history-${n}`,
      vocabularyId: id,
      exercise: exerciseOf[skill]!,
      variant: exerciseOf[skill]!,
      skill,
      prompt: skill === 'production' ? meaning : 'x',
      expected: skill === 'understanding' ? [meaning] : ['x'],
      answer: 'x',
      result,
      automaticResult: result,
      phase: 'initial',
      hint: false,
      reveal: false,
      durationMs: 1,
      timestamp: at(n),
    };
  });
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
  await put(page, { words, examples: [sentence], ...rows });
}
const fits = async (page: Page) =>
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
const saved = (overrides: Partial<Session>): Session => ({
  id: 'saved',
  config: { ...defaultConfig, exercises: ['ja-en-type'] },
  seed: 1,
  startedAt: t,
  status: 'active',
  questions: [],
  index: 0,
  resolved: [],
  hintedQuestionIds: [],
  planned: 1,
  ...overrides,
});

for (const exercise of [
  'ja-en-type',
  'ja-en-choice',
  'matching',
  'reading',
  'mental',
  'word-building',
  'sentence-choice',
  'context-meaning',
] as const)
  test(`a resumed retry reads as a status in ${exercise}`, async ({ page }) => {
    const make = (phase: 'initial' | 'corrective', id: string) => ({
      ...registry[exercise].generate(words[0], words, seeded(2), defaultConfig, 3, [sentence]),
      id,
      phase,
      ...(phase === 'corrective' ? { retryOf: 'first' } : {}),
    });
    const questions = [make('initial', 'first'), make('corrective', 'again')];
    await library(page, { sessions: [saved({ questions, index: 1, planned: 2 })] });
    const status = page.locator('.retry-status');
    for (const [width, height] of [
      [1440, 900],
      [390, 844],
      [320, 640],
    ]) {
      await page.setViewportSize({ width, height });
      await page.goto('/practice?session=saved');
      await expect(status).toHaveText('Retry question');
      const look = await status.evaluate((node) => {
        const s = getComputedStyle(node);
        return {
          tag: node.tagName,
          background: s.backgroundColor,
          border: s.borderTopWidth,
          padding: s.padding,
          cursor: s.cursor,
          shadow: s.boxShadow,
          focusable: (node as HTMLElement).tabIndex,
          control: !!node.closest('button, a, [role="button"], [tabindex]:not([tabindex="-1"])'),
          weight: Number(s.fontWeight) >= 600,
          size: parseFloat(s.fontSize) >= 14,
          once: s.animationIterationCount,
          clipped: node.scrollWidth > node.clientWidth + 1,
        };
      });
      expect(look).toEqual({
        tag: 'SPAN',
        background: 'rgba(0, 0, 0, 0)',
        border: '0px',
        padding: '0px',
        cursor: 'auto',
        shadow: 'none',
        focusable: -1,
        control: false,
        weight: true,
        size: true,
        once: '1',
        clipped: false,
      });
      for (const theme of ['dark', 'light']) {
        await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
        expect(await badgeContrast(status)).toBeGreaterThanOrEqual(4.5);
      }
      // Name, status, how many retries and position never overlap.
      await status.evaluate((node) =>
        Promise.all(node.getAnimations().map((animation) => animation.finished)),
      );
      const boxes = await page
        .locator('.exercise-progress-label')
        .locator('h2, .retry-status, .exercise-retries, .exercise-count')
        .evaluateAll((nodes) =>
          nodes.map((n) => {
            const { left, right, top, bottom } = n.getBoundingClientRect();
            return { left, right, top, bottom };
          }),
        );
      expect(boxes).toHaveLength(4);
      for (const [i, a] of boxes.entries()) {
        expect(a.right).toBeLessThanOrEqual(width);
        for (const b of boxes.slice(i + 1))
          expect(
            a.right <= b.left + 0.5 ||
              b.right <= a.left + 0.5 ||
              a.bottom <= b.top + 0.5 ||
              b.bottom <= a.top + 0.5,
          ).toBe(true);
      }
      await fits(page);
      await both(page, `retry-${exercise}-${width}`);
    }
    // The first time it was asked, it is an ordinary question.
    await put(page, { sessions: [saved({ questions, index: 0, planned: 2 })] });
    await page.reload();
    await expect(page.locator('.exercise-count')).toHaveText(/^1 \/ /);
    await expect(status).toHaveCount(0);
  });

test('the retry emphasis plays once, not on typing or an answer, and respects reduced motion', async ({
  page,
}) => {
  const question = {
    ...registry['ja-en-type'].generate(words[0], words, seeded(1), defaultConfig, 1),
    phase: 'corrective' as const,
  };
  await library(page, {
    sessions: [saved({ questions: [question, { ...question, id: 'second' }], planned: 2 })],
  });
  await page.addInitScript(() => {
    const seen = window as unknown as { plays: number };
    seen.plays = 0;
    document.addEventListener('animationstart', (event) => {
      if (event.animationName === 'retry-appear') seen.plays++;
    });
  });
  const plays = () => page.evaluate(() => (window as unknown as { plays: number }).plays);
  await page.goto('/practice?session=saved');
  const status = page.locator('.retry-status');
  await expect.poll(plays).toBe(1);
  await page.locator('[data-practice-answer]').pressSequentially('brid');
  await page.locator('[data-practice-answer]').fill('bridge');
  await page.getByRole('button', { name: /^Check answer/ }).click();
  await expect(page.locator('.feedback')).toBeVisible();
  await expect(status).toBeVisible();
  expect(await plays()).toBe(1);
  // The next retry is another question.
  await page.getByRole('button', { name: /^Continue/ }).click();
  await expect.poll(plays).toBe(2);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload();
  await expect(status).toBeVisible();
  expect(await status.evaluate((node) => getComputedStyle(node).animationName)).toBe('none');
});

const results = (attempts: Attempt[], overrides: Partial<Session> = {}) => {
  const id = 'isolated-results';
  return saved({
    id,
    status: 'completed',
    endedAt: attempts.at(-1)!.timestamp,
    recovery: 'targeted',
    questions: attempts.map((a) => ({
      ...registry['ja-en-type'].generate(
        words.find((word) => word.id === a.vocabularyId)!,
        words,
        seeded(1),
        defaultConfig,
        1,
      ),
      id: a.questionId,
    })),
    planned: attempts.length,
    ...overrides,
  });
};
const card = (page: Page, title: string) =>
  page.locator('.results-metrics > div').filter({ has: page.getByText(title, { exact: true }) });
/** Titles are 16 px, 15 px on phones, semibold, and smaller than the value below them. */
async function titles(page: Page, width: number) {
  const cards = await page.locator('.results-metrics > div').evaluateAll((nodes) =>
    nodes.map((node) => {
      const [title, value] = [node.querySelector(':scope > span')!, node.querySelector('strong')!];
      const style = getComputedStyle(title);
      return {
        size: parseFloat(style.fontSize),
        weight: style.fontWeight,
        color: style.color === getComputedStyle(document.body).color,
        dominant: parseFloat(getComputedStyle(value).fontSize) / parseFloat(style.fontSize) >= 1.3,
        fits: title.scrollWidth <= node.clientWidth && value.scrollWidth <= node.clientWidth,
        top: Math.round(node.getBoundingClientRect().top),
        value: Math.round(value.getBoundingClientRect().top),
      };
    }),
  );
  for (const { size, weight, color, dominant, fits } of cards)
    expect([size, weight, color, dominant, fits]).toEqual([
      width > 600 ? 16 : 15,
      '600',
      true,
      true,
      true,
    ]);
  // Values of one row stand on one line.
  for (const a of cards) for (const b of cards) if (a.top === b.top) expect(a.value).toBe(b.value);
}

test('three recovered skills clear one word; a cleared mark is named apart', async ({ page }) => {
  const id = 'isolated-results';
  const before = [
    ...history('shake', 'meaning', 'xxoo'),
    ...history('shake', 'reading', 'xxoo'),
    ...history('sort', 'meaning', 'xxoo'),
    ...history('sort', 'reading', 'xx'),
    ...history('sort', 'construction', 'xxo'),
  ];
  const own = [
    ...history('shake', 'meaning', 'o', id),
    ...history('shake', 'reading', 'o', id),
    ...history('sort', 'meaning', 'o', id),
    ...history('sort', 'construction', 'x', id),
    ...history('dog', 'meaning', 'ooo', id),
  ];
  const marked = {
    manuallyDifficult: true,
    difficultyRecovery: { enabled: true, markedAt: before.at(-1)!.timestamp },
  };
  await library(page, {
    words: words.map((w) => (w.id === 'dog' ? { ...w, ...marked } : w)),
    attempts: [...before, ...own],
    sessions: [results(own, { id, difficultAtStart: 3 })],
  });
  const region = page.getByRole('region', { name: 'Difficulty changes' });
  for (const width of [1440, 1100, 1000, 860, 700, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/practice?session=${id}`);
    await expect(region.locator('.recovery-summary')).toHaveText(
      '3 skills recovered · 1 difficult mark cleared · 2 words no longer difficult',
    );
    await expect(card(page, 'Difficult words').locator('strong')).toHaveText('1');
    await expect(card(page, 'Difficult words').locator('small')).toHaveText(
      'Down 2 since the start',
    );
    await titles(page, width);
    await fits(page);
    await both(page, `results-${width}`);
  }
  await expect(region.getByText('Skill recovered')).toHaveCount(3);
  await expect(region.getByText('Mark cleared', { exact: true })).toHaveCount(1);
  await expect(region).not.toContainText(/\d\/\d|→|Unchanged/i);
  const sort = region.locator('.difficult-list > li').filter({ hasText: '並び替え' });
  await expect(sort).toContainText('Still difficult:');
  await expect(sort.locator('[data-tone="reset"] [data-filled]')).toHaveCount(0);
  await region.scrollIntoViewIfNeeded();
  await both(page, 'changes-320');
});

test('a pack’s four cards keep readable, aligned titles at every width', async ({ page }) => {
  const id = 'pack-results';
  const own = history('shake', 'meaning', 'xxoo', id);
  const config = { ...defaultConfig, packIds: ['pack'], packActivity: 'practice' as const };
  await library(page, {
    packs: [{ id: 'pack', name: 'Pack', description: '', starter: false }],
    words: words.map((w) => ({ ...w, packIds: ['pack'] })),
    attempts: own,
    sessions: [results(own, { id, config, recovery: undefined, difficultAtStart: 1 })],
  });
  for (const width of [1440, 1200, 1000, 860, 820, 700, 601, 600, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/practice?session=${id}`);
    await expect(page.locator('.results-metrics > div')).toHaveCount(4);
    await titles(page, width);
    await fits(page);
    await both(page, `pack-results-${width}`);
  }
});

test('no net change and an unknown start leave only the title and the count', async ({ page }) => {
  const id = 'isolated-results';
  const before = [...history('shake', 'meaning', 'xxoo'), ...history('shake', 'reading', 'xx')];
  const own = history('shake', 'meaning', 'o', id);
  await library(page, {
    attempts: [...before, ...own],
    sessions: [results(own, { id, difficultAtStart: 1 })],
  });
  await page.goto(`/practice?session=${id}`);
  const difficult = card(page, 'Difficult words');
  await expect(difficult).toHaveText('Difficult words1');
  await expect(difficult.locator('*')).toHaveCount(2);
  await expect(page.locator('.recovery-summary')).toHaveText(
    '1 skill recovered · 0 words no longer difficult',
  );
  await both(page, 'results-unchanged');
  // An earlier session did not record its starting count; an increase stays amber.
  await put(page, { sessions: [results(own, { id })] });
  await page.reload();
  await expect(difficult.locator('*')).toHaveCount(2);
  await put(page, { sessions: [results(own, { id, difficultAtStart: 0 })] });
  await page.reload();
  await expect(difficult.locator('small.result-increase')).toHaveText('Up 1 since the start');
  // Zero words are still counted; without a recovery change its section is absent.
  await put(page, {
    sessions: [results(own, { id, difficultAtStart: 0 })],
    attempts: [...before, ...own].map((a) => ({ ...a, result: 'correct' })),
  });
  await page.reload();
  await expect(difficult).toHaveText('Difficult words0');
  await expect(page.getByRole('region', { name: 'Difficulty changes' })).toHaveCount(0);
});

for (const [name, viewport] of [
  ['desktop', { width: 1440, height: 900 }],
  ['phone', { width: 320, height: 640 }],
] as const)
  test(`retired skills recover in their own exercises on ${name}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await library(page, {
      attempts: [
        ...history('bridge', 'understanding', 'xx'),
        ...history('shake', 'production', 'xx'),
      ],
    });
    await page.goto('/practice');
    await page.getByRole('button', { name: 'Difficult words (2)' }).click();
    for (let i = 0; i < 6; i++) {
      await expect(page.locator('.exercise-count')).toHaveText(new RegExp(`^${i + 1} / `));
      const s = (await readTable<Session>(page, 'sessions')).find((x) => x.status === 'active')!;
      const q = s.questions[s.index];
      if (q.targets[0].id === 'bridge') {
        await expect(page.locator('.exercise-progress-label h2')).toHaveText('Meaning in context');
        await expect(page.locator('.question-prompt mark')).toHaveText('橋');
        await expect(page.locator('.question-prompt')).toContainText('渡');
        await expect(page.locator('body')).not.toContainText('SECRET TRANSLATION');
        await both(page, `sentence-${name}`);
        await page.locator('[data-practice-answer]').fill('bridge');
      } else {
        expect([q.exercise, q.prompt]).toEqual(['word-building', 'vibration']);
        await both(page, `building-${name}`);
        for (const tile of '振動')
          await page.locator('.word-building-tiles button').nth(q.tiles!.indexOf(tile)).click();
      }
      await page.getByRole('button', { name: /^Check answer/ }).click();
      await expect(page.locator('.feedback')).toBeVisible();
      await fits(page);
      if (i === 2) {
        await page.reload();
        await expect(page.locator('.feedback')).toBeVisible();
      }
      await page.getByRole('button', { name: /^Continue/ }).click();
    }
    await expect(page.locator('.recovery-summary')).toHaveText(
      '2 skills recovered · 2 words no longer difficult',
    );
    await expect(card(page, 'Difficult words').locator('strong')).toHaveText('0');
    await both(page, `recovered-${name}`);
  });

for (const [name, viewport] of [
  ['desktop', { width: 1440, height: 900 }],
  ['phone', { width: 320, height: 640 }],
] as const)
  test(`an obsolete reason is explained and dismissed alone on ${name}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const attempts = [
      // 水 has no sentence, 振動 was missed for a meaning it no longer has.
      ...history('water', 'understanding', 'xx'),
      ...history('water', 'meaning', 'xx'),
      ...history('shake', 'production', 'xx').map((a) => ({ ...a, prompt: 'tremor' })),
    ];
    await library(page, { attempts });
    await page.goto('/statistics');
    await page.getByRole('button', { name: /^View list/ }).click();
    const row = (text: string) => page.locator('.difficult-list > li').filter({ hasText: text });
    await expect(row('水')).toContainText('No sentence shows the meaning you missed');
    await expect(row('振動')).toContainText('The meaning you missed is no longer on this word');
    await expect(row('水').getByRole('button', { name: /^Dismiss / })).toHaveCount(1);
    await fits(page);
    await both(page, `obstacle-${name}`);
    const dismiss = page.getByRole('button', { name: 'Dismiss Understanding sentences for 水' });
    const dialog = page.getByRole('dialog', { name: /^Dismiss “Understanding sentences”/ });
    await dismiss.click();
    await both(page, `dismiss-${name}`);
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dismiss).toBeVisible();
    await dismiss.click();
    await dialog.getByRole('button', { name: 'Dismiss', exact: true }).click();
    await expect(dismiss).toHaveCount(0);
    await expect(row('水')).toContainText('Recalling the meaning');
    await page.getByRole('button', { name: 'Dismiss Recalling the Japanese for 振動' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Dismiss', exact: true }).click();
    await expect(row('振動')).toHaveCount(0);
    // No answer or session was made up, and the choice survives a reload.
    expect(await readTable<Attempt>(page, 'attempts')).toHaveLength(attempts.length);
    expect(await readTable<Session>(page, 'sessions')).toHaveLength(0);
    await page.goto('/practice');
    await expect(page.getByRole('button', { name: 'Difficult words (1)' })).toBeVisible();
  });
