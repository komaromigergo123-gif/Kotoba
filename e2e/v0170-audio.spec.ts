import { writeFile } from 'node:fs/promises';
import type { Example, Session, Word } from '../src/domain/models';
import { defaultPronunciation } from '../src/domain/models';
import { cloudUrl, fakeCloud, syncUnavailable } from './cloud-fixture';
import { confirmDialog, customPractice, expect, readTable, test, type Page } from './fixtures';
import { furiganaFixture } from './furigana-fixture';

// v0.17.0 (owner issue #22, 59–62 and 66): silent audio preparation and the reading dictionary.
// Synthetic library, synthetic account, mocked service and muted media; every latency is mocked.

const LATENCY_MS = 400;
const names = [...'山川海空花鳥風月雨雪星森'];
const readings = 'やま かわ うみ そら はな とり かぜ つき あめ ゆき ほし もり'.split(' ');
function library(change: Partial<typeof defaultPronunciation> = {}) {
  const base = furiganaFixture();
  const words = names.map((japanese, i): Word => ({
    ...base.words[0],
    id: `audio-${i}`,
    japanese,
    reading: readings[i],
    readings: [],
    acceptedJapanese: [],
    meanings: [`meaning ${i}`],
    meaningDetails: undefined,
    packIds: ['synthetic-pack'],
    familiarity: undefined,
  }));
  const examples = words.map((word, i): Example => ({
    id: `audio-sentence-${i}`,
    japanese: `${word.japanese}を見ました。`,
    translation: `I saw it ${i}.`,
    vocabularyIds: [word.id],
    segments: [],
  }));
  const settings = {
    ...base.settings,
    pronunciation: { ...defaultPronunciation, provider: 'neural' as const, ...change },
  };
  return { words, examples, packs: base.packs.slice(0, 1), settings };
}
async function seed(page: Page, data: ReturnType<typeof library>) {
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
    data,
  );
}

type Service = { requests: string[]; status: number; latency: number };
/** The mocked neural service and media element: what was requested and what actually played. */
async function mockService(page: Page): Promise<Service> {
  const service: Service = { requests: [], status: 200, latency: LATENCY_MS };
  await page.context().route(`${cloudUrl}/functions/v1/japanese-audio`, async (route) => {
    const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    service.requests.push((route.request().postDataJSON() as { text: string }).text);
    await new Promise((resolve) => setTimeout(resolve, service.latency));
    await route
      .fulfill(
        service.status === 200
          ? { headers: { ...headers, 'Content-Type': 'audio/mpeg' }, body: 'synthetic audio' }
          : { status: service.status, headers, body: 'synthetic refusal' },
      )
      .catch(() => undefined); // The page may have cancelled the request.
  });
  await page.context().addInitScript(() => {
    const played: number[] = [];
    Object.assign(window, { played });
    HTMLMediaElement.prototype.play = async function () {
      played.push(performance.now());
      this.onplaying?.(new Event('playing'));
    };
  });
  return service;
}
const played = (page: Page) =>
  page.evaluate(() => (window as unknown as { played: number[] }).played.length);
/** Click a speaker and measure until its recording starts. */
const tapToPlay = (page: Page, selector: string) =>
  page.evaluate(async (selector) => {
    const { played } = window as unknown as { played: number[] };
    const count = played.length;
    const start = performance.now();
    document.querySelector<HTMLElement>(selector)!.click();
    while (played.length === count) await new Promise((resolve) => setTimeout(resolve, 1));
    return played[count] - start;
  }, selector);
const cachedTexts = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<string[]>((resolve, reject) => {
        const open = indexedDB.open('kotoba-audio');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const keys = open.result.transaction('entries').objectStore('entries').getAllKeys();
          keys.onsuccess = () => {
            open.result.close();
            resolve(keys.result.map((key) => JSON.parse(String(key))[3]));
          };
        };
      }),
  );
const session = async (page: Page) =>
  (await readTable<Session>(page, 'sessions')).find(({ status }) => status === 'active')!;
const spoken = (s: Session, from: number, to = from + 1) =>
  s.questions
    .slice(from, to)
    .flatMap((q) => [q.targets[0].reading, ...(q.example ? [q.example.japanese] : [])]);
async function start(page: Page, exercises: string[], count = 6) {
  const setup = await customPractice(page, exercises, { count });
  await setup.getByRole('button', { name: 'Start practice' }).click();
  await page.locator('.question-area').waitFor();
  return session(page);
}
async function signedInLibrary(page: Page, change?: Partial<typeof defaultPronunciation>) {
  await fakeCloud(page.context());
  const service = await mockService(page);
  await page.goto('/settings?section=account');
  await page.getByRole('heading', { name: 'Account' }).first().waitFor();
  test.skip(await syncUnavailable(page), 'Needs a build with the synthetic service configuration');
  await seed(page, library(change));
  return service;
}

test('manual word and sentence audio is ready before the tap, silently, with autoplay off', async ({
  page,
}, info) => {
  const service = await signedInLibrary(page);
  const s = await start(page, ['Type the meaning']);
  const first = spoken(s, 0);
  expect(first).toHaveLength(2);
  await expect.poll(() => cachedTexts(page)).toEqual(expect.arrayContaining(first));
  // The current question goes first; upcoming ones follow within preparation's share.
  expect(service.requests.slice(0, 2)).toEqual(first);
  await expect
    .poll(() => cachedTexts(page), { timeout: 20_000 })
    .toEqual(expect.arrayContaining(spoken(s, 1, 4)));
  expect(new Set(service.requests).size).toBe(service.requests.length);
  expect(service.requests).toHaveLength(8);
  expect(await played(page)).toBe(0);
  // Warm: word and sentence start from the device cache.
  await page.getByLabel('Your answer').fill('wrong');
  await page.getByRole('button', { name: 'Check answer', exact: true }).click();
  await expect(page.locator('.feedback')).toBeVisible();
  await page.waitForTimeout(300);
  expect(await played(page)).toBe(0);
  const requests = service.requests.length;
  const warm = [
    await tapToPlay(page, '.feedback [aria-label="Pronounce sentence"]'),
    await tapToPlay(page, '[aria-label="Pronounce word"]'),
  ];
  expect(service.requests).toHaveLength(requests);
  // Cold: the same taps without the device copy.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const open = indexedDB.open('kotoba-audio');
        open.onsuccess = () => {
          const tx = open.result.transaction(['recordings', 'entries'], 'readwrite');
          tx.objectStore('recordings').clear();
          tx.objectStore('entries').clear();
          tx.oncomplete = () => {
            open.result.close();
            resolve();
          };
        };
      }),
  );
  const cold = [
    await tapToPlay(page, '.feedback [aria-label="Pronounce sentence"]'),
    await tapToPlay(page, '[aria-label="Pronounce word"]'),
  ];
  expect(service.requests).toHaveLength(requests + 2);
  for (const ms of cold) expect(ms).toBeGreaterThanOrEqual(LATENCY_MS - 20);
  for (const ms of warm) expect(ms).toBeLessThan(LATENCY_MS / 2);
  const report = { mockedLatencyMs: LATENCY_MS, coldMs: cold, warmMs: warm };
  console.info(`tap to play (mocked service): ${JSON.stringify(report)}`);
  await writeFile(info.outputPath('tap-to-play.json'), JSON.stringify(report, null, 2));
  // Preparing is not listening: nothing was recorded as assistance.
  expect((await session(page)).audioAssistedKeys ?? []).toEqual([]);
});

test('disabled or device-only audio prepares nothing', async ({ page }) => {
  const service = await signedInLibrary(page, { enabled: false });
  await start(page, ['Type the meaning']);
  await page.waitForTimeout(800);
  expect(service.requests).toEqual([]);
  await page.getByRole('button', { name: 'Finish session', exact: true }).click();
  await confirmDialog(page);
  await seed(page, library({ provider: 'local' }));
  await start(page, ['Type the meaning']);
  await page.waitForTimeout(800);
  expect(service.requests).toEqual([]);
});

test('data saving prepares nothing, a tap still generates and plays (61A)', async ({ page }) => {
  await page.context().addInitScript(() =>
    Object.defineProperty(navigator, 'connection', {
      value: Object.assign(new EventTarget(), { saveData: true, effectiveType: '4g' }),
    }),
  );
  const service = await signedInLibrary(page);
  const s = await start(page, ['Type the meaning']);
  await page.waitForTimeout(800);
  expect(service.requests).toEqual([]);
  await tapToPlay(page, '[aria-label="Pronounce word"]');
  expect(service.requests).toEqual([s.questions[0].targets[0].reading]);
});

test('the visible matching board and a group introduction are prepared (60A)', async ({ page }) => {
  const service = await signedInLibrary(page);
  await page.goto('/packs/synthetic-pack');
  await page.getByRole('button', { name: 'Start learning' }).first().click();
  await page.locator('.discovery-question').waitFor();
  const groups = await readTable<{ groups: { wordIds: string[] }[] }>(page, 'packLearning');
  const data = library();
  const [one, two] = groups[0].groups[0].wordIds.map((id) => {
    const index = data.words.findIndex((word) => word.id === id);
    return [data.words[index].reading, data.examples[index].japanese];
  });
  await expect.poll(() => cachedTexts(page)).toEqual(expect.arrayContaining([...one, ...two]));
  expect(service.requests.slice(0, 4)).toEqual([...one, ...two]);
  expect(await played(page)).toBe(0);
  await page.getByRole('button', { name: 'Save & exit', exact: true }).click();
  await page.waitForTimeout(600);

  // A fresh page has its own minute of capacity.
  await page.reload();
  service.requests.length = 0;
  const s = await start(page, ['Matching pairs'], 5);
  const board = s.questions[0].targets.map(({ reading }) => reading);
  expect(board.length).toBeGreaterThan(2);
  await expect.poll(() => cachedTexts(page)).toEqual(expect.arrayContaining(board));
  expect(await played(page)).toBe(0);
  const before = service.requests.length;
  await tapToPlay(page, '[aria-label="Pronounce word"]');
  expect(service.requests).toHaveLength(before);
});

test('a tap goes ahead of preparation, which yields to it and requests nothing twice', async ({
  page,
}) => {
  const service = await signedInLibrary(page);
  service.latency = 700;
  const s = await start(page, ['Type the meaning']);
  // Only the word is on its way; tapping joins that request.
  await expect.poll(() => service.requests.length).toBe(1);
  await tapToPlay(page, '[aria-label="Pronounce word"]');
  expect(service.requests.filter((text) => text === spoken(s, 0)[0])).toHaveLength(1);
  // Rapid navigation: recordings that are no longer wanted are given up, not queued.
  for (let i = 0; i < 3; i++) {
    await page.getByLabel('Your answer').fill('wrong');
    await page.keyboard.press('Enter');
    await expect(page.locator('.feedback')).toBeVisible();
    await page
      .locator('.feedback')
      .getByRole('button', { name: /^Continue/ })
      .click();
    await expect(page.locator('.feedback')).toHaveCount(0);
  }
  const now = await session(page);
  const current = spoken(now, now.index);
  await expect
    .poll(() => cachedTexts(page), { timeout: 20_000 })
    .toEqual(expect.arrayContaining(current));
  expect(await played(page)).toBe(1);
  // Leaving stops everything.
  await page.getByRole('button', { name: 'Save & exit', exact: true }).click();
  await page.waitForTimeout(200);
  const left = service.requests.length;
  await page.waitForTimeout(1500);
  expect(service.requests).toHaveLength(left);
});

test('preparation continues by itself after offline and after a temporary limit', async ({
  page,
}) => {
  await page.clock.install();
  const service = await signedInLibrary(page);
  service.status = 429;
  service.latency = 20;
  const s = await start(page, ['Type the meaning']);
  await expect.poll(() => service.requests.length).toBe(1);
  await page.waitForTimeout(500);
  expect(service.requests).toHaveLength(1);
  // The next minute: the same queue goes on, without navigation or a tap.
  service.status = 200;
  // In steps: each look at the account needs real time before its next pause is planned.
  for (let passed = 0; passed < 63; passed += 7) {
    await page.clock.runFor(7000);
    await page.waitForTimeout(50);
  }
  await expect.poll(() => cachedTexts(page)).toEqual(expect.arrayContaining(spoken(s, 0)));
  await page.getByRole('button', { name: 'Finish session', exact: true }).click();
  await confirmDialog(page);
  await page.context().setOffline(true);
  await page.evaluate(() => dispatchEvent(new Event('offline')));
  service.requests.length = 0;
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const open = indexedDB.open('kotoba-audio');
        open.onsuccess = () => {
          const tx = open.result.transaction(['recordings', 'entries'], 'readwrite');
          tx.objectStore('recordings').clear();
          tx.objectStore('entries').clear();
          tx.oncomplete = () => {
            open.result.close();
            resolve();
          };
        };
      }),
  );
  await page.getByRole('button', { name: /^New session/ }).click();
  await page.locator('.question-area').waitFor();
  await page.waitForTimeout(400);
  expect(service.requests).toEqual([]);
  await page.context().setOffline(false);
  const next = await session(page);
  await expect.poll(() => cachedTexts(page)).toEqual(expect.arrayContaining(spoken(next, 0)));
  expect(await played(page)).toBe(0);
});

const dictionaryFiles = (page: Page) =>
  page.evaluate(async () => (await (await caches.open('kotoba-furigana')).keys()).length);

test('the reading dictionary is prepared in the background for a library with sentences (66B)', async ({
  page,
}) => {
  const downloads: string[] = [];
  page.context().on('request', (request) => {
    if (/\/furigana\/|lindera.*\.wasm/.test(request.url())) downloads.push(request.url());
  });
  // A fresh install without sentences needs no dictionary.
  await page.goto('/');
  await page.getByRole('button', { name: 'Add starter collection', exact: true }).waitFor();
  await page.waitForTimeout(3600);
  expect(downloads).toEqual([]);
  await seed(page, library());
  await page.reload();
  await expect.poll(() => dictionaryFiles(page), { timeout: 20_000 }).toBe(10);
  // Files only: the analyzer itself is not started until a sentence is near.
  expect(page.workers()).toHaveLength(0);
  expect(downloads).toHaveLength(10);
  // The very first sentence reads offline, without another download.
  await page.context().setOffline(true);
  await start(page, ['Type the meaning'], 1);
  await page.getByLabel('Your answer').fill('wrong');
  await page.getByRole('button', { name: 'Check answer', exact: true }).click();
  await expect(page.locator('.feedback .sentence-text')).toHaveAttribute(
    'data-furigana',
    'context',
    { timeout: 20_000 },
  );
  await page.context().setOffline(false);
  // Later openings find the device copy complete.
  await page.goto('/');
  await page.waitForTimeout(3600);
  expect(downloads).toHaveLength(10);
});
