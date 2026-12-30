import { gunzipSync } from 'node:zlib';
import {
  test as base,
  expect as baseExpect,
  type BrowserContext,
  type Locator,
  type Page,
  type TestInfo,
} from '@playwright/test';
import { patched, type Patch } from '../src/db/patch';
import type { SnapshotRow } from '../src/db/snapshots';
import type { JournalRow } from '../src/db/sessionJournal';
export { expect, chromium } from '@playwright/test';
export type { Page, BrowserContext, TestInfo, Locator } from '@playwright/test';
import {
  defaultConfig,
  plannedCount,
  type Config,
  type Example,
  type Session,
  type Word,
} from '../src/domain/models';
import { exercises as exerciseList } from '../src/practice/exercises';
import { generateQuestions } from '../src/practice/engine';
import { assessmentPreset } from '../src/practice/assessmentPolicy';
/** The tested build's origin: KOTOBA_TEST_PORT lets suites run side by side. */
export const testOrigin = `http://127.0.0.1:${process.env.KOTOBA_TEST_PORT || 4173}`;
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
  // The hero offers the first pack once the collection is installed (v0.16.3).
  await baseExpect(
    page.locator('.learning-hero').getByRole('button', { name: 'Start learning', exact: true }),
  ).toBeEnabled();
}

/**
 * Opens a Settings category the way the layout offers it (v0.16.6): the desktop sidebar, or on
 * narrower screens the category list and its page.
 */
export async function openSettings(page: Page, name: string) {
  const nav = page.getByRole('navigation', { name: 'Settings sections' });
  if (!page.url().includes('/settings')) await page.goto('/settings');
  if (await page.evaluate(() => matchMedia('(max-width: 999px)').matches)) {
    if (!(await nav.getByRole('link').count())) await page.goto('/settings');
    await nav.getByRole('link', { name, exact: true }).click();
    await baseExpect(page.getByRole('heading', { level: 1 })).toHaveText(name);
  } else {
    await nav.getByRole('button', { name, exact: true }).click();
    await baseExpect(nav.getByRole('button', { name, exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  }
}

/** Packs → Import → Kotoba starter content (moved from Data & backups in v0.16.6). */
export async function addStarterContent(page: Page, which: 'starter' | 'context') {
  await page.goto('/packs');
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Import' })
    .getByRole('button', {
      name:
        which === 'starter'
          ? 'Add starter collection · 60 words'
          : 'Add contextual example sentences · 3 sentences',
    })
    .click();
}

/** Phones keep Statistics and Settings behind More in the one-row navigation (v0.17.0). */
export async function openMore(page: Page, name: 'Statistics' | 'Settings') {
  await page.locator('.sidebar').getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('dialog', { name: 'More' }).getByRole('link', { name }).click();
  await baseExpect(page.getByRole('dialog', { name: 'More' })).toHaveCount(0);
}

/** Practice → Quick practice → Start practice (Home's shortcut row was removed in v0.16.3). */
export async function startQuickPractice(page: Page, tap = false) {
  await page.goto('/practice');
  const start = page
    .locator('.practice-overview')
    .getByRole('button', { name: 'Start practice', exact: true });
  await (tap ? start.tap() : start.click());
}

/** Opens Practice → Custom practice with exactly the named exercises selected. */
export async function customPractice(
  page: Page,
  exercises: string[],
  { count = 1, unlimited = false }: { count?: number; unlimited?: boolean } = {},
) {
  await page.goto('/practice?activity=custom');
  const setup = page.getByRole('dialog', { name: 'Custom practice' });
  await restrictExercises(setup, exercises);
  await setup.getByLabel('Choose exercises adaptively').uncheck();
  if (unlimited) await setup.getByLabel('Unlimited session').check();
  else await setup.getByLabel('Question count').fill(String(count));
  return setup;
}

/** Restricts a setup to exactly the named exercises (v0.16.1 Customize exercises). */
export async function restrictExercises(setup: Locator, exercises: string[]) {
  await openExercisePreferences(setup);
  await setup.locator('.setup-exercises input').first().waitFor();
  const checked = setup.locator('.setup-exercises input:checked');
  while (await checked.count()) await checked.first().uncheck();
  for (const name of exercises) await setup.getByLabel(name, { exact: true }).check();
}

/** Opens a setup's Customize exercises disclosure (v0.16.1) when it is closed. */
export async function openExercisePreferences(setup: Locator) {
  const details = setup.locator('.setup-exercises-details');
  if (!(await details.evaluate((node) => (node as HTMLDetailsElement).open)))
    await details.locator('summary').click();
}

/**
 * The written text of a Japanese sentence without its furigana (v0.14.9) or its controls, for
 * comparing a shown sentence with the authored one.
 */
export function writtenText(locator: Locator) {
  return locator.evaluate((node) => {
    const copy = node.cloneNode(true) as HTMLElement;
    copy.querySelectorAll('rt, button').forEach((child) => child.remove());
    return copy.textContent ?? '';
  });
}

/** Accepts the themed confirmation (A10) with its action button and waits until it closes. */
export async function confirmDialog(page: Page, action?: string | RegExp) {
  const dialog = page.locator('.confirm-dialog');
  await baseExpect(dialog).toBeVisible();
  const buttons = dialog.locator('.dialog-actions > .btn');
  await (action ? buttons.filter({ hasText: action }) : buttons.last()).click();
  await baseExpect(dialog).toHaveCount(0);
}

/** The JSON inside a downloaded backup, which is compressed since v0.18.0. */
export const backupJson = <T = unknown>(bytes: Buffer) =>
  JSON.parse(gunzipSync(bytes).toString('utf8')) as T;

type StoredRow = Record<string, unknown>;
type Live = { id: string; n: number; session: Patch | null; expected?: Patch | null };
/**
 * Reads a whole IndexedDB table from the synthetic profile. An active session and its Undo record
 * are stored in parts (`src/db/sessionJournal.ts`); they are put together here as the app reads
 * them, but from what is really stored.
 */
export async function readTable<T>(page: Page, table: string): Promise<T[]> {
  const parted = table === 'sessions' || table === 'undoCheckpoints';
  const { rows, journal, entries } = await page.evaluate(
    ({ table, parted }) =>
      new Promise<{ rows: StoredRow[]; journal: JournalRow[]; entries: SnapshotRow[] }>(
        (resolve, reject) => {
          const open = indexedDB.open('kotoba');
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const database = open.result;
            const parts = ['sessionJournal', 'sessionSnapshots'].filter(
              (name) => parted && database.objectStoreNames.contains(name),
            );
            const tx = database.transaction([table, ...parts]);
            const request = tx.objectStore(table).getAll();
            const [journal, entries] = parts.map((name) => tx.objectStore(name).getAll());
            tx.oncomplete = () => {
              database.close();
              resolve({
                rows: request.result,
                journal: journal?.result ?? [],
                entries: entries?.result ?? [],
              });
            };
            tx.onerror = () => reject(tx.error);
          };
        },
      ),
    { table, parted },
  );
  const at = <V>(id: string, n: number) =>
    journal
      .filter((row) => row.id === id && row.n <= n)
      .reduce<unknown>((value, row) => row.base ?? patched(value, row.patch), undefined) as V;
  const values = new Map(entries.map(({ key, value }) => [key, value]));
  const entry = (value: unknown) => structuredClone(values.get((value as { $: string }).$));
  return rows.map((row) => {
    if (row.packed) {
      const { packed: _packed, ...session } = row as StoredRow & {
        questions: { targets: unknown[]; example?: unknown }[];
      };
      return {
        ...session,
        questions: session.questions.map((question) => ({
          ...question,
          targets: question.targets.map(entry),
          ...(question.example ? { example: entry(question.example) } : {}),
        })),
      };
    }
    if (row.journal) return at(row.id as string, (row.journal as { n: number }).n);
    const { live, journey, ...rest } = row as StoredRow & {
      live?: Live;
      journey?: { id: string; before: Patch | null; expected?: Patch | null };
    };
    return {
      ...rest,
      ...(live && {
        session: patched(at(live.id, live.n), live.session ?? undefined),
        expectedSession: patched(at(live.id, live.n), live.expected ?? undefined),
      }),
      ...(journey && {
        learning: patched(at(journey.id, 0), journey.before ?? undefined),
        ...(journey.expected !== undefined && {
          expectedLearning: patched(at(journey.id, 0), journey.expected ?? undefined),
        }),
      }),
    };
  }) as T[];
}

/**
 * Opens an unofficial Practice exam saved by an earlier version. The Practice "Exam" activity was
 * removed in v0.15.0 (PA-17), but a saved one keeps resuming and its results stay readable, so
 * these journeys seed one with the removed setup's configuration and open it.
 */
export async function seedPracticeExam(
  page: Page,
  exercises: string[],
  {
    count = 1,
    feedback = 'deferred',
    id = 'practice-exam',
    seed = 7,
  }: { count?: number; feedback?: 'deferred' | 'immediate'; id?: string; seed?: number } = {},
) {
  await page.goto('/');
  await page.getByRole('heading', { name: 'Home', exact: true }).waitFor();
  const { words, examples } = await page.evaluate(
    () =>
      new Promise<{ words: Word[]; examples: Example[] }>((resolve, reject) => {
        const open = indexedDB.open('kotoba');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction(['words', 'examples'], 'readonly');
          const words = tx.objectStore('words').getAll();
          const examples = tx.objectStore('examples').getAll();
          tx.oncomplete = () => {
            db.close();
            resolve({ words: words.result, examples: examples.result });
          };
        };
      }),
  );
  const ids = exercises.map((name) => exerciseList.find((e) => e.name === name)!.id);
  const config: Config = {
    ...assessmentPreset({ ...defaultConfig, packIds: [] }, 'balanced'),
    exercises: ids,
    count,
    feedbackMode: feedback,
  };
  const active = words.filter((word) => !word.archived);
  const questions = generateQuestions(active, config, seed, undefined, { examples });
  const session: Session = {
    id,
    config,
    seed,
    startedAt: new Date().toISOString(),
    status: 'active',
    index: 0,
    resolved: [],
    hintedQuestionIds: [],
    questions,
    planned: plannedCount(questions),
  };
  await page.evaluate(
    (session) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('kotoba');
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction(['sessions'], 'readwrite');
          tx.objectStore('sessions').put(session);
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    session,
  );
  await page.goto(`/practice?session=${session.id}`);
  return session;
}

/** Captures the same open dialog at the representative phone and desktop layouts. */
export async function captureDialog(
  page: Page,
  name: string | RegExp,
  slug: string,
  info: TestInfo,
) {
  const dialog = page.getByRole('dialog', { name });
  await baseExpect(dialog).toBeVisible();
  await page.mouse.move(0, 0);
  const viewport = page.viewportSize()!;
  const theme = await page.locator('html').getAttribute('data-theme');
  try {
    for (const [layout, color, width, height] of [
      ['phone', 'dark', 390, 844],
      ['phone', 'light', 390, 844],
      ['desktop', 'dark', 1440, 1000],
      ['desktop', 'light', 1440, 1000],
    ] as const) {
      await page.setViewportSize({ width, height });
      await page.evaluate((color) => (document.documentElement.dataset.theme = color), color);
      await dialog.screenshot({
        animations: 'disabled',
        path: info.outputPath(`${layout}-${color}-dialog-${slug}.png`),
      });
      const bounds = (await dialog.boundingBox())!;
      baseExpect(bounds.x).toBeGreaterThanOrEqual(0);
      baseExpect(bounds.y).toBeGreaterThanOrEqual(0);
      baseExpect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
      baseExpect(bounds.y + bounds.height).toBeLessThanOrEqual(height);
      baseExpect(
        await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(1);
    }
  } finally {
    await page.setViewportSize(viewport);
    await page.evaluate((theme) => {
      if (theme === null) delete document.documentElement.dataset.theme;
      else document.documentElement.dataset.theme = theme;
    }, theme);
  }
}

/** Opens a pack's Pack settings dialog (v0.16.1, formerly Learning preferences). */
export async function openPackSettings(page: Page, packId: string) {
  await page.goto(`/packs/${packId}/overview?preferences=1`);
  return page.getByRole('dialog', { name: 'Pack settings' });
}

/** Chooses a Learning focus or Practice style option, opening Advanced preferences if needed. */
export async function choosePackOption(dialog: Locator, option: string) {
  const radio = dialog.getByRole('radio', { name: new RegExp(`^${option} `) });
  if (!(await radio.isVisible())) await dialog.getByText('Advanced preferences').click();
  await radio.check();
}

/** The Words per group control (v0.16.1): preset buttons, the selected one pressed. */
export function wordsPerGroup(dialog: Locator, size: number) {
  return dialog
    .getByRole('group', { name: 'Words per group' })
    .getByRole('button', { name: String(size), exact: true });
}

/** Opens a full-width settings section (v0.16.1) by its title when it is closed. */
export async function openSection(page: Page, title: string) {
  const section = page
    .locator('details.section-disclosure')
    .filter({ has: page.locator('.section-disclosure-title', { hasText: title }) });
  if (!(await section.evaluate((node) => (node as HTMLDetailsElement).open)))
    await section.locator('summary').click();
}

/** Word editor (v0.16.7): fill Japanese, Reading and add English meanings as chips. */
export async function fillWord(
  editor: Locator,
  japanese: string,
  reading: string,
  meanings: string[],
) {
  await editor.getByLabel('Japanese', { exact: true }).fill(japanese);
  await editor.getByLabel('Reading', { exact: true }).fill(reading);
  for (const meaning of meanings) await addChip(editor, 'meaning', meaning);
}

/** Add a value to one of the editor's chip lists with its + control and Enter. */
export async function addChip(
  editor: Locator,
  list: 'meaning' | 'accepted answer' | 'variant' | 'reading' | 'wrong choice',
  value: string,
) {
  const label = {
    meaning: 'New meaning',
    'accepted answer': 'Accepted answer',
    variant: 'Accepted Japanese variant',
    reading: 'Alternate reading',
    'wrong choice': 'Wrong choice',
  }[list];
  const input = editor.getByRole('textbox', { name: label, exact: true });
  if (!(await input.isVisible()))
    await editor.getByRole('button', { name: `Add ${list}`, exact: true }).click();
  await input.fill(value);
  await input.press('Enter');
}

/** The values of a chip list, in order. */
export function chips(editor: Locator, label: string) {
  return editor.getByRole('list', { name: label, exact: true }).locator('.chip-label');
}

/**
 * Archives every word but one, so the library has no clearly different word for automatic
 * sentence choices (v0.17.1) and the editors guide to the learner's own wrong choice.
 */
export async function archiveOthers(page: Page, keep: string) {
  await page.evaluate(
    (keep) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('kotoba');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const tx = open.result.transaction('words', 'readwrite');
          const store = tx.objectStore('words');
          const all = store.getAll();
          all.onsuccess = () => {
            for (const word of all.result)
              if (word.id !== keep) store.put({ ...word, archived: true });
          };
          tx.oncomplete = () => {
            open.result.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    keep,
  );
}

/** WCAG contrast of an element's text on the surface behind it: its own background or the nearest. */
export const badgeContrast = (badge: Locator) =>
  badge.evaluate((node) => {
    const { color } = getComputedStyle(node);
    let surface: Element | null = node;
    const filled = (element: Element) =>
      !/^rgba\(.*, 0\)$|^transparent$/.test(getComputedStyle(element).backgroundColor);
    while (surface && !filled(surface)) surface = surface.parentElement;
    const { backgroundColor } = getComputedStyle(surface ?? document.body);
    const luminance = (value: string) => {
      // Computed color-mix(in srgb, …) uses color(srgb 0…1), unlike rgb(0…255).
      const scale = value.startsWith('color(srgb ') ? 1 : 255;
      const [r, g, b] = value
        .match(/[\d.]+/g)!
        .slice(0, 3)
        .map((n) => Number(n) / scale)
        .map((n) => (n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const [low, high] = [luminance(color), luminance(backgroundColor)].sort((a, b) => a - b);
    return (high + 0.05) / (low + 0.05);
  });
