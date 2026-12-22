import { test, confirmDialog, customPractice, expect, readTable, type Page } from './fixtures';
import { seedPack } from './exam-fixture';
import { furiganaFixture, longSentence, ruby, settled, smallestReading } from './furigana-fixture';
import { registry, seeded } from '../src/practice/exercises';
import { packContents } from '../src/progression/policy';
import { defaultConfig, type Attempt, type Example, type Session } from '../src/domain/models';

// v0.14.9 (D22): sentences show contextual furigana from the bundled analyzer, with the
// sentence's own vocabulary read as authored; the library's readings show while it loads.
// These cases use the Unlearned words setting (the v0.14.11 behavior); On demand, the default
// since v0.14.12, and Always visible have their own cases at the end.
const setMode = (page: Page, mode: string) =>
  page.addInitScript((mode) => localStorage.setItem('kotoba.sentenceFurigana', mode), mode);
test.beforeEach(async ({ page }, info) => {
  if (!info.title.includes('(v0.14.12)')) await setMode(page, 'unlearned');
});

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
  // Feedback shows the whole sentence with every authored reading; the tested word's reading is
  // shown beside it, so the sentence leaves it plain until the learner taps it (v0.14.11).
  expect(await ruby(page, '.feedback .learning-sentence')).toEqual([
    '今日[きょう]',
    '友達[ともだち]',
    '日本[にほん]',
    '料理[りょうり]',
    '食(た)',
  ]);
  await page.locator('.feedback .learning-sentence ruby[data-known]').click();
  // A mouse reveal renders just after the click returns (A82): wait for it rather than read once.
  await expect.poll(() => ruby(page, '.feedback .learning-sentence')).toContain('食[た]');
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
  // Every kanji is read in context, including words the library does not hold.
  expect(await ruby(page, '.question-prompt')).toEqual([
    '昨日[きのう]',
    '朝[あさ]',
    '雨[あめ]',
    '降[ふ]',
    '友達[ともだち]',
    '駅[えき]',
    '近[ちか]',
    '店[みせ]',
    '日本[にほん]',
    '料理[りょうり]',
    // 食べてから is context here (the tested word is 話す).
    '食[た]',
    '大人[おとな]',
    '子供[こども]',
    '一緒[いっしょ]',
    '今日[きょう]',
    '予定[よてい]',
    '長[なが]',
    '間[あいだ]',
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
        // A reading wider than its kanji may overhang neighbouring kana on one side by up to
        // half the extra width (native ruby); otherwise it is centered.
        centered:
          Math.abs(rt.left + rt.width / 2 - (base[0].left + base[0].width / 2)) <
          Math.max(2, (rt.width - base[0].width) / 2 + 1),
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
  expect(await smallestReading(page, '.question-prompt')).toBeGreaterThanOrEqual(12);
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
  // A reopened exam stays covered until Resume (v0.17.0, 24A).
  await expect(prompt).toBeHidden();
  await page.getByRole('button', { name: 'Resume exam', exact: true }).click();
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
  // The review's smaller sentence text still gets readable readings.
  expect(await smallestReading(page, '.exam-answer-context')).toBeGreaterThanOrEqual(12);
  // The heading shows the word's reading, so the review's sentence leaves it plain (v0.14.11).
  expect(await ruby(page, '.exam-answer-context .inline')).toEqual([
    '今日[きょう]',
    '友達[ともだち]',
    '日本[にほん]',
    '料理[りょうり]',
    '食(た)',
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
  // The word's reading is shown above the sentence, so the sentence does not repeat it.
  expect(await ruby(page, '.discovery-question .learning-sentence')).toEqual([
    '今日[きょう]',
    '友達[ともだち]',
    '日本[にほん]',
    '料理[りょうり]',
    '食(た)',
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

/** Requests for the analyzer's dictionary and WebAssembly, from pages and workers. */
function analyzerRequests(page: Page) {
  const urls: string[] = [];
  page.context().on('request', (request) => {
    if (/\/furigana\/|lindera.*\.wasm/.test(request.url())) urls.push(request.url());
  });
  return urls;
}

test('the analyzer downloads once, then reads sentences offline from the device copy', async ({
  page,
}) => {
  const requests = analyzerRequests(page);
  await startCompletion(page, 'speak');
  expect(await ruby(page, '.question-prompt')).toContain('予定[よてい]');
  // The WebAssembly analyzer and the nine dictionary files, each fetched once.
  expect(requests.length).toBe(10);
  expect(new Set(requests).size).toBe(10);
  // A new page reads from the device copy without downloading again, also offline.
  requests.length = 0;
  await page.context().setOffline(true);
  await page.reload();
  await expect(page.locator('.question-prompt.contextual-prompt')).toBeVisible();
  expect(await ruby(page, '.question-prompt')).toContain('予定[よてい]');
  await page.context().setOffline(false);
  const second = await page.context().newPage();
  await second.goto(page.url());
  await expect(second.locator('.question-prompt.contextual-prompt')).toBeVisible();
  expect(await ruby(second, '.question-prompt')).toContain('予定[よてい]');
  expect(requests.filter((url) => !url.startsWith('blob:'))).toEqual([]);
  // The device copy is the current dictionary only.
  const cached = await page.evaluate(async () =>
    (await (await caches.open('kotoba-furigana')).keys()).map((r) => new URL(r.url).pathname),
  );
  expect(cached.filter((p) => p.includes('/furigana/'))).toHaveLength(9);
  expect(cached.every((p) => p.includes('/furigana/ipadic-7.1.0/') || p.endsWith('.wasm'))).toBe(
    true,
  );
});

test('without the analyzer, sentences keep the library readings and their exact text', async ({
  page,
}) => {
  await page.context().route(/\/furigana\//, (route) => route.abort());
  await startCompletion(page, 'speak');
  const prompt = page.locator('.question-prompt');
  await expect(prompt.locator('.sentence-text')).toHaveAttribute('data-furigana', 'library');
  expect(await ruby(page, '.question-prompt')).toEqual([
    '雨[あめ]',
    '友達[ともだち]',
    '駅[えき]',
    '日本[にほん]',
    '料理[りょうり]',
    '食[た]',
    '大人[おとな]',
    '今日[きょう]',
  ]);
  expect(
    await prompt.evaluate((node) => {
      const copy = node.cloneNode(true) as HTMLElement;
      copy.querySelectorAll('rt, button').forEach((rt) => rt.remove());
      return copy.textContent;
    }),
  ).toBe(longSentence.replace('話し', '＿＿＿'));
  await expect(page.locator('main')).not.toContainText('はなし');
});

test('readings arriving later never move the sentence vertically', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  // Hold the dictionary so the loading state can be measured.
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.context().route(/\/furigana\//, async (route) => {
    await held;
    await route.continue();
  });
  await startCompletion(page, 'speak');
  const prompt = page.locator('.question-prompt');
  await expect(prompt.locator('.sentence-text')).toHaveAttribute('data-furigana', 'pending');
  const measure = () =>
    prompt.evaluate((node) => {
      const range = document.createRange();
      range.selectNodeContents(node.querySelector('.sentence-text')!);
      const first = [...range.getClientRects()].filter((r) => r.height > 20)[0];
      return { top: Math.round(node.getBoundingClientRect().top), line: Math.round(first.top) };
    });
  const before = await measure();
  release();
  await settled(page, '.question-prompt');
  await expect(prompt.locator('.sentence-text')).toHaveAttribute('data-furigana', 'context');
  expect(await measure()).toEqual(before);
  // Waiting kanji hold an empty reading row; no placeholder text remains afterwards.
  await expect(prompt.locator('rt[aria-hidden]')).toHaveCount(0);
});

test('the analyzer is released after a quiet minute; prepared readings need no restart', async ({
  page,
}) => {
  await page.clock.install();
  await startCompletion(page, 'eat');
  await settled(page, '.question-prompt');
  expect(page.workers().length).toBe(1);
  await page.clock.runFor(61_000);
  await expect.poll(() => page.workers().length).toBe(0);
  // The feedback sentence was prepared with the question (v0.14.11): its readings show at once,
  // without starting the analyzer again.
  await page.getByLabel('Your answer').fill('たべ');
  await page.getByRole('button', { name: 'Check answer', exact: true }).click();
  await expect(page.locator('.feedback .sentence-text')).toHaveAttribute(
    'data-furigana',
    'context',
  );
  expect(await ruby(page, '.feedback .learning-sentence')).toContain('今日[きょう]');
  expect(page.workers().length).toBe(0);
});

test('fully learned words are plain in every pack; others keep their readings (v0.14.11)', async ({
  page,
}) => {
  const fixture = furiganaFixture();
  fixture.examples = fixture.examples.filter((e) => e.targetVocabularyId === 'synthetic-eat');
  // 友達 was learned in another pack (100% individual progression there); 日本 only partly.
  const friend = fixture.words.find((w) => w.id === 'synthetic-friend')!;
  friend.packIds = ['pack-01'];
  const learned = (vocabularyId: string, exercises: Attempt['exercise'][]) =>
    exercises.map((exercise, i): Attempt => ({
      id: `${vocabularyId}-${exercise}`,
      sessionId: 'earlier',
      vocabularyId,
      questionId: `q-${vocabularyId}-${i}`,
      exercise,
      variant: '',
      skill: registry[exercise].skill,
      prompt: '',
      expected: ['answer'],
      answer: 'answer',
      result: exercise === 'mental' ? 'self-assessed' : 'correct',
      ...(exercise === 'mental' ? { assessment: 'knew' as const, readingAssisted: false } : {}),
      hint: false,
      reveal: exercise === 'mental',
      durationMs: 1,
      timestamp: `2026-01-01T10:00:${String(i).padStart(2, '0')}.000Z`,
    }));
  const all = Object.keys(registry).filter(
    (id) => !['introduction', 'en-ja-type', 'context-meaning'].includes(id),
  ) as Attempt['exercise'][];
  fixture.attempts = [
    ...learned('synthetic-friend', all),
    ...learned('synthetic-japan', ['mental']),
  ];
  await seedPack(page, fixture);
  const setup = await customPractice(page, ['Sentence completion']);
  await setup.getByRole('button', { name: 'Start practice', exact: true }).click();
  expect(await ruby(page, '.question-prompt')).toEqual([
    '今日[きょう]',
    '友達(ともだち)',
    '日本[にほん]',
    '料理[りょうり]',
  ]);
  // The learned reading stays revealable: a tap shows it without moving the sentence.
  const prompt = page.locator('.question-prompt');
  const before = await prompt.boundingBox();
  await prompt.locator('ruby[data-known]').click();
  // The mouse hover reveal renders just after the click returns: a one-shot read raced it (A82).
  await expect.poll(() => ruby(page, '.question-prompt')).toContain('友達[ともだち]');
  expect(await prompt.boundingBox()).toEqual(before);
  // The mouse leaving hides it again; keyboard focus shows it (A82 checks every input path; touch
  // shares the tap handler covered by the On demand case).
  await page.mouse.move(2, 2);
  await expect.poll(() => ruby(page, '.question-prompt')).toContain('友達(ともだち)');
  await page.getByLabel('Your answer').focus();
  await page.keyboard.press('Shift+Tab');
  await expect.poll(() => ruby(page, '.question-prompt')).toContain('友達[ともだち]');
  await page.getByLabel('Your answer').focus();
  await expect.poll(() => ruby(page, '.question-prompt')).toContain('友達(ともだち)');
  // Answering is unchanged.
  await page.getByLabel('Your answer').fill('たべ');
  await page.getByRole('button', { name: 'Check answer', exact: true }).click();
  await expect(page.locator('.feedback')).toHaveClass(/feedback-correct/);
  expect(await ruby(page, '.feedback .learning-sentence')).toEqual([
    '今日[きょう]',
    '友達(ともだち)',
    '日本[にほん]',
    '料理[りょうり]',
    '食(た)',
  ]);
});

test('feedback readings are prepared with the question and kept on the device (v0.14.11)', async ({
  page,
}) => {
  await startCompletion(page, 'eat');
  await settled(page, '.question-prompt');
  // The feedback sentence was analyzed while the question was shown: no waiting state.
  await page.getByLabel('Your answer').fill('たべ');
  await page.getByRole('button', { name: 'Check answer', exact: true }).click();
  await expect(page.locator('.feedback .sentence-text')).toHaveAttribute(
    'data-furigana',
    'context',
  );
  // A new page offline, without the analyzer's files, reads both sentences from the stored results.
  await page.evaluate(() => caches.delete('kotoba-furigana'));
  await page.context().route(/\/furigana\//, (route) => route.abort());
  await page.context().setOffline(true);
  await page.reload();
  await expect(page.locator('.feedback .sentence-text')).toHaveAttribute(
    'data-furigana',
    'context',
  );
  expect(await ruby(page, '.feedback .learning-sentence')).toContain('今日[きょう]');
  expect(page.workers().length).toBe(0);
  const stored = await page.evaluate(async () =>
    (await (await caches.open('kotoba-furigana-results')).keys()).map((r) => r.url),
  );
  expect(stored.length).toBeGreaterThanOrEqual(2);
  expect(stored.every((url) => url.includes('/furigana/ipadic-7.1.0/'))).toBe(true);
});

// v0.14.12: On demand (default) hides every reading and shows one word at a time.
const shownReadings = (page: Page, scope: string) =>
  ruby(page, scope).then((parts) => parts.filter((p) => p.includes('[')));

test('on demand hides every reading; hover shows one word until the pointer leaves (v0.14.12)', async ({
  page,
}) => {
  await startCompletion(page, 'eat');
  const prompt = page.locator('.question-prompt');
  expect(await ruby(page, '.question-prompt')).toEqual([
    '今日(きょう)',
    '友達(ともだち)',
    '日本(にほん)',
    '料理(りょうり)',
  ]);
  const before = await prompt.boundingBox();
  const lines = await prompt.evaluate((node) => node.getClientRects().length);
  await prompt.locator('ruby', { hasText: '友達' }).hover();
  // Hover renders just after the pointer event (A82): wait for it rather than read once.
  await expect.poll(() => shownReadings(page, '.question-prompt')).toEqual(['友達[ともだち]']);
  // Nothing moves or rewraps.
  expect(await prompt.boundingBox()).toEqual(before);
  expect(await prompt.evaluate((node) => node.getClientRects().length)).toBe(lines);
  await prompt.locator('ruby', { hasText: '料理' }).hover();
  await expect.poll(() => shownReadings(page, '.question-prompt')).toEqual(['料理[りょうり]']);
  await page.mouse.move(2, 2);
  await expect.poll(() => shownReadings(page, '.question-prompt')).toEqual([]);
  // A mouse click never pins a reading.
  await prompt.locator('ruby', { hasText: '今日' }).click();
  await expect.poll(() => shownReadings(page, '.question-prompt')).toEqual(['今日[きょう]']);
  await page.mouse.move(2, 2);
  await expect.poll(() => shownReadings(page, '.question-prompt')).toEqual([]);
  await page.waitForTimeout(200);
  expect(await shownReadings(page, '.question-prompt')).toEqual([]);
  // Answering is unchanged, and feedback follows the same setting.
  await page.getByLabel('Your answer').fill('たべ');
  await page.getByRole('button', { name: 'Check answer', exact: true }).click();
  await expect(page.locator('.feedback')).toHaveClass(/feedback-correct/);
  expect(await shownReadings(page, '.feedback .learning-sentence')).toEqual([]);
  const attempts = await readTable<Attempt>(page, 'attempts');
  expect(attempts.map((a) => [a.answer, a.result])).toEqual([['たべ', 'correct']]);
});

test.describe('on demand on a touch phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test('a tap toggles one word, another tap switches, an outside tap dismisses (v0.14.12)', async ({
    page,
  }) => {
    await startCompletion(page, 'eat');
    const prompt = page.locator('.question-prompt');
    expect(await shownReadings(page, '.question-prompt')).toEqual([]);
    const before = await prompt.boundingBox();
    await prompt.locator('ruby', { hasText: '友達' }).tap();
    expect(await shownReadings(page, '.question-prompt')).toEqual(['友達[ともだち]']);
    expect(await prompt.boundingBox()).toEqual(before);
    await prompt.locator('ruby', { hasText: '日本' }).tap();
    expect(await shownReadings(page, '.question-prompt')).toEqual(['日本[にほん]']);
    await prompt.locator('ruby', { hasText: '日本' }).tap();
    expect(await shownReadings(page, '.question-prompt')).toEqual([]);
    await prompt.locator('ruby', { hasText: '今日' }).tap();
    expect(await shownReadings(page, '.question-prompt')).toEqual(['今日[きょう]']);
    // Outside any word: the instruction below the sentence.
    await page.locator('.question-area > p.muted').first().tap();
    expect(await shownReadings(page, '.question-prompt')).toEqual([]);
    expect(await prompt.boundingBox()).toEqual(before);
  });
});

test('keyboard focus shows one reading; the answer and shortcuts are unaffected (v0.14.12)', async ({
  page,
}) => {
  await startCompletion(page, 'eat');
  const answer = page.getByLabel('Your answer');
  await answer.focus();
  // The sentence's words come before the answer in the tab order.
  await page.keyboard.press('Shift+Tab');
  const focused = await page.evaluate(() => document.activeElement?.textContent ?? '');
  expect(focused).toMatch(/^料理/);
  expect(await shownReadings(page, '.question-prompt')).toEqual(['料理[りょうり]']);
  await page.keyboard.press('Shift+Tab');
  expect(await shownReadings(page, '.question-prompt')).toEqual(['日本[にほん]']);
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(answer).toBeFocused();
  expect(await shownReadings(page, '.question-prompt')).toEqual([]);
  await answer.fill('たべ');
  await page.keyboard.press('Enter');
  await expect(page.locator('.feedback')).toHaveClass(/feedback-correct/);
});

test('the setting persists on the device; Always visible shows every reading (v0.14.12)', async ({
  page,
}) => {
  await startCompletion(page, 'eat');
  await page.getByRole('button', { name: 'Finish session', exact: true }).click();
  await confirmDialog(page);
  await page.goto('/settings?section=learning');
  const select = page.getByLabel('Sentence readings (furigana) · this device');
  await expect(select).toHaveValue('on-demand');
  await select.selectOption('always');
  await page.reload();
  await expect(page.getByLabel('Sentence readings (furigana) · this device')).toHaveValue('always');
  expect(await page.evaluate(() => localStorage.getItem('kotoba.sentenceFurigana'))).toBe('always');
  // Nothing about the preference reaches settings, backups or sync.
  const settings = await readTable<Record<string, unknown>>(page, 'settings');
  expect(JSON.stringify(settings)).not.toContain('always');
  const setup = await customPractice(page, ['Sentence completion']);
  await setup.getByRole('button', { name: 'Start practice', exact: true }).click();
  expect(await ruby(page, '.question-prompt')).toEqual([
    '今日[きょう]',
    '友達[ともだち]',
    '日本[にほん]',
    '料理[りょうり]',
  ]);
  await expect(page.locator('.question-prompt ruby[data-known]')).toHaveCount(0);
  await page.getByLabel('Your answer').fill('たべ');
  await page.getByRole('button', { name: 'Check answer', exact: true }).click();
  // Always visible also reads the target beside which its reading is shown.
  expect(await ruby(page, '.feedback .learning-sentence')).toContain('食[た]');
});
