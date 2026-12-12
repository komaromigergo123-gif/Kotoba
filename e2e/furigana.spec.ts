import { test, confirmDialog, customPractice, expect, readTable, type Page } from './fixtures';
import { refinementFixture } from './refinement-fixture';
import { seedPack } from './exam-fixture';
import { registry, seeded } from '../src/practice/exercises';
import { packContents } from '../src/progression/policy';
import {
  defaultConfig,
  wordSchema,
  type Attempt,
  type Example,
  type Session,
} from '../src/domain/models';

// v0.14.9 (D22): sentences show furigana from the library's authored readings.
const timestamp = '2026-01-01T12:00:00.000Z';
const entries = [
  ['friend', '友達', 'ともだち', 'friend'],
  ['japan', '日本', 'にほん', 'Japan'],
  ['cooking', '料理', 'りょうり', 'cooking'],
  ['today', '今日', 'きょう', 'today'],
  ['rain', '雨', 'あめ', 'rain'],
  ['station', '駅', 'えき', 'station'],
  ['adult', '大人', 'おとな', 'adult'],
  ['speak', '話す', 'はなす', 'speak'],
] as const;
export const longSentence =
  '昨日は朝から雨が降っていたので、友達と駅の近くの店で日本料理を食べてから、大人も子供も一緒に今日の予定について長い間話しました。';

export function furiganaFixture() {
  const fixture = refinementFixture();
  fixture.words.push(
    ...entries.map(([id, japanese, reading, meaning]) =>
      wordSchema.parse({
        id: `synthetic-${id}`,
        japanese,
        reading,
        meanings: [meaning],
        partOfSpeech: id === 'speak' ? 'verb' : 'noun',
        tags: ['synthetic'],
        packIds: ['synthetic-pack'],
        createdAt: timestamp,
        updatedAt: timestamp,
        familiarity: 'familiar',
      }),
    ),
  );
  const ids = (...names: string[]) => names.map((name) => `synthetic-${name}`);
  const eat: Example = {
    id: 'synthetic-eat-example',
    japanese: '今日は友達と日本料理を食べました。',
    translation: 'Today I ate Japanese food with a friend.',
    vocabularyIds: ids('eat', 'today', 'friend', 'japan', 'cooking'),
    targetVocabularyId: 'synthetic-eat',
    targetSurface: '食べ',
    contextMeanings: ['eat'],
    segments: [
      { text: '今日は友達と日本料理を', blank: false, acceptedAnswers: [] },
      { text: '食べ', blank: true, acceptedAnswers: ['食べ', 'たべ'] },
      { text: 'ました。', blank: false, acceptedAnswers: [] },
    ],
    distractors: ['飲み'],
  };
  const [before, after] = longSentence.split('話し');
  const speak: Example = {
    id: 'synthetic-speak-example',
    japanese: longSentence,
    translation:
      'It had been raining since the morning, so after eating Japanese food with a friend at a shop near the station, adults and children talked together for a long time about today’s plans.',
    vocabularyIds: ids('speak', 'rain', 'friend', 'station', 'japan', 'cooking', 'adult', 'today'),
    targetVocabularyId: 'synthetic-speak',
    targetSurface: '話し',
    segments: [
      { text: before, blank: false, acceptedAnswers: [] },
      { text: '話し', blank: true, acceptedAnswers: ['話し', 'はなし'] },
      { text: after, blank: false, acceptedAnswers: [] },
    ],
  };
  fixture.examples = [eat, speak];
  fixture.attempts = [];
  fixture.sessions = [];
  return fixture;
}

/** Ruby pairs in reading order, as base[reading]. */
export async function ruby(page: Page, scope: string) {
  return page
    .locator(`${scope} ruby.sentence-ruby`)
    .evaluateAll((nodes) =>
      nodes.map(
        (node) => `${node.firstChild?.textContent}[${node.querySelector('rt')?.textContent}]`,
      ),
    );
}

async function startCompletion(page: Page, word: 'eat' | 'speak') {
  const fixture = furiganaFixture();
  // Only the chosen word has a sentence, so the session asks about it.
  fixture.examples = fixture.examples.filter((e) => e.targetVocabularyId === `synthetic-${word}`);
  await seedPack(page, fixture);
  const setup = await customPractice(page, ['Sentence completion']);
  await setup.getByRole('button', { name: 'Start practice', exact: true }).click();
  await expect(page.locator('.question-prompt.contextual-prompt')).toBeVisible();
}

test('sentence completion reads the context, never the blank or the tested word', async ({
  page,
}) => {
  await startCompletion(page, 'eat');
  const prompt = page.locator('.question-prompt');
  // The sentence itself is unchanged; the readings sit over their kanji.
  await expect(prompt.locator('ruby.sentence-ruby')).toHaveCount(4);
  expect(await ruby(page, '.question-prompt')).toEqual([
    '今日[きょう]',
    '友達[ともだち]',
    '日本[にほん]',
    '料理[りょうり]',
  ]);
  expect(
    await prompt.evaluate((node) => {
      const copy = node.cloneNode(true) as HTMLElement;
      copy.querySelectorAll('rt, button').forEach((rt) => rt.remove());
      return copy.textContent;
    }),
  ).toBe('今日は友達と日本料理を＿＿＿ました。');
  // No reading of the answer anywhere before it is checked.
  await expect(page.locator('main')).not.toContainText('たべ');
  // Readings come from the local library alone: feedback renders them offline.
  await page.context().setOffline(true);
  // Grading is unchanged: the kana answer is still accepted.
  await page.getByLabel('Your answer').fill('たべ');
  await page.getByRole('button', { name: 'Check answer', exact: true }).click();
  await expect(page.locator('.feedback')).toHaveClass(/feedback-correct/);
  // Feedback shows the whole sentence with every authored reading, the tested word included.
  expect(await ruby(page, '.feedback .learning-sentence')).toEqual([
    '今日[きょう]',
    '友達[ともだち]',
    '日本[にほん]',
    '料理[りょうり]',
    '食[た]',
  ]);
  const attempts = await readTable<Attempt>(page, 'attempts');
  expect(attempts.map((a) => [a.answer, a.result])).toEqual([['たべ', 'correct']]);
  // Nothing about readings is stored with the content.
  const examples = await readTable<Example>(page, 'examples');
  expect(examples.find((e) => e.id === 'synthetic-eat-example')).toEqual(
    furiganaFixture().examples[0],
  );
});

test('a long sentence wraps naturally on a phone with its readings attached', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await startCompletion(page, 'speak');
  const prompt = page.locator('.question-prompt');
  expect(await ruby(page, '.question-prompt')).toEqual([
    '雨[あめ]',
    '友達[ともだち]',
    '駅[えき]',
    '日本[にほん]',
    '料理[りょうり]',
    // 食べてから is context here (the tested word is 話す).
    '食[た]',
    '大人[おとな]',
    '今日[きょう]',
  ]);
  const layout = await prompt.evaluate((node) => {
    const box = node.getBoundingClientRect();
    return [...node.querySelectorAll('ruby')].map((r) => {
      const base = r.getClientRects();
      const rt = r.querySelector('rt')!.getBoundingClientRect();
      return {
        lines: base.length,
        inside: rt.left >= box.left - 1 && rt.right <= box.right + 1,
        above: rt.bottom <= base[0].top + base[0].height / 2,
        centered: Math.abs(rt.left + rt.width / 2 - (base[0].left + base[0].width / 2)) < 2,
      };
    });
  });
  // Each reading stays over its kanji, centered, on the same line and within the prompt.
  for (const item of layout)
    expect(item).toEqual({ lines: 1, inside: true, above: true, centered: true });
  // Readings never overlap each other.
  const boxes = await prompt
    .locator('rt')
    .evaluateAll((nodes) => nodes.map((n) => n.getBoundingClientRect().toJSON() as DOMRect));
  for (let i = 1; i < boxes.length; i++)
    if (Math.abs(boxes[i].top - boxes[i - 1].top) < 1)
      expect(boxes[i].left).toBeGreaterThanOrEqual(boxes[i - 1].right - 0.5);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  // Readings never change the line spacing: annotated lines keep the pitch of plain ones, and
  // only the first line's readings take a little room above the sentence.
  const lines = await prompt.evaluate((node) => {
    const tops = () => {
      const range = document.createRange();
      range.selectNodeContents(node);
      const all = [...range.getClientRects()].filter((r) => r.height > 20).map((r) => r.top);
      return [...new Set(all.map(Math.round))].sort((a, b) => a - b);
    };
    const annotated = tops();
    const rts = [...node.querySelectorAll('rt')];
    rts.forEach((rt) => (rt.style.display = 'none'));
    const plain = tops();
    rts.forEach((rt) => (rt.style.display = ''));
    return { annotated, plain, size: parseFloat(getComputedStyle(node).fontSize) };
  });
  expect(lines.annotated.length).toBe(lines.plain.length);
  expect(lines.annotated.length).toBeGreaterThan(2);
  const pitch = (tops: number[]) => tops.slice(1).map((top, i) => top - tops[i]);
  expect(pitch(lines.annotated)).toEqual(pitch(lines.plain));
  expect(lines.annotated[0] - lines.plain[0]).toBeLessThanOrEqual(0.3 * lines.size);
});

test('an official exam sentence completion reads the context only', async ({ page }) => {
  const fixture = furiganaFixture();
  const words = fixture.words.filter((w) => !w.archived);
  const target = words.find((w) => w.id === 'synthetic-eat')!;
  const config = {
    ...defaultConfig,
    adaptive: false,
    exercises: ['sentence-completion' as const],
    count: 1,
    maxRetries: 0,
    mode: 'exam' as const,
    feedbackMode: 'deferred' as const,
  };
  const question = registry['sentence-completion'].generate(
    target,
    words,
    seeded(1),
    config,
    1,
    fixture.examples,
  );
  const session: Session = {
    id: 'official-furigana',
    config,
    seed: 1,
    startedAt: new Date().toISOString(),
    status: 'active',
    index: 0,
    resolved: [],
    hintedQuestionIds: [],
    questions: [question],
    planned: 1,
    officialExam: { packId: 'synthetic-pack', contents: packContents(words, fixture.examples) },
    exam: {
      policy: 'sections-v1',
      sections: [{ exercise: 'sentence-completion', count: 1 }],
      responses: {},
      entered: [0],
    },
  };
  fixture.sessions = [session];
  await seedPack(page, fixture);
  await page.goto('/packs/synthetic-pack/session?session=official-furigana');
  const prompt = page.locator('.question-area[data-deferred] .question-prompt');
  await expect(prompt).toBeVisible();
  expect(await ruby(page, '.question-area[data-deferred] .question-prompt')).toEqual([
    '今日[きょう]',
    '友達[ともだち]',
    '日本[にほん]',
    '料理[りょうり]',
  ]);
  await expect(page.locator('main')).not.toContainText('たべ');
  // Submitted, the answer is scored as before and the results read the sentences.
  await page.getByLabel('Your answer').fill('たべ');
  await page.getByRole('button', { name: 'Submit exam', exact: true }).first().click();
  await confirmDialog(page, 'Submit exam');
  await page.getByRole('button', { name: 'Review all answers' }).click();
  await expect(page.locator('.exam-answer-context')).toBeVisible();
  const attempts = await readTable<Attempt>(page, 'attempts');
  expect(attempts.map((a) => [a.answer, a.result])).toEqual([['たべ', 'correct']]);
  expect(await ruby(page, '.exam-answer-context p')).toEqual([
    '今日[きょう]',
    '友達[ともだち]',
    '日本[にほん]',
    '料理[りょうり]',
  ]);
  expect(await ruby(page, '.exam-answer-context .inline')).toEqual([
    '今日[きょう]',
    '友達[ともだち]',
    '日本[にほん]',
    '料理[りょうり]',
    '食[た]',
  ]);
});

test('a guided introduction example reads the whole sentence once the word is revealed', async ({
  page,
}) => {
  const fixture = furiganaFixture();
  fixture.examples = fixture.examples.slice(0, 1);
  // The pack introduces only 食べる; the other words are known from elsewhere in the library.
  for (const word of fixture.words) {
    word.packIds = word.id === 'synthetic-eat' ? ['synthetic-pack'] : ['synthetic-shared'];
    if (word.id === 'synthetic-eat') word.familiarity = undefined;
  }
  // Seeded without learning state, so the pack starts with its introduction.
  await page.goto('/');
  await page.getByRole('heading', { name: 'Home', exact: true }).waitFor();
  await page.evaluate(
    (f) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('kotoba');
        open.onsuccess = () => {
          const tx = open.result.transaction(
            ['words', 'packs', 'examples', 'settings'],
            'readwrite',
          );
          for (const name of ['words', 'packs', 'examples'] as const)
            for (const row of f[name]) tx.objectStore(name).put(row);
          tx.objectStore('settings').put(f.settings);
          tx.oncomplete = () => {
            open.result.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    fixture,
  );
  await page.goto('/packs/synthetic-pack');
  await page.getByRole('button', { name: 'Start learning' }).first().click();
  const discovery = page.locator('.discovery-question');
  await expect(discovery.locator('.question-prompt')).toContainText('食べる');
  // Before the reveal no sentence (and no reading) is shown.
  await expect(discovery.locator('.learning-sentence')).toHaveCount(0);
  await discovery.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(discovery.locator('.learning-sentence')).toBeVisible();
  expect(await ruby(page, '.discovery-question .learning-sentence')).toEqual([
    '今日[きょう]',
    '友達[ともだち]',
    '日本[にほん]',
    '料理[りょうり]',
    '食[た]',
  ]);
});

test('vocabulary details read the whole example sentence', async ({ page }) => {
  const fixture = furiganaFixture();
  fixture.examples = fixture.examples.slice(0, 1);
  await seedPack(page, fixture);
  await page.goto('/vocabulary');
  await page.locator('.word-link').filter({ hasText: '食べる' }).click();
  await expect(page.locator('.word-examples .learning-sentence')).toBeVisible();
  expect(await ruby(page, '.word-examples')).toEqual([
    '今日[きょう]',
    '友達[ともだち]',
    '日本[にほん]',
    '料理[りょうり]',
    '食[た]',
  ]);
});

test('meaning in context reads the sentence around the highlighted word, not the word', async ({
  page,
}) => {
  const fixture = furiganaFixture();
  fixture.examples = fixture.examples.slice(0, 1);
  const words = fixture.words.filter((w) => !w.archived);
  const config = {
    ...defaultConfig,
    adaptive: false,
    exercises: ['context-meaning' as const],
    count: 1,
    maxRetries: 0,
  };
  const question = registry['context-meaning'].generate(
    words.find((w) => w.id === 'synthetic-eat')!,
    words,
    seeded(1),
    config,
    1,
    fixture.examples,
  );
  fixture.sessions = [
    {
      id: 'context-furigana',
      config,
      seed: 1,
      startedAt: new Date().toISOString(),
      status: 'active',
      index: 0,
      resolved: [],
      hintedQuestionIds: [],
      questions: [question],
      planned: 1,
    },
  ];
  await seedPack(page, fixture);
  await page.goto('/practice?session=context-furigana');
  const prompt = page.locator('.question-prompt.contextual-prompt');
  await expect(prompt.locator('mark')).toHaveText('食べ');
  await expect(prompt.locator('mark ruby')).toHaveCount(0);
  expect(await ruby(page, '.question-prompt')).toEqual([
    '今日[きょう]',
    '友達[ともだち]',
    '日本[にほん]',
    '料理[りょうり]',
  ]);
  // The existing reading control still governs the tested word's reading.
  await expect(page.locator('main')).not.toContainText('たべる');
});
