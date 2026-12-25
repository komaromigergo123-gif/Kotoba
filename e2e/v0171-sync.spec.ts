import { mkdirSync } from 'node:fs';
import type { Browser } from '@playwright/test';
import {
  confirmDialog,
  expect,
  mockAudio,
  readTable,
  test,
  type BrowserContext,
  type Page,
} from './fixtures';
import { fakeCloud, syncUnavailable, type Cloud } from './cloud-fixture';
import { defaultConfig, type Attempt, type Session, type Word } from '../src/domain/models';
import { registry, seeded } from '../src/practice/exercises';

// v0.17.1 (issue #23, 10): one practice continued on two devices. A synthetic account in memory;
// needs the documented synthetic Supabase build.
const shots = process.env.KOTOBA_SHOTS ?? 'artifacts/v0171';
mkdirSync(shots, { recursive: true });
const t = '2026-01-01T00:00:00.000Z';
const words = Array.from({ length: 10 }, (_, i): Word => ({
  id: `w${i}`,
  japanese: `語${'あいうえおかきくけこ'[i]}`,
  reading: `ご${'あいうえおかきくけこ'[i]}`,
  readings: [],
  meanings: [`meaning ${i}`],
  acceptedJapanese: [],
  notes: '',
  source: '',
  tags: [],
  packIds: [],
  createdAt: t,
  updatedAt: t,
  archived: false,
}));
const questions = words.map((word, i) => ({
  ...registry['ja-en-type'].generate(word, words, seeded(i), defaultConfig, 1),
  id: `q${i}`,
  phase: 'initial' as const,
}));
const session: Session = {
  id: 'shared',
  config: {
    ...defaultConfig,
    adaptive: false,
    exercises: ['ja-en-type'],
    maxRetries: 0,
    count: 10,
  },
  seed: 1,
  startedAt: t,
  status: 'active',
  questions,
  index: 3,
  resolved: [],
  hintedQuestionIds: [],
  planned: 10,
};
const write = (page: Page, rows: Record<string, unknown[]>) =>
  page.evaluate(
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
const status = (page: Page) => page.locator('.account-status [data-sync-phase]');
const account = async (page: Page) => {
  await page.goto('/settings?section=account');
  await expect(page.getByRole('heading', { name: 'Account', exact: true }).first()).toBeVisible();
};
async function devices(browser: Browser) {
  const cloud: Cloud = { remote: null };
  const contexts: BrowserContext[] = [
    await browser.newContext({ viewport: { width: 1280, height: 800 } }),
    await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    }),
  ];
  for (const context of contexts) {
    await mockAudio(context);
    await fakeCloud(context, cloud);
  }
  const [pc, phone] = await Promise.all(contexts.map((context) => context.newPage()));
  await pc.goto('/');
  await expect(pc.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
  await write(pc, { words, sessions: [session] });
  await account(pc);
  const unavailable = await syncUnavailable(pc);
  if (!unavailable) {
    await pc.getByRole('button', { name: 'Upload this device’s library', exact: true }).click();
    await confirmDialog(pc);
    await expect.poll(() => cloud.remote?.revision).toBe(1);
    await account(phone);
    await phone.getByRole('button', { name: 'Connect this device', exact: true }).click();
    await expect(status(phone)).toHaveText('Up to date');
  }
  return {
    cloud,
    contexts,
    pc,
    phone,
    unavailable,
    close: () => Promise.all(contexts.map((c) => c.close())),
  };
}
const open = async (page: Page) => {
  await page.goto('/practice?session=shared');
  await expect(page.locator('[data-practice-answer]')).toBeVisible();
};
const answers = (page: Page, count: number) =>
  test.step(`answer ${count}`, async () => {
    for (let i = 0; i < count; i++) {
      const position = await page.locator('.exercise-count').textContent();
      const at = Number(position!.split('/')[0]) - 1;
      await page.locator('[data-practice-answer]').fill(`meaning ${at}`);
      await page.getByRole('button', { name: /^Check answer/ }).click();
      await page.getByRole('button', { name: /^Continue/ }).click();
      if (at < 9) await expect(page.locator('.exercise-count')).toHaveText(`${at + 2} / 10`);
    }
  });
const inCloud = (cloud: Cloud) =>
  cloud.remote!.snapshot.sessions.find((s) => s.id === 'shared') as Session;
/** The window was behind others for a while and is in front again. */
const comeBack = async (page: Page) => {
  await page.waitForTimeout(3200);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
};
const saved = (page: Page) => readTable<Attempt>(page, 'attempts');

test('an old question on the desktop never takes an answer after the phone went on', async ({
  browser,
}) => {
  const { cloud, pc, phone, unavailable, close } = await devices(browser);
  try {
    test.skip(unavailable, 'Requires the documented synthetic Supabase build configuration.');
    await open(pc);
    await expect(pc.locator('.exercise-count')).toHaveText('4 / 10');
    await open(phone);
    await answers(phone, 4);
    await expect.poll(() => inCloud(cloud).index, { timeout: 15_000 }).toBe(7);

    // The desktop comes back and answers what it still shows while the check is on its way.
    let release!: () => void;
    cloud.hold = new Promise<void>((resolve) => (release = resolve));
    await comeBack(pc);
    await pc.locator('[data-practice-answer]').fill('meaning 3');
    await pc.keyboard.press('Enter');
    await pc.waitForTimeout(300);
    // Held without a word (issue #24).
    await expect(pc.getByText(/other devices/)).toHaveCount(0);
    expect(await saved(pc)).toHaveLength(0);
    release();
    cloud.hold = undefined;
    await expect(pc.locator('.exercise-count')).toHaveText('8 / 10');
    await expect(pc.getByText('This session continued on another device.')).toBeVisible();
    await expect(pc.locator('[data-practice-answer]')).toHaveValue('');
    await expect(pc.locator('.feedback')).toHaveCount(0);
    await expect.poll(async () => (await saved(pc)).length).toBe(4);

    // The other direction: the desktop goes on, the phone was left open.
    await answers(pc, 1);
    await expect.poll(() => inCloud(cloud).index, { timeout: 15_000 }).toBe(8);
    await comeBack(phone);
    await expect(phone.locator('.exercise-count')).toHaveText('9 / 10');
    // Finished there while this one stays open: its results show instead of the old question.
    await answers(phone, 2);
    await expect(phone.getByRole('heading', { name: 'Session results' })).toBeVisible();
    await expect.poll(() => inCloud(cloud).status, { timeout: 15_000 }).toBe('completed');
    await comeBack(pc);
    await expect(pc.getByRole('heading', { name: 'Session results' })).toBeVisible();
    expect(await saved(pc)).toHaveLength(7);
    for (const page of [pc, phone])
      await expect(page.getByText('Synchronization needs a conflict decision.')).toHaveCount(0);
  } finally {
    await close();
  }
});

test('an unreachable account never interrupts study; two real histories stay a decision', async ({
  browser,
}) => {
  const { cloud, contexts, pc, phone, unavailable, close } = await devices(browser);
  try {
    test.skip(unavailable, 'Requires the documented synthetic Supabase build configuration.');
    await open(pc);
    await open(phone);
    cloud.down = true;
    await comeBack(pc);
    // Issue #24: the answer is saved here at once; nothing is asked or announced.
    const asked = pc.getByText(/other devices|Continue on this device/);
    await pc.locator('[data-practice-answer]').fill('meaning 3');
    await pc.keyboard.press('Enter');
    await expect(pc.locator('.feedback')).toBeVisible({ timeout: 3000 });
    await expect.poll(async () => (await saved(pc)).length).toBe(1);
    await expect(asked).toHaveCount(0);
    await comeBack(pc);
    await pc.getByRole('button', { name: /^Continue/ }).click();
    await expect(pc.locator('.exercise-count')).toHaveText('5 / 10', { timeout: 3000 });
    await expect(asked).toHaveCount(0);

    // Offline study on the phone never waits.
    await contexts[1].setOffline(true);
    await comeBack(phone);
    await answers(phone, 2);
    await expect(phone.getByText(/Continue on this device/)).toHaveCount(0);
    cloud.down = false;
    await account(pc);
    await expect.poll(() => inCloud(cloud).index, { timeout: 40_000 }).toBe(4);
    await contexts[1].setOffline(false);
    // Both answered on their own: nothing is chosen or dropped by itself.
    await expect(phone.getByText('Synchronization needs a conflict decision.')).toBeVisible({
      timeout: 30_000,
    });
    expect(await saved(phone)).toHaveLength(2);
    expect(cloud.remote!.snapshot.attempts).toHaveLength(1);
  } finally {
    await close();
  }
});

test('a slow account holds an answer for a moment only, and studying on never waits', async ({
  browser,
}) => {
  const { cloud, pc, unavailable, close } = await devices(browser);
  try {
    test.skip(unavailable, 'Requires the documented synthetic Supabase build configuration.');
    await open(pc);
    let release!: () => void;
    cloud.hold = new Promise<void>((resolve) => (release = resolve));
    // A quiet while on the same page, then an answer: checked in the background.
    await pc.waitForTimeout(16_000);
    await pc.locator('[data-practice-answer]').fill('meaning 3');
    const started = Date.now();
    await pc.keyboard.press('Enter');
    await expect(pc.locator('.feedback')).toBeVisible();
    expect(Date.now() - started).toBeLessThan(1500);
    // Coming back while the account does not answer: the next step goes on within the bound.
    await comeBack(pc);
    await pc.getByRole('button', { name: /^Continue/ }).click();
    await expect(pc.locator('.exercise-count')).toHaveText('5 / 10', { timeout: 4000 });
    await expect(pc.getByText(/other devices/)).toHaveCount(0);
    expect(await saved(pc)).toHaveLength(1);
    // Reconnected: the local answer reaches the account, once.
    release();
    cloud.hold = undefined;
    await expect.poll(() => cloud.remote!.snapshot.attempts.length, { timeout: 45_000 }).toBe(1);
    await expect.poll(() => inCloud(cloud).index, { timeout: 45_000 }).toBe(4);
  } finally {
    await close();
  }
});

test('a device without an account, or without a connection, never waits', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
  await write(page, { words, sessions: [session] });
  await open(page);
  await comeBack(page);
  await answers(page, 2);
  await expect(page.getByText(/other devices/)).toHaveCount(0);
});

test('audio preparation counts other devices and follows data saving on the same question', async ({
  browser,
}) => {
  const { cloud, pc, unavailable, close } = await devices(browser);
  try {
    test.skip(unavailable, 'Requires the documented synthetic Supabase build configuration.');
    cloud.audio = { characters: 80_000, checks: 0 };
    let generated = 0;
    await pc.route('**/functions/v1/japanese-audio', (route) => {
      if (route.request().method() === 'OPTIONS')
        return route.fulfill({
          status: 204,
          headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' },
        });
      generated++;
      return route.fulfill({
        headers: { 'Access-Control-Allow-Origin': '*' },
        contentType: 'audio/mpeg',
        body: Buffer.alloc(64),
      });
    });
    await pc.addInitScript(() => {
      const line = Object.assign(new EventTarget(), { saveData: true, effectiveType: '4g' });
      Object.defineProperty(navigator, 'connection', { configurable: true, value: line });
    });
    const saving = (value: boolean) =>
      pc.evaluate((value) => {
        const line = (navigator as unknown as { connection: EventTarget & { saveData: boolean } })
          .connection;
        line.saveData = value;
        line.dispatchEvent(new Event('change'));
      }, value);
    await open(pc);
    await pc.waitForTimeout(500);
    expect([generated, cloud.audio.checks]).toEqual([0, 0]);
    // The month's share is used up elsewhere: one question to the account, no generation.
    await pc.reload();
    await saving(false);
    await expect.poll(() => generated + cloud.audio!.checks).toBeGreaterThan(0);
    await pc.waitForTimeout(800);
    const early = generated;
    expect(early).toBe(0);
    // A lower total, as another tab reads it later, lets the same question prepare again.
    await pc.evaluate(() => {
      const usage = JSON.parse(localStorage.getItem('kotoba.audioUsage')!);
      localStorage.setItem('kotoba.audioUsage', JSON.stringify({ ...usage, characters: 0 }));
    });
    await saving(true);
    await saving(false);
    await expect.poll(() => generated).toBeGreaterThan(0);
    await expect(pc.locator('.exercise-count')).toHaveText('4 / 10');
  } finally {
    await close();
  }
});
