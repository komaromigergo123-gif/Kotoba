import {
  test as base,
  expect as baseExpect,
  type BrowserContext,
  type Page,
} from '@playwright/test';
export { expect, chromium } from '@playwright/test';
export type { Page, BrowserContext, TestInfo, Locator } from '@playwright/test';
export async function mockAudio(context: BrowserContext) {
  await context.route('**/functions/v1/japanese-audio', (route) =>
    route.fulfill({ status: 503, body: 'Mocked audio unavailable' }),
  );
  await context.addInitScript(() => {
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: {
        getVoices: () => [],
        speak: () => {},
        cancel: () => {},
        pause: () => {},
        resume: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
      },
    });
    HTMLMediaElement.prototype.play = async function () {};
    HTMLMediaElement.prototype.pause = function () {};
  });
}
export const test = base.extend({
  context: async ({ context }, use) => {
    await mockAudio(context);
    await use(context);
  },
});

/** Adds the explicit optional starter collection in a fresh synthetic profile. */
export async function addStarter(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Add starter collection', exact: true }).click();
  await baseExpect(
    page
      .locator('.activity-card')
      .filter({ hasText: 'Quick practice' })
      .getByRole('button', { name: /Start practice|Open Practice/ }),
  ).toBeEnabled();
}

/** Opens Practice → Custom practice with exactly the named exercises selected. */
export async function customPractice(
  page: Page,
  exercises: string[],
  { count = 1, unlimited = false }: { count?: number; unlimited?: boolean } = {},
) {
  await page.goto('/practice?activity=custom');
  const setup = page.getByRole('dialog', { name: 'Custom practice' });
  await setup.getByLabel('Choose exercises adaptively').uncheck();
  await setup.locator('.setup-exercises input').first().waitFor();
  const checked = setup.locator('.setup-exercises input:checked');
  while (await checked.count()) await checked.first().uncheck();
  for (const name of exercises) await setup.getByLabel(name, { exact: true }).check();
  if (unlimited) await setup.getByLabel('Unlimited session').check();
  else await setup.getByLabel('Question count').fill(String(count));
  return setup;
}

/** Accepts the themed confirmation (A10) with its action button and waits until it closes. */
export async function confirmDialog(page: Page, action?: string | RegExp) {
  const dialog = page.locator('.confirm-dialog');
  await baseExpect(dialog).toBeVisible();
  const buttons = dialog.locator('.dialog-actions > .btn');
  await (action ? buttons.filter({ hasText: action }) : buttons.last()).click();
  await baseExpect(dialog).toHaveCount(0);
}

/** Reads a whole IndexedDB table from the synthetic profile. */
export async function readTable<T>(page: Page, table: string): Promise<T[]> {
  return page.evaluate(
    (name) =>
      new Promise<T[]>((resolve, reject) => {
        const open = indexedDB.open('kotoba');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const request = open.result.transaction(name).objectStore(name).getAll();
          request.onsuccess = () => {
            open.result.close();
            resolve(request.result as T[]);
          };
          request.onerror = () => reject(request.error);
        };
      }),
    table,
  );
}

/** Opens Practice → Exam with exactly the named exercises and the chosen feedback timing. */
export async function examSetup(
  page: Page,
  exercises: string[],
  {
    count = 1,
    feedback = 'deferred',
  }: { count?: number; feedback?: 'deferred' | 'immediate' } = {},
) {
  await page.goto('/practice?activity=exam');
  const setup = page.getByRole('dialog', { name: 'Exam' });
  await setup.locator('.setup-exercises input').first().waitFor();
  const checked = setup.locator('.setup-exercises input:checked');
  while (await checked.count()) await checked.first().uncheck();
  for (const name of exercises) await setup.getByLabel(name, { exact: true }).check();
  await setup.getByLabel('Question count').fill(String(count));
  await setup.getByLabel('Answer feedback').selectOption(feedback);
  return setup;
}
