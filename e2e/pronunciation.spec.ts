import { test, expect, type Page } from '@playwright/test';
import { refinementFixture } from './refinement-fixture';
import {
  defaultConfig,
  defaultPronunciation,
  type Attempt,
  type ExerciseId,
  type Session,
} from '../src/domain/models';
import { registry, seeded } from '../src/practice/exercises';

async function mockSpeech(page: Page, available = true) {
  await page.addInitScript((available) => {
    const state = {
      spoken: [] as string[],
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
  await page.goto('/practice');
  await page.locator('.question-area').waitFor();
  return session;
}
async function audioState(page: Page) {
  return page.evaluate(
    () =>
      (window as unknown as { audioFixture: { spoken: string[]; cancellations: number } })
        .audioFixture,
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
test('speaker, replay, Alt+P and IME safety record assistance only on successful pre-answer start', async ({
  page,
}) => {
  page.on('dialog', (dialog) => dialog.accept());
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
  await expect(page.locator('.feedback')).toContainText('Correct with audio assistance');
  const saved = (await attempts(page))[0];
  expect(saved.audioAssisted).toBe(true);
  expect(saved.result).toBe('correct');
  await expect(
    page.locator('.feedback').getByRole('button', { name: 'Pronounce word', exact: true }),
  ).toHaveCount(0);
  await page
    .locator('.question-prompt')
    .getByRole('button', { name: 'Pronounce word', exact: true })
    .click();
  expect(await attempts(page)).toEqual([saved]);
  await page.getByRole('link', { name: 'Vocabulary', exact: true }).click();
  await expect.poll(async () => (await audioState(page)).cancellations).toBeGreaterThan(1);
});
test('matching speakers preserve card selection and record assistance only for the spoken word', async ({
  page,
}) => {
  await mockSpeech(page);
  const s = await seed(page, 'matching');
  await page.locator('.match-item').first().getByRole('button', { name: 'Pronounce word' }).click();
  await expect(page.locator('.japanese-card.selected')).toHaveCount(0);
  await page.locator('.japanese-card').nth(1).click();
  await page.keyboard.press('Alt+p');
  await expect(page.locator('.japanese-card.selected')).toHaveCount(1);
  expect((await audioState(page)).spoken.at(-1)).toBe(s.questions[0].targets[1].reading);
  expect(await attempts(page)).toHaveLength(0);
  await page
    .locator('.matching-board > div')
    .nth(1)
    .getByRole('button')
    .nth(s.questions[0].choices.findIndex((choice) => choice.id === s.questions[0].targets[1].id))
    .click();
  await expect.poll(async () => (await attempts(page)).length).toBe(1);
  expect((await attempts(page))[0].audioAssisted).toBe(true);
});
test('production mental reveal attaches word audio to Japanese feedback, never the English prompt', async ({
  page,
}) => {
  await mockSpeech(page);
  const session = await seed(page, 'mental', { mentalDirection: 'production' });
  await expect(page.locator('.question-prompt .pronunciation-button')).toHaveCount(0);
  await page.getByRole('button', { name: /Reveal for self-assessment/ }).click();
  await expect(page.locator('.question-prompt .pronunciation-button')).toHaveCount(0);
  const row = page.locator('.recall-answer .learning-reading');
  await expect(row).toContainText(session.questions[0].targets[0].japanese);
  await row.getByRole('button', { name: 'Pronounce word', exact: true }).click();
  expect((await audioState(page)).spoken).toEqual([session.questions[0].targets[0].reading]);
  expect(await attempts(page)).toHaveLength(0);
});
test('reading, production and completion protect hidden answers; post-answer autoplay never adds assistance', async ({
  page,
}) => {
  await mockSpeech(page);
  for (const exercise of ['reading', 'en-ja-type', 'sentence-completion'] as const) {
    const s = await seed(page, exercise, {}, true);
    await expect(page.getByRole('button', { name: 'Pronounce word', exact: true })).toHaveCount(0);
    await page.keyboard.press('Alt+p');
    expect((await audioState(page)).spoken).toHaveLength(0);
    await page.getByLabel('Your answer').fill(s.questions[0].expected[0]);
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
    await page.reload();
  }
});
test('deferred assessments cannot play answers through buttons, shortcuts or autoplay after submission', async ({
  page,
}) => {
  await mockSpeech(page);
  const s = await seed(page, 'ja-en-type', { mode: 'assessment', feedbackMode: 'deferred' }, true);
  await expect(page.locator('.pronunciation-button')).toHaveCount(0);
  await page.keyboard.press('Alt+p');
  await page.getByLabel('Your answer').fill(s.questions[0].expected[0]);
  await page.getByRole('button', { name: 'Check answer' }).click();
  await expect(page.locator('.feedback')).toContainText('Answer saved');
  await page.keyboard.press('Alt+p');
  expect((await audioState(page)).spoken).toHaveLength(0);
  await expect(page.locator('.pronunciation-button')).toHaveCount(0);
  await page.getByRole('button', { name: /See results/ }).click();
  await page.getByRole('button', { name: 'Pronounce word', exact: true }).click();
  expect((await audioState(page)).spoken).toEqual([s.questions[0].targets[0].reading]);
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
  page.on('dialog', (dialog) => dialog.accept());
  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  await expect(page.getByText(/No local Japanese voice found/)).toBeVisible();
  await page.getByLabel('Enable pronunciation controls').click();
  await expect(page.getByLabel('Enable pronunciation controls')).not.toBeChecked();
  await page.reload();
  await expect(page.getByLabel('Enable pronunciation controls')).not.toBeChecked();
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
test('real browser voice availability and synthesis result are recorded without claiming audio quality', async ({
  page,
}, info) => {
  const externalRequests: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).hostname !== '127.0.0.1') externalRequests.push(request.url());
  });
  await page.goto('/settings');
  const result = await page.evaluate(async () => {
    if (!window.speechSynthesis) return { supported: false, localJapanese: [], completed: false };
    const synth = speechSynthesis;
    if (!synth.getVoices().length)
      await new Promise<void>((resolve) => {
        const finish = () => {
          clearTimeout(timer);
          synth.removeEventListener('voiceschanged', finish);
          resolve();
        };
        const timer = setTimeout(finish, 1500);
        synth.addEventListener('voiceschanged', finish);
      });
    const voices = synth.getVoices().filter((v) => v.localService && /^ja(?:[-_]|$)/i.test(v.lang));
    return {
      supported: true,
      localJapanese: voices.map((v) => ({
        name: v.name,
        lang: v.lang,
        localService: v.localService,
      })),
      completed: false,
    };
  });
  if (result.localJapanese.length) {
    // Click supplies a real user gesture; event handlers observe the actual utterance.
    await page.evaluate(() => {
      const original = speechSynthesis.speak.bind(speechSynthesis);
      speechSynthesis.speak = (utterance) => {
        utterance.addEventListener('end', () =>
          Object.assign(window, { realSpeechResult: 'completed' }),
        );
        utterance.addEventListener('error', (event) =>
          Object.assign(window, { realSpeechResult: event.error }),
        );
        original(utterance);
      };
    });
    await page.getByRole('button', { name: 'Test voice', exact: true }).click();
    await expect
      .poll(
        () =>
          page.evaluate(
            () => (window as unknown as { realSpeechResult?: string }).realSpeechResult,
          ),
        { timeout: 15000 },
      )
      .toBeTruthy();
    result.completed = await page.evaluate(
      () => (window as unknown as { realSpeechResult?: string }).realSpeechResult === 'completed',
    );
  }
  await info.attach('real-local-japanese-speech.json', {
    body: JSON.stringify({ ...result, externalRequests }, null, 2),
    contentType: 'application/json',
  });
  console.log('Real speech availability:', JSON.stringify(result));
  expect(externalRequests).toEqual([]);
});
