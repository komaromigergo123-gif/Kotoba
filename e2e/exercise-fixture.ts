import { expect, type Page } from './fixtures';
import type { Locator } from '@playwright/test';
import { refinementFixture } from './refinement-fixture';
import { defaultConfig, type ExerciseId, type Session, type Config } from '../src/domain/models';
import { registry, seeded } from '../src/practice/exercises';
import { generateQuestions } from '../src/practice/engine';
import type { Shortcuts } from '../src/practice/shortcutPolicy';

/** Phone geometry and a saved single-exercise session shared by the exercise layout specs. */
export const phoneHeight = 892;
export const navigationInset = 24;
/** Voice audio beneath the study indicator (v0.14.8) moves the phone session header down. */
export const voiceAudioHeight = 44;

export async function setPhone(page: Page, width = 412) {
  await page.setViewportSize({ width, height: phoneHeight });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { bottom: navigationInset } });
}

export async function expectAction(control: Locator) {
  await expect(control).toBeVisible();
  const box = (await control.boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.y).toBeGreaterThan(150);
  expect(box.y).toBeLessThan(phoneHeight + 120);
}

export async function expectBottomAction(control: Locator) {
  await expect(control).toBeInViewport({ ratio: 1 });
  const box = (await control.boundingBox())!;
  const bottomGap = phoneHeight - box.y - box.height;
  expect(bottomGap).toBeGreaterThanOrEqual(navigationInset);
  expect(bottomGap).toBeLessThan(navigationInset + 24);
}

export async function expectAnchoredPrompt(page: Page) {
  const bar = (await page.getByRole('progressbar').boundingBox())!;
  const prompt = (await page.locator('.question-prompt').boundingBox())!;
  expect(bar.y).toBeLessThan(115 + voiceAudioHeight);
  const center = prompt.y + prompt.height / 2;
  expect(prompt.y).toBeGreaterThan(bar.y + bar.height + 8);
  expect(center).toBeLessThan(phoneHeight * 0.49);
  return prompt.y;
}

export async function seed(
  page: Page,
  exercise: ExerciseId,
  protectedExam = false,
  reading?: string,
  shortcuts?: Shortcuts,
  theme?: 'dark' | 'light',
  japanese?: string,
) {
  const fixture = refinementFixture();
  if (shortcuts) fixture.settings.shortcuts = shortcuts;
  if (theme) fixture.settings.theme = theme;
  const words = fixture.words.filter((w) => !w.archived);
  const config: Config = {
    ...defaultConfig,
    adaptive: false,
    exercises: [exercise],
    count: exercise === 'matching' ? 5 : 2,
    maxRetries: 0,
    mode: protectedExam ? 'assessment' : 'practice',
    feedbackMode: protectedExam ? 'deferred' : 'immediate',
  };
  const word = words.find((w) => registry[exercise].eligible(w, words, fixture.examples))!;
  if (reading) Object.assign(word, { japanese: '続き', reading, readings: [reading] });
  if (japanese) Object.assign(word, { japanese });
  const question =
    exercise === 'matching'
      ? generateQuestions(words, config, 2)[0]
      : registry[exercise].generate(word, words, seeded(2), config, 2, fixture.examples);
  const session: Session = {
    id: 'keyboard',
    config,
    seed: 2,
    startedAt: new Date().toISOString(),
    status: 'active',
    index: 0,
    resolved: [],
    hintedQuestionIds: [],
    questions: [question, { ...question, id: question.id + '-next' }],
    planned: question.targets.length * 2,
  };
  await page.goto('/');
  await page.getByRole('heading', { name: 'Home', exact: true }).waitFor();
  await page.evaluate(
    ({ fixture, session }) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('kotoba');
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction(
            ['words', 'packs', 'examples', 'settings', 'sessions'],
            'readwrite',
          );
          for (const name of ['words', 'packs', 'examples'] as const)
            for (const row of fixture[name]) tx.objectStore(name).put(row);
          tx.objectStore('settings').put(fixture.settings);
          tx.objectStore('sessions').put(session);
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    { fixture, session },
  );
  await page.goto('/practice?session=keyboard');
  return question;
}
