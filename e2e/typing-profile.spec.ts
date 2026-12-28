import { test, expect, type Page } from './fixtures';
import { seedLargeCollection } from './largeFixture';
import { defaultConfig, type Session, type Word } from '../src/domain/models';
import { registry, seeded } from '../src/practice/exercises';
const t = '2026-01-01T00:00:00.000Z';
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

test('throttled keyboard profile', async ({ page }) => {
  test.setTimeout(180000);
  await seedLargeCollection(page);
  const cdp = await page.context().newCDPSession(page);
  for (const exercise of ['ja-en-type', 'reading', 'sentence-completion', 'editor'] as const) {
    if (exercise !== 'editor') {
      const q = registry[exercise].generate(words[0], words, seeded(2), defaultConfig, 3, [
        sentence,
      ]);
      await put(page, { words, sessions: [saved({ questions: [q] })] });
      await page.goto('/practice?session=saved');
    } else {
      await page.goto('/vocabulary');
      await page.getByLabel('Search vocabulary', { exact: true }).fill('検証語4999');
      await page.getByRole('button', { name: 'Edit 検証語4999', exact: true }).click();
    }
    const field = page
      .locator(exercise === 'editor' ? 'input[data-edit="japanese"]' : '[data-practice-answer]')
      .first();
    await field.focus();
    await page.waitForTimeout(500);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await field.evaluate((el) => {
      const durations: number[] = [];
      const frames: number[] = [];
      Object.assign(window, { durations, frames });
      el.addEventListener(
        'keydown',
        () => {
          const start = performance.now();
          setTimeout(() => durations.push(performance.now() - start), 0);
          requestAnimationFrame(() => frames.push(performance.now() - start));
        },
        true,
      );
    });
    await page.keyboard.type('hashiwowataru'.repeat(3), { delay: 40 });
    await page.waitForTimeout(350);
    console.log(
      exercise,
      await page.evaluate(() =>
        ['durations', 'frames'].map((k) => {
          const values = (window as unknown as Record<string, number[]>)[k].sort(
            (a: number, b: number) => a - b,
          );
          return [
            values.length,
            values[Math.floor(values.length * 0.5)],
            values[Math.floor(values.length * 0.95)],
          ];
        }),
      ),
      await field.inputValue(),
    );
    await expect(field).toHaveValue(
      exercise === 'reading' || exercise === 'sentence-completion'
        ? 'はしをわたる'.repeat(3)
        : (exercise === 'editor' ? '検証語4999' : '') + 'hashiwowataru'.repeat(3),
    );
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  }
});
