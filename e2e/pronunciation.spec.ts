import { test, confirmDialog, expect, type Page } from './fixtures';
import { characters } from '../src/domain/characters';
import { refinementFixture } from './refinement-fixture';
import {
  defaultConfig,
  defaultPronunciation,
  type Attempt,
  type ExerciseId,
  type Question,
  type Session,
} from '../src/domain/models';
import { registry, seeded } from '../src/practice/exercises';

async function mockSpeech(page: Page, available = true) {
  await page.addInitScript((available) => {
    const state = {
      spoken: [] as string[],
      volumes: [] as number[],
      cancellations: 0,
      fail: false,
      utterance: null as SpeechSynthesisUtterance | null,
    };
    Object.assign(window, { audioFixture: state });
    const events = new EventTarget();
    class SyntheticUtterance extends EventTarget {
      voice: unknown;
      lang = '';
      rate = 1;
      volume = 1;
      onstart?: (event: Event) => void;
      onend?: (event: Event) => void;
      onerror?: (event: Event) => void;
      constructor(public text: string) {
        super();
      }
      override dispatchEvent(event: Event) {
        if (event.type === 'start') this.onstart?.(event);
        if (event.type === 'end') this.onend?.(event);
        if (event.type === 'error') this.onerror?.(event);
        return super.dispatchEvent(event);
      }
    }
    Object.defineProperty(window, 'SpeechSynthesisUtterance', {
      configurable: true,
      value: SyntheticUtterance,
    });
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: {
        getVoices: () =>
          available
            ? [
                {
                  lang: 'ja-JP',
                  localService: true,
                  voiceURI: 'synthetic-local',
                  name: 'Synthetic local Japanese',
                },
              ]
            : [],
        addEventListener: events.addEventListener.bind(events),
        removeEventListener: events.removeEventListener.bind(events),
        cancel: () => {
          state.cancellations++;
        },
        speak: (utterance: SpeechSynthesisUtterance) => {
          if (state.fail) throw new Error('Synthetic synthesis failure');
          state.spoken.push(utterance.text);
          state.volumes.push(utterance.volume);
          state.utterance = utterance;
          queueMicrotask(() => utterance.dispatchEvent(new Event('start')));
        },
      },
    });
  }, available);
}
async function seed(
  page: Page,
  exercise: ExerciseId,
  change: Partial<Session['config']> = {},
  auto = false,
  form?: { japanese: string; reading: string },
  shortcuts?: Record<string, string[]>,
) {
  const fixture = refinementFixture();
  fixture.sessions = [];
  fixture.attempts = [];
  fixture.settings = {
    ...fixture.settings,
    pronunciation: {
      ...defaultPronunciation,
      provider: 'local',
      autoWord: auto,
      autoSentence: auto,
    },
    ...(shortcuts ? { shortcuts } : {}),
  } as typeof fixture.settings;
  const config = {
    ...defaultConfig,
    adaptive: false,
    maxRetries: 0,
    count: 1,
    exercises: [exercise],
    ...change,
  };
  const target = fixture.words.find((w) => w.id === 'synthetic-eat')!;
  if (form) Object.assign(target, form, { readings: [form.reading] });
  const q = registry[exercise].generate(
    target,
    fixture.words.filter((w) => !w.archived),
    seeded(4),
    config,
    4,
    fixture.examples,
  );
  q.phase = 'initial';
  q.example ??= fixture.examples[0];
  const session: Session = {
    id: 'synthetic-audio',
    config,
    questions: [q],
    index: 0,
    status: 'active',
    resolved: [],
    hintedQuestionIds: [],
    seed: 4,
    planned: q.targets.length,
    startedAt: target.createdAt,
  };
  fixture.sessions = [session];
  await page.goto('/');
  await page.getByRole('heading', { name: 'Home', exact: true }).waitFor();
  await page.evaluate(
    (fixture) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('kotoba');
        open.onsuccess = () => {
          const db = open.result,
            tx = db.transaction(
              ['words', 'packs', 'examples', 'sessions', 'attempts', 'settings'],
              'readwrite',
            );
          for (const table of ['words', 'packs', 'examples', 'sessions', 'attempts'] as const)
            for (const row of fixture[table]) tx.objectStore(table).put(row);
          tx.objectStore('settings').put(fixture.settings);
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    fixture,
  );
  await page.goto(`/practice?session=${session.id}`);
  await page.locator('.question-area').waitFor();
  return session;
}
async function answerWordBuilding(page: Page, question: Question) {
  const available = [...question.tiles!];
  for (const part of characters(question.expected[0])) {
    const i = available.indexOf(part);
    await page.locator('.word-building-tiles button').nth(i).click();
    available[i] = '';
  }
}

async function audioState(page: Page) {
  return page.evaluate(
    () =>
      (
        window as unknown as {
          audioFixture: { spoken: string[]; volumes: number[]; cancellations: number };
        }
      ).audioFixture,
  );
}
async function attempts(page: Page) {
  return page.evaluate(
    () =>
      new Promise<Attempt[]>((resolve) => {
        const open = indexedDB.open('kotoba');
        open.onsuccess = () => {
          const db = open.result,
            tx = db.transaction('attempts'),
            get = tx.objectStore('attempts').getAll();
          get.onsuccess = () => resolve(get.result);
          tx.oncomplete = () => db.close();
        };
      }),
  );
}
test('speaker, replay, Alt+P and IME safety keep meaning recall independent (F02)', async ({
  page,
}) => {
  await mockSpeech(page);
  const s = await seed(page, 'ja-en-type');
  await page.keyboard.press('Alt+p');
  await expect
    .poll(async () => (await audioState(page)).spoken)
    .toEqual([s.questions[0].targets[0].reading]);
  await page.getByLabel('Your answer').dispatchEvent('compositionstart');
  await page.keyboard.press('Alt+p');
  expect((await audioState(page)).spoken).toHaveLength(1);
  await page.getByLabel('Your answer').dispatchEvent('compositionend');
  await page.getByRole('button', { name: 'Pronounce word', exact: true }).click();
  expect((await audioState(page)).spoken).toHaveLength(2);
  await page.getByLabel('Your answer').fill(s.questions[0].expected[0]);
  await page.getByRole('button', { name: 'Check answer' }).click();
  // F02: hearing the visible Japanese prompt does not reveal the meaning being recalled.
  await expect(page.locator('.feedback')).toContainText('Correct');
  await expect(page.locator('.feedback')).not.toContainText('audio assistance');
  const saved = (await attempts(page))[0];
  expect(saved.audioAssisted).toBe(false);
  expect(saved.result).toBe('correct');
  await expect(page.locator('.question-prompt .pronunciation-button')).toHaveCount(0);
  await page
    .locator('.feedback .learning-reading')
    .getByRole('button', { name: 'Pronounce word' })
    .click();
  expect(await attempts(page)).toEqual([saved]);
  await page.getByRole('link', { name: 'Vocabulary', exact: true }).click();
  await expect.poll(async () => (await audioState(page)).cancellations).toBeGreaterThan(1);
});
test('matching speakers preserve card selection without marking meaning matches assisted (F02)', async ({
  page,
}) => {
  await mockSpeech(page);
  const s = await seed(page, 'matching');
  const speakers = page.locator('.match-item').getByRole('button', { name: 'Pronounce word' });
  const first = speakers.first();
  const second = speakers.nth(1);
  const idleBackground = await first.evaluate((button) => getComputedStyle(button).backgroundColor);
  const speechEvent = (type: 'end' | 'error') =>
    page.evaluate((type) => {
      const { utterance } = (
        window as unknown as {
          audioFixture: { utterance: SpeechSynthesisUtterance };
        }
      ).audioFixture;
      utterance.dispatchEvent(new Event(type));
    }, type);
  await first.click();
  await expect(first).toHaveAttribute('aria-pressed', 'true');
  await expect(first).not.toHaveCSS('background-color', idleBackground);
  await speechEvent('end');
  await expect(first).toHaveAttribute('aria-pressed', 'false');
  // The pointer is still on the same button.
  await expect(first).toHaveCSS('background-color', idleBackground);
  await first.click();
  await second.click();
  await expect(first).toHaveAttribute('aria-pressed', 'false');
  await expect(second).toHaveAttribute('aria-pressed', 'true');
  await speechEvent('error');
  await expect(second).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('.japanese-card.selected')).toHaveCount(0);
  await page.locator('.japanese-card').nth(1).click();
  await page.keyboard.press('Alt+p');
  await expect(page.locator('.japanese-card.selected')).toHaveCount(1);
  await expect(second).toHaveAttribute('aria-pressed', 'true');
  expect((await audioState(page)).spoken.at(-1)).toBe(s.questions[0].targets[1].reading);
  expect(await attempts(page)).toHaveLength(0);
  await page
    .locator('.matching-board > div')
    .nth(1)
    .getByRole('button')
    .nth(s.questions[0].choices.findIndex((choice) => choice.id === s.questions[0].targets[1].id))
    .click();
  await expect.poll(async () => (await attempts(page)).length).toBe(1);
  await expect(second).toHaveAttribute('aria-pressed', 'false');
  expect((await attempts(page))[0].audioAssisted).toBe(false);
});

test('incorrect feedback keeps word and sentence audio with their Japanese text on mobile', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await mockSpeech(page);
  const {
    questions: [q],
  } = await seed(page, 'ja-en-type', {}, false, {
    japanese: '特定非常災害対策本部設置規則',
    reading: 'とくていひじょうさいがいたいさくほんぶせっちきそく',
  });
  await page.getByLabel('Your answer').fill('incorrect test answer');
  await page.getByRole('button', { name: 'Check answer' }).click();
  const feedback = page.locator('.feedback-incorrect');
  const word = feedback
    .locator('.learning-reading')
    .getByRole('button', { name: 'Pronounce word' });
  const sentence = feedback
    .locator('.learning-sentence')
    .getByRole('button', { name: 'Pronounce sentence' });
  // The retained prompt shows the written form; the feedback row carries the reading.
  await expect(page.locator('.question-prompt')).toContainText(q.targets[0].japanese);
  await expect(feedback.locator('.learning-reading')).toContainText(q.targets[0].reading);
  await expect(feedback.locator('.learning-meaning .pronunciation-button')).toHaveCount(0);
  const before = await attempts(page);
  await word.click();
  await expect(word).toHaveAttribute('aria-pressed', 'true');
  await sentence.click();
  await expect(word).toHaveAttribute('aria-pressed', 'false');
  await expect(sentence).toHaveAttribute('aria-pressed', 'true');
  expect((await audioState(page)).spoken).toEqual([q.targets[0].reading, q.example!.japanese]);
  expect(await attempts(page)).toEqual(before);
  expect(before[0].audioAssisted).toBe(false);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
test('production mental reveal attaches word audio to Japanese feedback, never the English prompt', async ({
  page,
}) => {
  await mockSpeech(page);
  const session = await seed(page, 'mental', { mentalDirection: 'production' });
  await expect(page.locator('.question-prompt .pronunciation-button')).toHaveCount(0);
  await page.getByRole('button', { name: 'Check answer', exact: true }).click();
  await expect(page.locator('.question-prompt .pronunciation-button')).toHaveCount(0);
  const row = page.locator('.recall-answer .learning-reading');
  await expect(row).toContainText(session.questions[0].targets[0].japanese);
  await row.getByRole('button', { name: 'Pronounce word', exact: true }).click();
  expect((await audioState(page)).spoken).toEqual([session.questions[0].targets[0].reading]);
  expect(await attempts(page)).toHaveLength(0);
});
test('reading, writing and completion protect hidden answers; post-answer autoplay never adds assistance', async ({
  page,
}) => {
  await mockSpeech(page);
  for (const exercise of ['reading', 'word-building', 'sentence-completion'] as const) {
    const s = await seed(page, exercise, {}, true);
    await expect(page.getByRole('button', { name: 'Pronounce word', exact: true })).toHaveCount(0);
    await page.keyboard.press('Alt+p');
    expect((await audioState(page)).spoken).toHaveLength(0);
    if (exercise === 'word-building') await answerWordBuilding(page, s.questions[0]);
    else await page.getByLabel('Your answer').fill(s.questions[0].expected[0]);
    await page.getByRole('button', { name: 'Check answer' }).click();
    await expect(page.locator('.feedback')).toBeVisible();
    await expect(page.locator('.question-prompt .pronunciation-button')).toHaveCount(0);
    await expect(
      page
        .locator('.feedback .learning-reading')
        .getByRole('button', { name: 'Pronounce word', exact: true }),
    ).toBeVisible();
    await expect(
      page.locator('.feedback').getByRole('button', { name: 'Pronounce sentence', exact: true }),
    ).toBeVisible();
    await expect.poll(async () => (await audioState(page)).spoken.length).toBe(1);
    // Ending the word initiates the optional sentence exactly once.
    await page.evaluate(() =>
      (
        window as unknown as { audioFixture: { utterance: SpeechSynthesisUtterance } }
      ).audioFixture.utterance.dispatchEvent(new Event('end')),
    );
    expect((await audioState(page)).spoken).toEqual([
      s.questions[0].targets[0].reading,
      s.questions[0].example!.japanese,
    ]);
    expect((await attempts(page)).at(-1)?.audioAssisted).toBe(false);
    // A fresh document resets the speech mock; finish before replacing the fixture's active session.
    await page.getByRole('button', { name: 'Finish session', exact: true }).click();
    await confirmDialog(page);
    await page.reload();
  }
});
test('deferred assessments cannot play answers through buttons, shortcuts or autoplay after submission', async ({
  page,
}) => {
  await mockSpeech(page);
  const s = await seed(
    page,
    'word-building',
    { mode: 'assessment', feedbackMode: 'deferred' },
    true,
  );
  await expect(page.locator('.pronunciation-button')).toHaveCount(0);
  await page.keyboard.press('Alt+p');
  await answerWordBuilding(page, s.questions[0]);
  await page.getByRole('button', { name: 'Finish exam', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Practice exam results' })).toBeVisible();
  await expect(page.locator('.feedback')).toHaveCount(0);
  await page.keyboard.press('Alt+p');
  expect((await audioState(page)).spoken).toHaveLength(0);
});
test('missing and failing speech never prevent practice; settings persist across reload', async ({
  page,
}) => {
  await mockSpeech(page, false);
  const s = await seed(page, 'ja-en-type');
  await expect(page.getByRole('button', { name: 'Pronounce word', exact: true })).toBeDisabled();
  await page.getByLabel('Your answer').fill(s.questions[0].expected[0]);
  await page.getByRole('button', { name: 'Check answer' }).click();
  expect((await attempts(page))[0].audioAssisted).toBe(false);
  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Audio', exact: true }).click();
  // v0.16.1: with this device's voice as the only source it is the Japanese voice.
  await expect(page.getByRole('combobox', { name: 'Japanese voice' })).toBeDisabled();
  await page.getByLabel('Enable pronunciation audio').click();
  await expect(page.getByLabel('Enable pronunciation audio')).not.toBeChecked();
  await page.reload();
  await expect(page.getByLabel('Enable pronunciation audio')).not.toBeChecked();
});

test('unavailable synthesis and failed playback leave correct answers independent', async ({
  page,
}) => {
  await mockSpeech(page);
  const s = await seed(page, 'ja-en-type');
  await page.evaluate(() => {
    (window as unknown as { audioFixture: { fail: boolean } }).audioFixture.fail = true;
  });
  await page.getByRole('button', { name: 'Pronounce word', exact: true }).click();
  await page.getByLabel('Your answer').fill(s.questions[0].expected[0]);
  await page.getByRole('button', { name: 'Check answer' }).click();
  await expect(page.locator('.feedback')).toContainText('Correct');
  expect((await attempts(page))[0].audioAssisted).toBe(false);
});

test('Japanese choice speakers use authored readings uniformly without choosing an answer', async ({
  page,
}) => {
  await mockSpeech(page);
  const s = await seed(page, 'en-ja-choice'),
    q = s.questions[0];
  await expect(page.getByRole('button', { name: 'Pronounce option', exact: true })).toHaveCount(
    q.choices.length,
  );
  await page.getByRole('button', { name: 'Pronounce option', exact: true }).last().click();
  expect((await audioState(page)).spoken).toEqual([q.choices.at(-1)!.reading]);
  expect(await attempts(page)).toHaveLength(0);
  await page.keyboard.press(String(q.choices.findIndex((c) => c.id === q.targets[0].id) + 1));
  await expect(page.locator('.feedback')).toContainText('Correct with audio assistance');
});

test('unsupported speech leaves ordinary practice fully usable', async ({ page }) => {
  await page.addInitScript(() =>
    Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: undefined }),
  );
  const s = await seed(page, 'ja-en-type');
  await expect(page.getByRole('button', { name: 'Pronounce word', exact: true })).toBeDisabled();
  await page.getByLabel('Your answer').fill(s.questions[0].expected[0]);
  await page.getByRole('button', { name: 'Check answer' }).click();
  await expect(page.locator('.feedback')).toContainText('Correct');
  expect((await attempts(page))[0].audioAssisted).toBe(false);
});

test('vocabulary details highlights only its active speaker and stops playback when closed', async ({
  page,
}) => {
  await mockSpeech(page);
  const {
    questions: [q],
  } = await seed(page, 'ja-en-type');
  await page.goto('/vocabulary');
  const row = page.locator('tr').filter({
    has: page.locator('.word-link').filter({ hasText: q.targets[0].japanese }),
  });
  const tableSpeaker = row.locator('.pronunciation-button');
  await row.locator('.word-link').click();
  const dialog = page.getByRole('dialog', { name: 'Vocabulary details' });
  const word = dialog.getByRole('button', { name: 'Pronounce word', exact: true });
  await word.click();
  await expect(word).toHaveAttribute('aria-pressed', 'true');
  await expect(tableSpeaker).toHaveAttribute('aria-pressed', 'false');
  const sentence = dialog.getByRole('button', { name: 'Pronounce sentence', exact: true }).first();
  await sentence.click();
  await expect(word).toHaveAttribute('aria-pressed', 'false');
  await expect(sentence).toHaveAttribute('aria-pressed', 'true');
  const before = (await audioState(page)).cancellations;
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect.poll(async () => (await audioState(page)).cancellations).toBe(before + 1);
});

test('the sentence audio shortcut plays the visible sentence only where its speaker is shown', async ({
  page,
}) => {
  await mockSpeech(page);
  // Introduction: the sentence speaker is available before any answer and shows its binding.
  let s = await seed(page, 'introduction');
  // PA-08: the introduction reveals the word and its example first.
  await page.getByRole('button', { name: /^Continue/ }).click();
  const sentenceButton = page.getByRole('button', { name: 'Pronounce sentence', exact: true });
  await expect(sentenceButton.locator('.shortcut-key')).toHaveText('Alt+Shift+P');
  await page.keyboard.press('Alt+Shift+P');
  expect((await audioState(page)).spoken).toEqual([s.questions[0].example!.japanese]);
  // Word pronunciation stays a separate action.
  await page.keyboard.press('Alt+p');
  expect((await audioState(page)).spoken).toEqual([
    s.questions[0].example!.japanese,
    s.questions[0].targets[0].reading,
  ]);
  await expect(sentenceButton).toHaveAttribute('aria-pressed', 'false');

  // Completion hides the sentence until feedback; the shortcut follows the speaker.
  s = await seed(page, 'sentence-completion', {}, false, undefined, {
    sentenceAudio: ['Alt+KeyS'],
  });
  await expect(sentenceButton).toHaveCount(0);
  await page.getByLabel('Your answer').focus();
  await page.keyboard.press('Alt+s');
  expect((await audioState(page)).spoken).toHaveLength(0);
  await page.getByLabel('Your answer').fill(s.questions[0].expected[0]);
  await page.getByRole('button', { name: 'Check answer' }).click();
  await expect(page.locator('.feedback')).toBeVisible();
  await expect(sentenceButton.locator('.shortcut-key')).toHaveText('Alt+S');
  await page.keyboard.press('Alt+s');
  expect((await audioState(page)).spoken).toEqual([s.questions[0].example!.japanese]);
  expect((await attempts(page)).at(-1)?.audioAssisted).toBe(false);
  await page.getByRole('button', { name: 'Finish session', exact: true }).click();
  await confirmDialog(page);

  // A removed binding shows no label and plays nothing.
  s = await seed(page, 'introduction', {}, false, undefined, { sentenceAudio: [] });
  await page.getByRole('button', { name: /^Continue/ }).click();
  await expect(sentenceButton).toBeVisible();
  await expect(sentenceButton.locator('.shortcut-key')).toHaveCount(0);
  await page.keyboard.press('Alt+Shift+P');
  expect((await audioState(page)).spoken).toHaveLength(0);
});
test('deferred exams expose no sentence through the sentence audio shortcut', async ({ page }) => {
  await mockSpeech(page);
  const s = await seed(page, 'sentence-completion', {
    mode: 'assessment',
    feedbackMode: 'deferred',
  });
  await expect(page.locator('.pronunciation-button')).toHaveCount(0);
  await page.keyboard.press('Alt+Shift+P');
  await page.getByLabel('Your answer').fill(s.questions[0].expected[0]);
  await page.keyboard.press('Alt+Shift+P');
  expect((await audioState(page)).spoken).toHaveLength(0);
});

// v0.14.8: one device-local voice audio volume for word and sentence audio, applied at playback.
test('voice audio volume applies to cached and fallback word and sentence playback', async ({
  page,
}) => {
  await mockSpeech(page);
  await page.addInitScript(() => {
    const media: HTMLMediaElement[] = [];
    const keys: string[] = [];
    Object.assign(window, { mediaFixture: { media, keys } });
    // The synthetic recording is never decoded, so no media error starts the local fallback.
    const sources = new WeakMap<HTMLMediaElement, string>();
    Object.defineProperty(HTMLMediaElement.prototype, 'src', {
      configurable: true,
      get() {
        return sources.get(this) ?? '';
      },
      set(value: string) {
        sources.set(this, value);
      },
    });
    HTMLMediaElement.prototype.play = function () {
      media.push(this);
      queueMicrotask(() => this.dispatchEvent(new Event('playing')));
      return Promise.resolve();
    };
    // Records the neural cache lookups so the test can store a recording under the real key.
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (key: IDBValidKey | IDBKeyRange) {
      if (this.name === 'recordings' && typeof key === 'string') keys.push(key);
      return get.call(this, key);
    };
  });
  const requests: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('japanese-audio')) requests.push(request.url());
  });
  const media = () =>
    page.evaluate(() => {
      const { media, keys } = (
        window as unknown as { mediaFixture: { media: HTMLMediaElement[]; keys: string[] } }
      ).mediaFixture;
      return { volumes: media.map((m) => m.volume), keys: [...keys] };
    });
  const cache = (key: string) =>
    page.evaluate(
      (key) =>
        new Promise<void>((resolve, reject) => {
          const open = indexedDB.open('kotoba-audio');
          open.onsuccess = () => {
            const tx = open.result.transaction(['recordings', 'entries'], 'readwrite');
            const blob = new Blob(['synthetic recording'], { type: 'audio/mpeg' });
            tx.objectStore('recordings').put({ key, blob, used: 1, bytes: blob.size });
            tx.objectStore('entries').put({ key, used: 1, bytes: blob.size });
            tx.oncomplete = () => {
              open.result.close();
              resolve();
            };
            tx.onerror = () => reject(tx.error);
          };
        }),
      key,
    );
  await seed(page, 'ja-en-type');
  await page.getByLabel('Your answer').fill('incorrect test answer');
  await page.getByRole('button', { name: 'Check answer' }).click();
  const feedback = page.locator('.feedback-incorrect');
  const word = feedback.getByRole('button', { name: 'Pronounce word' });
  const sentence = feedback.getByRole('button', { name: 'Pronounce sentence' });
  const slider = page.getByRole('slider', { name: 'Voice volume', exact: true });
  // The default keeps the earlier full volume.
  await expect(slider).toHaveValue('100');
  await word.click();
  await sentence.click();
  expect((await audioState(page)).volumes).toEqual([1, 1]);
  await slider.fill('40');
  await word.click();
  await sentence.click();
  expect((await audioState(page)).volumes).toEqual([1, 1, 0.4, 0.4]);

  // Neural provider: an uncached recording falls back to the local voice at the same level,
  // and the level survives the reload.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const open = indexedDB.open('kotoba');
        open.onsuccess = () => {
          const tx = open.result.transaction('settings', 'readwrite');
          const store = tx.objectStore('settings');
          const get = store.get('user');
          get.onsuccess = () =>
            store.put({
              ...get.result,
              pronunciation: { ...get.result.pronunciation, provider: 'neural' },
            });
          tx.oncomplete = () => {
            open.result.close();
            resolve();
          };
        };
      }),
  );
  await page.reload();
  await expect(slider).toHaveValue('40');
  // The reload starts a fresh audio fixture.
  await word.click();
  await expect.poll(async () => (await audioState(page)).volumes.length).toBe(1);
  await sentence.click();
  await expect.poll(async () => (await audioState(page)).volumes.length).toBe(2);
  expect((await audioState(page)).volumes).toEqual([0.4, 0.4]);
  const [wordKey, sentenceKey] = (await media()).keys;
  expect(sentenceKey).toBeDefined();

  // Cached recordings play at the selected level and follow it while they play, without
  // restarting, another cache lookup or a generation request.
  await cache(wordKey);
  await cache(sentenceKey);
  await word.click();
  await expect(word).toHaveAttribute('aria-pressed', 'true');
  expect((await media()).volumes).toEqual([0.4]);
  const lookups = (await media()).keys.length;
  await slider.fill('0');
  expect((await media()).volumes).toEqual([0]);
  await slider.fill('100');
  expect((await media()).volumes).toEqual([1]);
  await slider.fill('65');
  expect((await media()).volumes).toEqual([0.65]);
  await expect(word).toHaveAttribute('aria-pressed', 'true');
  expect((await media()).keys).toHaveLength(lookups);
  await sentence.click();
  await expect(sentence).toHaveAttribute('aria-pressed', 'true');
  expect((await media()).volumes.at(-1)).toBe(0.65);
  expect((await audioState(page)).volumes).toHaveLength(2);
  // Settings → Audio (v0.14.10) changes the same level: the playing recording and the top bar
  // follow it.
  const settings = await page.context().newPage();
  await settings.goto('/settings?section=audio');
  const setting = settings.getByRole('slider', { name: /^Voice audio volume/ });
  await expect(setting).toHaveValue('65');
  await setting.fill('25');
  await expect(slider).toHaveValue('25');
  await expect.poll(async () => (await media()).volumes.at(-1)).toBe(0.25);
  await settings.close();
  expect(requests).toEqual([]);
});

for (const phone of [false, true])
  test.describe(phone ? 'touch phone' : 'desktop', () => {
    if (phone) test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    test('a correct choice plays the target once with automatic audio (v0.14.12)', async ({
      page,
    }) => {
      await mockSpeech(page);
      for (const exercise of ['en-ja-choice', 'ja-en-choice'] as const) {
        const s = await seed(page, exercise, {}, true);
        const q = s.questions[0];
        expect((await audioState(page)).spoken).toEqual([]);
        // Listening to an option first (Japanese choices) leaves the automatic playback intact.
        const before =
          exercise === 'en-ja-choice'
            ? [q.choices.find((c) => c.id === q.targets[0].id)!.reading]
            : [];
        if (before.length) {
          const speaker = page
            .locator('.choice-item')
            .nth(q.choices.findIndex((c) => c.id === q.targets[0].id))
            .getByRole('button', { name: 'Pronounce option' });
          if (phone) await speaker.tap();
          else await speaker.click();
          await expect.poll(async () => (await audioState(page)).spoken).toEqual(before);
        }
        const correct = page
          .locator('.answer-card')
          .nth(q.choices.findIndex((c) => c.id === q.targets[0].id));
        if (phone) await correct.tap();
        else await correct.click();
        await expect(page.locator('.feedback-correct')).toBeVisible();
        const expected = [...before, q.targets[0].reading];
        await expect.poll(async () => (await audioState(page)).spoken).toEqual(expected);
        // Exactly once: no second playback of the same word, at the full default volume.
        await page.waitForTimeout(300);
        expect((await audioState(page)).spoken).toEqual(expected);
        expect((await audioState(page)).volumes).toEqual(expected.map(() => 1));
        expect((await attempts(page)).at(-1)?.result).toBe('correct');
        await page.getByRole('button', { name: 'Finish session', exact: true }).click();
        await confirmDialog(page);
        await page.reload();
      }
    });
    test('without automatic audio a correct choice stays silent (v0.14.12)', async ({ page }) => {
      await mockSpeech(page);
      const s = await seed(page, 'en-ja-choice');
      const q = s.questions[0];
      const correct = page
        .locator('.answer-card')
        .nth(q.choices.findIndex((c) => c.id === q.targets[0].id));
      if (phone) await correct.tap();
      else await correct.click();
      await expect(page.locator('.feedback-correct')).toBeVisible();
      await page.waitForTimeout(300);
      expect((await audioState(page)).spoken).toEqual([]);
      // The manual speaker still plays the word.
      await page
        .locator('.feedback')
        .getByRole('button', { name: 'Pronounce word', exact: true })
        .first()
        .click();
      await expect
        .poll(async () => (await audioState(page)).spoken)
        .toEqual([q.targets[0].reading]);
    });
  });

test('a played Japanese option and the automatic word share one neural recording (A68)', async ({
  page,
}) => {
  // Before v0.16.4 an option was cached under a key without its authored form, so playing the
  // correct option before answering left the automatic playback uncached: a second, cold
  // generation that a quick Continue could cancel before it began.
  await mockSpeech(page);
  await page.addInitScript(() => {
    const keys: string[] = [];
    Object.assign(window, { recordingLookups: keys });
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (key: IDBValidKey | IDBKeyRange) {
      if (this.name === 'recordings' && typeof key === 'string') keys.push(key);
      return get.call(this, key);
    };
  });
  const lookups = () =>
    page.evaluate(() => [
      ...(window as unknown as { recordingLookups: string[] }).recordingLookups,
    ]);
  const s = await seed(page, 'en-ja-choice', {}, true);
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const open = indexedDB.open('kotoba');
        open.onsuccess = () => {
          const tx = open.result.transaction('settings', 'readwrite');
          const store = tx.objectStore('settings');
          const get = store.get('user');
          get.onsuccess = () =>
            store.put({
              ...get.result,
              pronunciation: { ...get.result.pronunciation, provider: 'neural' },
            });
          tx.oncomplete = () => {
            open.result.close();
            resolve();
          };
        };
      }),
  );
  await page.reload();
  await page.locator('.question-area').waitFor();
  const q = s.questions[0];
  const index = q.choices.findIndex((c) => c.id === q.targets[0].id);
  await page
    .locator('.choice-item')
    .nth(index)
    .getByRole('button', { name: 'Pronounce option' })
    .click();
  await expect.poll(async () => (await lookups()).length).toBe(1);
  await page.locator('.answer-card').nth(index).click();
  await expect(page.locator('.feedback-correct')).toBeVisible();
  await expect.poll(async () => (await lookups()).length).toBe(2);
  const [option, automatic] = await lookups();
  expect(automatic).toBe(option);
  expect(JSON.parse(option)).toEqual([
    'azure-v1-mp3',
    q.targets[0].japanese,
    q.targets[0].reading,
    q.targets[0].reading,
    'ja-JP-NanamiNeural',
  ]);
  // Local build: no service, so both played through the local fallback voice.
  await expect
    .poll(async () => (await audioState(page)).spoken)
    .toEqual([q.targets[0].reading, q.targets[0].reading]);
});

test('hiding the page stops pronunciation and returning never resumes a stale utterance', async ({
  page,
}) => {
  await mockSpeech(page);
  await seed(page, 'ja-en-type');
  const speak = page.getByRole('button', { name: 'Pronounce word', exact: true });
  await speak.click();
  await expect.poll(async () => (await audioState(page)).spoken.length).toBe(1);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect.poll(async () => (await audioState(page)).cancellations).toBe(1);
  await page.evaluate(() => {
    Reflect.deleteProperty(document, 'hidden');
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await speak.click();
  await expect.poll(async () => (await audioState(page)).spoken.length).toBe(2);
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await expect.poll(async () => (await audioState(page)).cancellations).toBe(2);
});
