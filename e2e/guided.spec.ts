import { characters } from '../src/domain/characters';
import {
  choosePackOption,
  chromium,
  confirmDialog,
  expect,
  mockAudio,
  openPackSettings,
  test,
  wordsPerGroup,
  type Page,
  testOrigin,
} from './fixtures';
import { readFile } from 'node:fs/promises';
import {
  independent,
  plannedCount,
  scoredTargets,
  type Attempt,
  type Session,
  type Settings,
  type Word,
} from '../src/domain/models';
import type { PackLearning } from '../src/guided/models';
import { guidedFixture } from '../src/guided/fixture';
import { groupPreparation, NEXT_GROUP_THRESHOLD } from '../src/guided/progression';
import { packPreparation } from '../src/progression/policy';

async function rows<T>(page: Page, table: string): Promise<T[]> {
  return page.evaluate(
    (table) =>
      new Promise<T[]>((resolve, reject) => {
        const open = indexedDB.open('kotoba');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const database = open.result;
          const tx = database.transaction(table);
          const request = tx.objectStore(table).getAll();
          request.onsuccess = () => resolve(request.result);
          tx.oncomplete = () => database.close();
          tx.onerror = () => reject(tx.error);
        };
      }),
    table,
  );
}
async function put(page: Page, table: string, value: unknown) {
  await page.evaluate(
    ({ table, value }) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('kotoba');
        open.onsuccess = () => {
          const database = open.result,
            tx = database.transaction(table, 'readwrite');
          tx.objectStore(table).put(value);
          tx.oncomplete = () => {
            database.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
        open.onerror = () => reject(open.error);
      }),
    { table, value },
  );
}
async function seed(page: Page, size = 50, evidence = true) {
  const fixture = guidedFixture(size, evidence);
  await page.goto('/');
  await page.getByRole('button', { name: 'Add starter collection', exact: true }).waitFor();
  await page.evaluate(
    (fixture) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('kotoba');
        open.onsuccess = () => {
          const database = open.result;
          const tx = database.transaction(
            ['words', 'packs', 'sessions', 'attempts', 'settings', 'examples'],
            'readwrite',
          );
          for (const key of ['words', 'packs', 'sessions', 'attempts', 'examples'] as const)
            for (const row of fixture[key]) tx.objectStore(key).put(row);
          tx.objectStore('settings').put(fixture.settings);
          tx.oncomplete = () => {
            database.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
        open.onerror = () => reject(open.error);
      }),
    fixture,
  );
  await page.goto('/packs/folders');
  return fixture;
}
const journey = async (page: Page) =>
  (await rows<PackLearning>(page, 'packLearning')).find((l) => l.packId === 'guided-pack')!;
const active = async (page: Page) =>
  (await rows<Session>(page, 'sessions')).find(
    (s) => s.status === 'active' && s.guided?.packId === 'guided-pack',
  );
async function blur(page: Page) {
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
}
async function discover(page: Page) {
  let count = 0;
  while ((await journey(page)).groups.at(-1)!.phase === 'discover') {
    const group = (await journey(page)).groups.at(-1)!;
    const id = group.wordIds.find((id) => !group.introduced[id]);
    if (!id) break;
    await expect(page.getByRole('button', { name: 'Continue', exact: true })).toBeVisible();
    await expect(page.locator('.question-area ruby')).toHaveCount(0);
    await blur(page);
    await page.keyboard.press('Space');
    if (group.wordIds.filter((wordId) => !group.introduced[wordId]).length === 1) {
      // v0.14.5: the final word keeps the ordinary ratings and a quiet note.
      const unfamiliar = page.getByRole('button', { name: /^Unfamiliar/ });
      await expect(unfamiliar).toBeVisible();
      await expect(page.getByText('Practice begins after this word.')).toBeVisible();
      if (count % 2 === 0) await page.keyboard.press('1');
      else await unfamiliar.click();
    } else {
      await page.getByRole('button', { name: /Unfamiliar/ }).waitFor();
      // v0.16.5: introductions offer Unfamiliar and Already familiar only; Partially familiar
      // recorded the same studied value as Unfamiliar, which keeps these journeys' evidence.
      await page.keyboard.press('1');
    }
    await expect.poll(async () => !!(await journey(page)).groups.at(-1)!.introduced[id]).toBe(true);
    count++;
  }
  return count;
}
async function phase(
  page: Page,
  expected: 'practice' | 'difficult',
  failFirst = false,
  stopAfter?: number,
) {
  await expect.poll(async () => (await active(page))?.guided?.phase).toBe(expected);
  await expect(page.getByText('Review words in this group', { exact: true })).toHaveCount(0);
  let count = 0;
  while ((await active(page))?.guided?.phase === expected) {
    // Read the session only once the page shows it: keys pressed during a lazy route's
    // loading fallback are lost, and a session invalidated by an out-of-band edit stays
    // active in storage until the page reconciles it (it is never rendered).
    await expect(page.locator('.question-area').first()).toBeVisible();
    const s = await active(page);
    if (s?.guided?.phase !== expected) break;
    const q = s.questions[s.index];
    const introduced = new Set(
      Object.keys(
        (await journey(page)).groups.reduce((all, g) => ({ ...all, ...g.introduced }), {}),
      ),
    );
    expect(q.targets.every((w) => introduced.has(w.id))).toBe(true);
    expect(q.choices.every((c) => introduced.has(c.id.replace(/^word:/, '')))).toBe(true);
    expect(q.exercise).not.toBe('matching');
    if (s.feedback) await page.getByRole('button', { name: 'Continue', exact: true }).click();
    else if (q.exercise === 'mental') {
      await expect(page.getByRole('button', { name: /Check answer/ })).toBeVisible();
      await blur(page);
      await page.keyboard.press('Enter');
      await page.getByRole('button', { name: /Knew it/ }).waitFor();
      // Flashcards have no partial key since v0.16.6: a failed first answer is Did not know.
      await page.keyboard.press(failFirst && count === 0 ? '1' : '3');
    } else if (q.exercise === 'word-building') {
      const tiles = [...q.tiles!];
      const choices = page.locator('.word-building-tiles button');
      if (failFirst && count === 0) {
        await choices.nth(tiles.findIndex((tile) => !q.expected.includes(tile))).click();
      } else {
        for (const part of characters(q.expected[0])) {
          const index = tiles.indexOf(part);
          await choices.nth(index).click();
          tiles[index] = '';
        }
      }
      await page.getByRole('button', { name: 'Check answer', exact: true }).click();
      await page.getByRole('button', { name: 'Continue', exact: true }).click();
    } else if (q.choices.length) {
      await page
        .locator('.question-area')
        .getByRole('button')
        .filter({ hasText: q.choices.find((c) => c.id === q.targets[0].id)!.label })
        .click();
      await page.getByRole('button', { name: 'Continue', exact: true }).click();
    } else {
      await page
        .getByLabel('Your answer', { exact: true })
        .fill(failFirst && count === 0 ? 'wrong synthetic response' : q.expected[0]);
      await page.getByLabel('Your answer', { exact: true }).press('Enter');
      await page.getByRole('button', { name: 'Continue', exact: true }).click();
    }
    await expect
      .poll(async () => {
        const next = await active(page);
        return next?.questions[next.index]?.id;
      })
      .not.toBe(q.id);
    expect(count++).toBeLessThan(50);
    if (stopAfter && count >= stopAfter) return count;
  }
  return count;
}

/** Waits until guided-pack's Pack settings are stored, before navigating away (v0.16.1). */
async function savedPreferences(page: Page, expected: Partial<PackLearning['preferences']>) {
  await expect
    .poll(
      async () =>
        (await rows<PackLearning>(page, 'packLearning')).find((l) => l.packId === 'guided-pack')
          ?.preferences,
    )
    .toMatchObject(expected);
}

test('complete mixed-evidence 50-word guided journey with earlier review and new imports', async ({
  page,
}, info) => {
  test.setTimeout(240000);
  const errors: string[] = [],
    external: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.context().route('**/*', (route) => {
    if (new URL(route.request().url()).hostname === '127.0.0.1') return route.continue();
    external.push(route.request().url());
    return route.abort();
  });
  const f = await seed(page);
  const card = page
    .locator('.pack-card')
    .filter({ has: page.getByRole('heading', { name: 'Synthetic 50-word pack', exact: true }) });
  await card.getByRole('button', { name: 'Start learning', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Group 1', exact: true })).toBeVisible();
  const firstGroup = (await journey(page)).groups[0];
  expect(firstGroup.wordIds).toEqual(f.words.slice(0, 10).map((w) => w.id));
  const introduced = Object.keys(firstGroup.introduced).length;
  const introductionProgress = page.getByRole('progressbar', {
    name: 'Vocabulary introduction progress',
  });
  await expect(page.locator('.exercise-count')).toHaveText(`${introduced + 1} / 10`);
  await expect(introductionProgress).toHaveAttribute('value', String(introduced + 1));
  // Before reveal and after reveal must both survive a full reload.
  await page.reload();
  await page.getByRole('button', { name: 'Continue', exact: true }).waitFor();
  await expect(page.locator('.question-area')).not.toContainText('water');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByText('I drink water.', { exact: true })).toBeVisible();
  await expect(introductionProgress).toHaveAttribute('value', String(introduced + 1));
  await page.reload();
  await page.getByRole('button', { name: /Unfamiliar/ }).click();
  await expect(page.locator('.exercise-count')).toHaveText(`${introduced + 2} / 10`);
  await expect(introductionProgress).toHaveAttribute('value', String(introduced + 2));
  const steps = page.getByRole('list', { name: 'Group learning steps' });
  await expect(steps.locator('[aria-current=step]')).toHaveText('Introduction');
  expect(await discover(page)).toBe(7);
  await expect(steps.locator('[aria-current=step]')).toHaveText('Practice');
  await expect(steps.locator('.step-complete')).toContainText('Introduction');
  const before = (await active(page))!;
  await page.reload();
  expect((await active(page))!.id).toBe(before.id);
  await expect(page.locator('.exercise-count')).toHaveText(`1 / ${plannedCount(before.questions)}`);
  await phase(page, 'practice');
  await expect(page.getByRole('heading', { name: 'Session results', exact: true })).toBeVisible();
  await expect(steps).toHaveCount(0);
  expect(await active(page)).toBeUndefined();
  await page.screenshot({ path: info.outputPath('guided-results-desktop.png'), fullPage: true });
  for (let group = 2; group <= 5; group++) {
    // Restore earned access to test the full journey without drilling every group to 40%.
    const learning = await journey(page);
    learning.groups.at(-1)!.nextGroupUnlocked = true;
    if (group === 2) {
      expect(learning.preferences.includePrevious).toBe(false);
      // Exercise the existing cumulative option across all subsequent groups.
      learning.preferences.includePrevious = true;
    }
    await put(page, 'packLearning', learning);
    await page.reload();
    await page.getByRole('button', { name: 'Learn new words', exact: true }).click();
    expect(await discover(page)).toBe(10);
    await expect.poll(async () => (await active(page))?.guided?.phase).toBe('practice');
    const session = (await active(page))!;
    const earlierIds = new Set(f.words.slice(0, (group - 1) * 10).map((w) => w.id));
    const earlier = session.questions.filter((q) => earlierIds.has(q.targets[0].id));
    expect(earlier.length).toBeGreaterThan(0);
    expect(earlier.length / session.questions.length).toBeLessThanOrEqual(0.26);
    await phase(page, 'practice');
    await expect(page.getByRole('heading', { name: 'Session results', exact: true })).toBeVisible();
    const wordProgress = page.locator('.word-progress-row');
    const practiced = (await rows<Attempt>(page, 'attempts')).filter(
      (a) => a.sessionId === session.id && !a.preparationSupport,
    );
    const reviewed = practiced.filter((a) => earlierIds.has(a.vocabularyId));
    expect(reviewed.length).toBeGreaterThan(0);
    for (const id of new Set(reviewed.map((a) => a.vocabularyId))) {
      const word = f.words.find((w) => w.id === id)!;
      await expect(
        wordProgress.filter({ has: page.getByText(word.japanese, { exact: true }) }),
      ).toHaveCount(1);
    }
  }
  expect((await journey(page)).groups).toHaveLength(5);
  await page.getByRole('button', { name: 'Return to pack', exact: true }).click();
  await card.getByRole('button', { name: 'Practice', exact: true }).waitFor();
  expect((await rows<Settings>(page, 'settings'))[0]).toEqual(f.settings);
  expect(
    (await rows<Attempt>(page, 'attempts')).filter((a) => a.id.startsWith('guided-evidence-')),
  ).toHaveLength(2);
  await put(page, 'words', {
    ...f.words[0],
    id: 'added-to-completed-pack',
    familiarity: undefined,
  });
  await page.reload();
  const completed = await journey(page);
  completed.groups.at(-1)!.nextGroupUnlocked = true;
  await put(page, 'packLearning', completed);
  await page.reload();
  await card.getByRole('button', { name: 'Learn new words', exact: true }).click();
  expect((await journey(page)).groups.at(-1)!.wordIds).toEqual(['added-to-completed-pack']);
  expect(errors).toEqual([]);
  expect(external).toEqual([]);
});

for (const size of [1, 5, 13, 220])
  test(`${size}-word pack: mental discovery, mobile layout and stable groups`, async ({
    page,
  }, info) => {
    test.setTimeout(120000);
    await seed(page, size, false);
    await page.setViewportSize({ width: 390, height: 844 });
    const card = page.locator('.pack-card').filter({
      has: page.getByRole('heading', { name: `Synthetic ${size}-word pack`, exact: true }),
    });
    // v0.16.0 (PD-07): pack learning preferences open from the pack's Manage pack.
    const preferences = await openPackSettings(page, 'guided-pack');
    await choosePackOption(preferences, 'Flashcards only');
    await choosePackOption(preferences, 'Comprehension');
    await savedPreferences(page, { retrieval: 'mental', objective: 'comprehension' });
    await page.keyboard.press('Escape');
    await page.goto('/packs/folders');
    await card.getByRole('button', { name: 'Start learning', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Continue', exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(
      false,
    );
    await page.screenshot({ path: info.outputPath('guided-discovery-mobile.png'), fullPage: true });
    expect(await discover(page)).toBe(Math.min(10, size));
    await phase(page, 'practice');
    await expect(page.getByRole('heading', { name: 'Session results' })).toBeVisible();
    expect(await active(page)).toBeUndefined();
    if (size > 10) {
      await expect(page.getByRole('button', { name: 'Practice', exact: true })).toBeVisible();
      const learning = await journey(page);
      learning.groups[0].nextGroupUnlocked = true;
      await put(page, 'packLearning', learning);
      await page.reload();
      await page.getByRole('button', { name: 'Learn new words', exact: true }).click();
      expect((await journey(page)).groups[1].wordIds).toHaveLength(Math.min(10, size - 10));
      if (size === 220) {
        await page.getByRole('button', { name: 'Finish session', exact: true }).click();
        await confirmDialog(page);
        await card.getByRole('button', { name: 'Resume introduction', exact: true }).click();
        expect((await journey(page)).groups).toHaveLength(2);
        expect((await journey(page)).groups[1].wordIds).toEqual(
          guidedFixture(220, false)
            .words.slice(10, 20)
            .map((w) => w.id),
        );
      }
    } else {
      await page.getByRole('button', { name: 'Return to pack', exact: true }).click();
      await card.getByRole('button', { name: 'Practice', exact: true }).waitFor();
      // Ordinary custom practice coexists with the completed journey and keeps saved defaults.
      // v0.16.0 (PD-05): Manage pack holds management only; a pack-scoped Custom practice
      // link still opens the setup with that pack selected.
      await page.goto('/practice?pack=guided-pack');
      await expect(page.getByRole('dialog', { name: 'Custom practice' })).toBeVisible();
      await expect(
        page.getByRole('checkbox', { name: `Synthetic ${size}-word pack`, exact: true }),
      ).toBeChecked();
      expect((await rows<Settings>(page, 'settings'))[0].config.exercises).toEqual(['matching']);
    }
  });

test('browser restart retains introduction and saved corrective feedback in an isolated persistent profile', async ({
  launchOptions,
  channel,
}, info) => {
  test.setTimeout(120000);
  const profile = info.outputPath('isolated-guided-profile');
  let context = await chromium.launchPersistentContext(profile, {
    ...launchOptions,
    channel,
    headless: true,
    baseURL: testOrigin,
  });
  try {
    await mockAudio(context);
    let page = await context.newPage();
    await seed(page, 13, false);
    const preferences = await openPackSettings(page, 'guided-pack');
    await choosePackOption(preferences, 'Without flashcards');
    await choosePackOption(preferences, 'Comprehension');
    await savedPreferences(page, { retrieval: 'typed', objective: 'comprehension' });
    await page.goto('/packs/folders');
    await page
      .locator('.pack-card')
      .filter({ has: page.getByRole('heading', { name: 'Synthetic 13-word pack', exact: true }) })
      .getByRole('button', { name: 'Start learning', exact: true })
      .click();
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    const saved = await journey(page);
    await context.close();
    context = await chromium.launchPersistentContext(profile, {
      ...launchOptions,
      channel,
      headless: true,
      baseURL: testOrigin,
    });
    await mockAudio(context);
    page = await context.newPage();
    await page.goto('/packs/guided-pack/learn');
    await page.getByRole('button', { name: /Unfamiliar/ }).waitFor();
    expect(await journey(page)).toEqual(saved);
    await page.getByRole('button', { name: /Unfamiliar/ }).click();
    await discover(page);
    await expect.poll(async () => (await active(page))?.guided?.phase).toBe('practice');
    let s = (await active(page))!,
      q = s.questions[s.index];
    if (q.choices.length)
      await page
        .locator('.question-area')
        .getByRole('button')
        .filter({ hasText: q.choices.find((c) => c.id !== q.targets[0].id)!.label })
        .click();
    else {
      await page.getByLabel('Your answer').fill('wrong');
      await page.getByLabel('Your answer').press('Enter');
    }
    await page.getByRole('button', { name: 'Continue', exact: true }).waitFor();
    s = (await active(page))!;
    expect(s.feedback?.result).toBe('incorrect');
    await page.reload();
    expect(await active(page)).toEqual(s);
    await context.close();
    context = await chromium.launchPersistentContext(profile, {
      ...launchOptions,
      channel,
      headless: true,
      baseURL: testOrigin,
    });
    await mockAudio(context);
    page = await context.newPage();
    await page.goto('/packs/guided-pack/learn');
    await page.getByRole('button', { name: 'Continue', exact: true }).waitFor();
    expect(await active(page)).toEqual(s);
    await phase(page, 'practice');
    await page.getByRole('heading', { name: 'Session results', exact: true }).waitFor();
  } finally {
    await context.close();
  }
});

test('guided backup restore, archive/restore, membership edits and permanent deletion preserve actual history', async ({
  page,
}) => {
  test.setTimeout(120000);
  const f = await seed(page, 13, false);
  await page
    .locator('.pack-card')
    .filter({ has: page.getByRole('heading', { name: 'Synthetic 13-word pack', exact: true }) })
    .getByRole('button', { name: 'Start learning', exact: true })
    .click();
  await discover(page);
  await expect.poll(async () => (await active(page))?.guided?.phase).toBe('practice');
  const original = (await active(page))!;
  await page.getByRole('link', { name: 'Vocabulary', exact: true }).click();
  // Navigating away preserves an active guided session rather than abandoning it.
  expect((await active(page))!.id).toBe(original.id);
  await page.getByLabel('Search vocabulary').fill('water');
  await page.getByRole('button', { name: 'Archive 水', exact: true }).click();
  await confirmDialog(page);
  // Wait for the archive transaction before navigating (R07).
  await expect
    .poll(
      async () => (await rows<Word>(page, 'words')).find((w) => w.id === f.words[0].id)?.archived,
    )
    .toBe(true);
  await page.goto('/packs/guided-pack/learn');
  await expect(page.locator('.question-area')).toBeVisible();
  // v0.17.0 (33A, 34A): the archived word leaves the running session, which keeps its other
  // questions instead of being replaced.
  const kept = (await active(page))!;
  expect(kept.id).toBe(original.id);
  expect(kept.questions.map((q) => q.id)).toEqual(
    original.questions.filter((q) => q.targets[0].id !== f.words[0].id).map((q) => q.id),
  );
  await page.getByRole('link', { name: 'Vocabulary', exact: true }).click();
  await page.getByRole('button', { name: 'Show archived', exact: true }).click();
  await page.getByLabel('Search vocabulary').fill('water');
  await page.getByRole('button', { name: 'Restore 水', exact: true }).click();
  await confirmDialog(page);
  // A membership edit uses the same stable ID; underlying attempts are not copied.
  await put(page, 'words', { ...f.words[1], packIds: [] });
  await page.goto('/packs/guided-pack/learn');
  await phase(page, 'practice');
  await expect(page.getByRole('heading', { name: 'Session results' })).toBeVisible();
  const history = await rows<Attempt>(page, 'attempts');
  await page.getByRole('link', { name: 'Vocabulary', exact: true }).click();
  await page.getByLabel('Search vocabulary').fill('dog');
  await page.getByRole('button', { name: 'Permanently delete 犬', exact: true }).click();
  await confirmDialog(page);
  expect(await rows<Attempt>(page, 'attempts')).toEqual(history);
  await page.goto('/settings?section=data');
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download backup', exact: true }).click();
  const bytes = await readFile((await (await downloading).path())!);
  const savedJourney = await journey(page);
  await page.getByLabel('Restore backup file').setInputFiles({
    name: 'synthetic-guided-backup.json',
    mimeType: 'application/json',
    buffer: bytes,
  });
  await page.getByRole('button', { name: 'Replace data & restore', exact: true }).click();
  await expect(page.getByText('Backup restored.', { exact: true })).toBeVisible();
  expect(await journey(page)).toEqual(savedJourney);
  expect(await rows<Attempt>(page, 'attempts')).toEqual(history);
  expect((await rows<Word>(page, 'words')).some((w) => w.id === f.words[2].id)).toBe(false);
  await page.goto('/packs/guided-pack/learn');
  savedJourney.groups[0].nextGroupUnlocked = true;
  await put(page, 'packLearning', savedJourney);
  await page.reload();
  await page.getByRole('button', { name: 'Learn new words', exact: true }).click();
  expect(
    (await journey(page)).groups
      .at(-1)!
      .wordIds.every((id) => id !== f.words[1].id && id !== f.words[2].id),
  ).toBe(true);
});

test('v0.6.3 switches paused packs, finishes early, and resumes ordinary pack practice without a stale restriction', async ({
  page,
}) => {
  await seed(page, 3, false);
  const card = page
    .locator('.pack-card')
    .filter({ has: page.getByRole('heading', { name: 'Synthetic 3-word pack', exact: true }) });
  await card.getByRole('button', { name: 'Start learning', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Save & exit', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Finish session', exact: true })).toBeVisible();
  await discover(page);
  await expect.poll(async () => (await active(page))?.guided?.phase).toBe('practice');
  const a = await active(page);
  // v0.16.0 (PD-07): each pack's Learning preferences, opened from Manage pack's link.
  const groupSize = async (packId: string, size: number, choose = false) => {
    const dialog = await openPackSettings(page, packId);
    if (choose) {
      await wordsPerGroup(dialog, size).click();
      await expect
        .poll(async () =>
          (await rows<PackLearning>(page, 'packLearning')).some(
            (l) => l.packId === packId && l.preferences?.groupSize === size,
          ),
        )
        .toBe(true);
    }
    return wordsPerGroup(dialog, size);
  };
  await groupSize('guided-pack', 5, true);
  await groupSize('shared-pack', 15, true);
  // Reload only once both preferences are stored.
  await expect
    .poll(async () =>
      (await rows<PackLearning>(page, 'packLearning'))
        .map((l) => `${l.packId}:${l.preferences?.groupSize}`)
        .sort(),
    )
    .toEqual(['guided-pack:5', 'shared-pack:15']);
  await expect(await groupSize('guided-pack', 5)).toHaveAttribute('aria-pressed', 'true');
  await expect(await groupSize('shared-pack', 15)).toHaveAttribute('aria-pressed', 'true');
  await page.goto('/packs/guided-pack/learn');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('button', { name: 'Save & exit', exact: true })).toBeVisible();
  await expect(
    page.locator('.exercise-header').getByRole('button', { name: 'Finish session' }),
  ).toBeHidden();
  await expect(page.getByRole('button', { name: 'Finish session', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: 'artifacts/v061-guided-actions-390.png', fullPage: true });
  expect(await active(page)).toEqual(a);
  await page.getByRole('button', { name: 'Save & exit', exact: true }).click();
  await page
    .getByRole('navigation', { name: 'Breadcrumb' })
    .getByRole('link', { name: 'Unfiled packs' })
    .click();
  await page
    .locator('.pack-card')
    .filter({ hasText: 'Shared synthetic vocabulary' })
    .getByRole('button', { name: 'Start learning', exact: true })
    .click();
  await expect(page.getByRole('button', { name: 'Finish session', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Save & exit', exact: true }).click();
  await page
    .getByRole('navigation', { name: 'Breadcrumb' })
    .getByRole('link', { name: 'Unfiled packs' })
    .click();
  await card.getByRole('button', { name: 'Resume practice', exact: true }).click();
  expect(await active(page)).toEqual(a);
  await page.getByRole('button', { name: 'Save & exit', exact: true }).click();
  await page
    .getByRole('navigation', { name: 'Breadcrumb' })
    .getByRole('link', { name: 'Unfiled packs' })
    .click();
  await page
    .locator('.pack-card')
    .filter({ hasText: 'Shared synthetic vocabulary' })
    .getByRole('button', { name: 'Resume practice', exact: true })
    .click();
  await page.getByRole('button', { name: 'Finish session', exact: true }).click();
  await confirmDialog(page);
  await expect(page).toHaveURL(/\/packs\/shared-pack$/);
  await page
    .getByRole('navigation', { name: 'Breadcrumb' })
    .getByRole('link', { name: 'Unfiled packs' })
    .click();
  await card.getByRole('button', { name: 'Resume practice', exact: true }).click();
  expect(await active(page)).toEqual(a);
  await phase(page, 'practice');
  await page.getByRole('button', { name: 'Return to pack', exact: true }).click();
  await card.getByRole('button', { name: 'Practice', exact: true }).click();
  const ordinary = (await rows<Session>(page, 'sessions')).find(
    (s) => s.status === 'active' && !s.guided,
  )!;
  await page.getByRole('button', { name: 'Save & exit', exact: true }).click();
  await page.goto('/packs/folders');
  await card.getByRole('button', { name: 'Resume practice', exact: true }).click();
  expect(
    (await rows<Session>(page, 'sessions'))
      .filter((s) => s.status === 'active' && !s.guided)
      .map((s) => s.id),
  ).toEqual([ordinary.id]);
  await expect(page.locator('.practice-active')).toBeVisible();
  await expect(page.getByText('Session actions', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Abandon session', exact: true })).toHaveCount(0);
  await expect(page.locator('.sync-indicator')).toHaveCount(0);
  await page.getByRole('button', { name: 'Save & exit', exact: true }).click();
  await put(page, 'sessions', {
    ...ordinary,
    config: { ...ordinary.config, packIds: ['shared-pack'] },
  });
  await page.goto('/packs/folders');
  await card.getByRole('button', { name: 'Practice', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Ongoing pack practice' })).toContainText(
    'Shared synthetic vocabulary',
  );
  await expect(
    page.getByRole('button', { name: 'Resume pack practice', exact: true }),
  ).toBeVisible();
  await page
    .getByRole('button', { name: 'Finish session and start pack practice', exact: true })
    .click();
  await expect(page.locator('.practice-active')).toBeVisible();
  expect((await rows<Session>(page, 'sessions')).find((s) => s.id === ordinary.id)?.status).toBe(
    'completed',
  );
});

test('v0.6.3 recent packs, read-only overview and legacy three-word recovery agree on mobile', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await seed(page, 20, false);
  await page.setViewportSize({ width: 390, height: 844 });
  const card = page
    .locator('.pack-card')
    .filter({ has: page.getByRole('heading', { name: 'Synthetic 20-word pack', exact: true }) });
  await card.getByRole('button', { name: 'Start learning', exact: true }).click();
  const original = (await journey(page)).groups[0];
  // Zero introductions still resumes the same stable group.
  await expect(
    page.locator('.exercise-header').getByRole('button', { name: 'Finish session' }),
  ).toBeHidden();
  await page.getByRole('button', { name: 'Finish session', exact: true }).click();
  await confirmDialog(page);
  await card.getByRole('button', { name: 'Resume introduction', exact: true }).click();
  for (let i = 0; i < 3; i++) {
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await page.getByRole('button', { name: /Unfamiliar/ }).click();
  }
  await page.getByRole('button', { name: 'Finish session', exact: true }).click();
  await confirmDialog(page);
  const learning = await journey(page);
  expect(learning.groups[0].id).toBe(original.id);
  expect(Object.keys(learning.groups[0].introduced)).toHaveLength(3);
  // Recreate legacy completion without resetting or deleting vocabulary.
  learning.groups[0].phase = 'complete';
  learning.groups[0].checkSkipped = true;
  await put(page, 'packLearning', learning);
  await page.reload();
  await card.getByRole('button', { name: 'Resume introduction', exact: true }).waitFor();
  const before = {
    journey: await journey(page),
    packs: await rows(page, 'packs'),
    sessions: await rows(page, 'sessions'),
    attempts: await rows(page, 'attempts'),
    undo: await rows(page, 'undoCheckpoints'),
  };
  const audio: string[] = [];
  await page.exposeFunction('recordOverviewAudio', (text: string) => audio.push(text));
  await page.evaluate(() => {
    speechSynthesis.speak = (utterance) => {
      void (
        window as unknown as { recordOverviewAudio: (text: string) => Promise<void> }
      ).recordOverviewAudio(utterance.text);
    };
  });
  await card.getByRole('link', { name: 'Overview', exact: true }).click();
  await expect(page).toHaveURL(/overview$/);
  await expect(
    page.getByRole('heading', { name: 'Synthetic 20-word pack', exact: true }),
  ).toBeVisible();
  await expect(page.locator('.group-row').first()).toContainText('Introduction paused');
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Groups', exact: true })).toBeVisible();
  expect({
    journey: await journey(page),
    packs: await rows(page, 'packs'),
    sessions: await rows(page, 'sessions'),
    attempts: await rows(page, 'attempts'),
    undo: await rows(page, 'undoCheckpoints'),
  }).toEqual(before);
  expect(audio).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('learning-overview-mobile.png'), fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.screenshot({ path: info.outputPath('learning-overview-desktop.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  // v0.16.0 (PD-06): Overview informs; the pack card resumes.
  await page
    .getByRole('navigation', { name: 'Breadcrumb' })
    .getByRole('link', { name: 'Synthetic 20-word pack' })
    .click();
  await page.getByRole('button', { name: 'Resume introduction', exact: true }).click();
  await expect(page.locator('.question-prompt')).toContainText(
    guidedFixture(20, false).words[3].japanese,
  );
  expect((await journey(page)).groups[0].id).toBe(original.id);
  await page.getByRole('button', { name: 'Save & exit', exact: true }).click();
  await page
    .getByRole('navigation', { name: 'Breadcrumb' })
    .getByRole('link', { name: 'Unfiled packs' })
    .click();
  await expect(page.locator('.pack-card').first()).toContainText('Synthetic 20-word pack');
  await page
    .locator('.pack-card')
    .filter({ hasText: 'Shared synthetic vocabulary' })
    .getByRole('button', { name: 'Start learning', exact: true })
    .click();
  await page.getByRole('button', { name: 'Save & exit', exact: true }).click();
  await page
    .getByRole('navigation', { name: 'Breadcrumb' })
    .getByRole('link', { name: 'Unfiled packs' })
    .click();
  await expect(page.locator('.pack-card').first()).toContainText('Shared synthetic vocabulary');
  await page.reload();
  await expect(page.locator('.pack-card').first()).toContainText('Shared synthetic vocabulary');
  await page.goto('/');
  await expect(page.locator('.learning-hero')).toContainText('Shared synthetic vocabulary');
  // Home's Resume opens the exact session as a link (v0.16.3).
  await page.getByRole('link', { name: 'Resume practice', exact: true }).click();
  await expect(page).toHaveURL(/\/packs\/shared-pack\/learn$/);
  await page.goto('/packs/guided-pack/learn');
  await discover(page);
  await phase(page, 'practice', false, 1);
  const saved = (await active(page))!;
  const attempts = await rows(page, 'attempts');
  await page.getByRole('button', { name: 'Finish session', exact: true }).click();
  await confirmDialog(page);
  await card.getByRole('button', { name: 'Resume practice', exact: true }).click();
  const resumed = (await active(page))!;
  expect(resumed.id).toBe(saved.id);
  expect(resumed.questions).toEqual(saved.questions);
  expect(resumed.index).toBe(saved.index);
  expect(resumed.feedback).toEqual(saved.feedback);
  expect(await rows(page, 'attempts')).toEqual(attempts);
  await phase(page, 'practice');
  await expect(page.getByRole('heading', { name: 'Session results' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('76-word introduction shows shared results on desktop and mobile after normal completion', async ({
  page,
}, info) => {
  test.setTimeout(120000);
  const { words, examples } = await seed(page, 76, false);
  await choosePackOption(await openPackSettings(page, 'guided-pack'), 'Without flashcards');
  await savedPreferences(page, { retrieval: 'typed' });
  await page.goto('/packs/folders');
  const card = page.locator('.pack-card').filter({ hasText: 'Synthetic 76-word pack' });
  await card.getByRole('button', { name: 'Start learning', exact: true }).click();
  await discover(page);
  await phase(page, 'practice', false, 1);
  const interrupted = (await active(page))!;
  await page.getByRole('button', { name: 'Save & exit', exact: true }).click();
  await page.goto('/packs/folders');
  await card.getByRole('button', { name: 'Resume practice', exact: true }).click();
  await expect(page.locator('.practice-active')).toBeVisible();
  expect(await active(page)).toEqual(interrupted);
  await phase(page, 'practice');

  expect(await active(page)).toBeUndefined();
  expect(
    (await rows<Session>(page, 'sessions')).filter((session) => session.guided?.phase === 'check'),
  ).toHaveLength(0);
  await expect(page.getByRole('heading', { name: 'Session results' })).toBeVisible();
  // PA-04: introduction and practice results use the ordinary results' metrics.
  await expect(
    page.getByText('Group 1 · Introduction and practice', { exact: true }),
  ).toBeVisible();
  await expect(page.getByText('Study time', { exact: true })).toBeVisible();
  await expect(page.getByText('Accuracy', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Word progress' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Word readiness', exact: true })).toHaveCount(0);
  await expect(page.locator('.word-progress-row')).toHaveCount(10);
  await expect(
    page.locator('.word-progress [aria-label^="This session +"]').first(),
  ).toHaveAttribute('aria-label', /This session \+[1-9]\d*%/);
  await expect(page.getByRole('progressbar', { name: 'Next group' })).toBeVisible();
  const reviewBefore = [await journey(page), await rows<Attempt>(page, 'attempts')];
  // v0.16.5: Review mistakes appears only when the practice had a mistake (read once settled).
  await page.waitForTimeout(500);
  const reviewMistakes = page.getByRole('button', { name: 'Review mistakes', exact: true });
  if (await reviewMistakes.count()) {
    await reviewMistakes.click();
    const review = page.getByRole('dialog', { name: 'Review mistakes' });
    await expect(review.getByRole('list', { name: 'Mistakes, newest first' })).toBeVisible();
    await review.getByRole('button', { name: 'Close', exact: true }).click();
  }
  expect([await journey(page), await rows<Attempt>(page, 'attempts')]).toEqual(reviewBefore);
  await expect(page.getByRole('button', { name: 'Continue group', exact: true })).toHaveCount(0);
  expect((await journey(page)).groups).toHaveLength(1);
  expect((await journey(page)).groups[0].finishedEarly).toBe(false);
  const primary = page.locator('[data-practice-primary]');
  await expect(primary.locator('kbd')).toContainText('Enter');
  await expect(primary.locator('kbd')).toContainText('Space');
  await page.screenshot({
    path: info.outputPath('introduction-results-desktop.png'),
    fullPage: true,
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Session results' })).toBeVisible();
  await expect(primary.locator('kbd').first()).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({
    path: info.outputPath('introduction-results-mobile.png'),
    fullPage: true,
  });
  const progress = packPreparation(words, await rows<Attempt>(page, 'attempts'), examples);
  const preparation = groupPreparation((await journey(page)).groups[0], progress).percent;
  const ready = preparation >= NEXT_GROUP_THRESHOLD;
  await expect(primary).toContainText(ready ? 'Learn new words' : 'Practice');
  await blur(page);
  await page.keyboard.press('Space');
  if (ready) {
    await expect(page.getByRole('heading', { name: 'Group 2', exact: true })).toBeVisible();
    expect((await journey(page)).groups).toHaveLength(2);
  } else {
    await expect(page).toHaveURL(/\/session\?session=/);
    expect((await journey(page)).groups).toHaveLength(1);
  }
});

test('introduction results label words with no practice attempts', async ({ page }) => {
  const { words, attempts } = await seed(page, 5);
  const saved: PackLearning = {
    version: 1,
    packId: 'guided-pack',
    preferences: { groupSize: 5, objective: 'balanced', retrieval: 'mixed', includePrevious: true },
    completedCollection: true,
    packDeleted: false,
    deletedVocabularyIds: [],
    groups: [
      {
        id: 'completed-introduction',
        wordIds: words.map((word) => word.id),
        introduced: Object.fromEntries(words.map((word) => [word.id, { source: 'shared' }])),
        phase: 'complete',
        sessionIds: [],
        checkSkipped: true,
        finishedEarly: false,
      },
    ],
  };
  await put(page, 'packLearning', saved);
  await page.goto('/packs/guided-pack/learn');
  await expect(page.getByRole('heading', { name: 'Session results' })).toBeVisible();
  // PA-04: the ordinary results' metrics; no checked answer reads Not assessed.
  await expect(page.locator('.results-metrics')).not.toContainText('Words practiced');
  await expect(
    page.locator('.results-metrics > div').filter({ hasText: 'Accuracy' }).locator('strong'),
  ).toHaveText('Not assessed');
  const progress = page.locator('.word-progress-row');
  await expect(progress).toHaveCount(words.length);
  await expect(progress.getByText('Introduced only', { exact: true })).toHaveCount(words.length);
  await expect(progress.locator('[aria-label="This session unchanged"]')).toHaveCount(words.length);
  expect(await rows<Attempt>(page, 'attempts')).toEqual(attempts);
});

test('Pack Overview shows actual preparation for introduced groups and labels only the immediate next group', async ({
  page,
}, info) => {
  const { words, attempts, examples } = await seed(page, 46);
  // Put the fixture's earned evidence in the second, currently practiced group.
  const groupWords = [...words.slice(10, 20), ...words.slice(0, 10), ...words.slice(20)];
  const group = (index: number, introduced: boolean): PackLearning['groups'][number] => {
    const ids = groupWords.slice(index * 10, (index + 1) * 10).map(({ id }) => id);
    return {
      id: `overview-group-${index + 1}`,
      wordIds: ids,
      introduced: introduced ? Object.fromEntries(ids.map((id) => [id, { source: 'shared' }])) : {},
      phase: introduced ? 'complete' : 'discover',
      sessionIds: [],
      checkSkipped: false,
      finishedEarly: false,
    };
  };
  const learning: PackLearning = {
    version: 1,
    packId: 'guided-pack',
    preferences: {
      groupSize: 10,
      objective: 'balanced',
      retrieval: 'mixed',
      includePrevious: true,
    },
    completedCollection: false,
    packDeleted: false,
    deletedVocabularyIds: [],
    groups: [{ ...group(0, true), nextGroupUnlocked: true }, group(1, true)],
  };
  const preparation = packPreparation(words, attempts, examples);
  const overview = '/packs/guided-pack/overview';
  // v0.16.0 (PD-11): compact group rows replace the group cards.
  const card = (number: number) =>
    page.locator('.group-row').filter({
      has: page.locator('strong', { hasText: new RegExp(`^Group ${number}$`) }),
    });
  const unlock = page.getByRole('progressbar', { name: 'Next group' });
  await put(page, 'packLearning', learning);
  await page.goto(overview);
  await expect(unlock).toBeVisible();
  await expect(card(2)).toContainText('Currently practicing');
  // The group's real percentage, with the unlock as a marker on the same scale (21A).
  expect(Number(await unlock.getAttribute('value'))).toBe(
    Math.floor(groupPreparation(learning.groups[1], preparation).percent),
  );
  await expect(page.locator('.threshold-marker').first()).toHaveAttribute('style', /40%/);
  await expect(card(3)).toContainText('Up next');
  await expect(card(4)).toContainText('Upcoming');
  for (const [index, item] of learning.groups.entries()) {
    const percent = groupPreparation(item, preparation).percent;
    await expect(
      card(index + 1).getByRole('progressbar', { name: `Group ${index + 1} readiness` }),
    ).toHaveAttribute('value', String(percent));
    await expect(card(index + 1)).toContainText(`${Math.floor(percent)}%`);
  }
  expect((await card(1).boundingBox())!.height).toBe((await card(2).boundingBox())!.height);

  learning.groups.push(group(2, false), group(3, false));
  await put(page, 'packLearning', learning);
  await page.reload();
  await expect(card(3)).toContainText('Up next');
  await expect(card(4)).toContainText('Upcoming');
  await expect(card(5)).toContainText('Upcoming');
  await expect(page.getByText('10 words · Up next', { exact: true })).toHaveCount(1);
  await page.screenshot({ path: info.outputPath('pack-overview-desktop.png'), fullPage: true });

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(unlock).toBeVisible();
  await expect(card(2).getByRole('progressbar', { name: 'Group 2 readiness' })).toBeVisible();
  await expect(card(3)).toContainText('Up next');
  expect((await card(1).boundingBox())!.height).toBe((await card(2).boundingBox())!.height);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('pack-overview-mobile.png'), fullPage: true });
});

test('difficult-word practice before full introduction stays within introduced vocabulary and leaves progress unchanged', async ({
  page,
}) => {
  test.setTimeout(120000);
  const f = await seed(page, 50, false);
  const card = page
    .locator('.pack-card')
    .filter({ has: page.getByRole('heading', { name: 'Synthetic 50-word pack', exact: true }) });
  await card.getByRole('button', { name: 'Start learning', exact: true }).click();
  await discover(page);
  // One introduced word and one future word are marked difficult.
  const introducedId = (await journey(page)).groups[0].wordIds[0];
  const futureId = f.words[45].id;
  for (const id of [introducedId, futureId])
    await put(page, 'words', {
      ...(await rows<Word>(page, 'words')).find((w) => w.id === id)!,
      manuallyDifficult: true,
    });
  await page.reload();
  await phase(page, 'practice');
  await expect(page.getByRole('heading', { name: 'Session results', exact: true })).toBeVisible();
  expect((await journey(page)).groups).toHaveLength(1);
  // Ordinary pack practice while later groups are still pending (previously no difficult practice).
  await page.getByRole('button', { name: 'Practice', exact: true }).click();
  await expect(page.locator('.question-area').first()).toBeVisible();
  await page.getByRole('button', { name: 'Finish session', exact: true }).click();
  await confirmDialog(page);
  await expect(page.getByRole('heading', { name: 'Session results', exact: true })).toBeVisible();
  const before = { journey: await journey(page), words: await rows<Word>(page, 'words') };
  const difficult = page.getByRole('button', { name: 'Practice difficult words', exact: true });
  await expect(difficult).toBeEnabled();
  await difficult.click();
  await expect(page.locator('.question-area').first()).toBeVisible();
  const review = (await rows<Session>(page, 'sessions')).find((s) => s.status === 'active')!;
  expect(review.config).toMatchObject({
    isolated: true,
    introducedOnly: true,
    packIds: ['guided-pack'],
  });
  const introduced = new Set(Object.keys(before.journey.groups[0].introduced));
  for (const q of review.questions) {
    expect(q.targets.every((w) => introduced.has(w.id))).toBe(true);
    expect(q.choices.every((c) => introduced.has(c.id.replace(/^word:/, '')))).toBe(true);
  }
  expect(
    review.questions.some(
      (q) =>
        q.targets.some((w) => w.id === introducedId) &&
        !q.matchingSupportIds?.includes(introducedId),
    ),
  ).toBe(true);
  await page.getByRole('button', { name: 'Finish session', exact: true }).click();
  await confirmDialog(page);
  await expect(page.getByRole('heading', { name: 'Session results', exact: true })).toBeVisible();
  const metrics = page.locator('.results-metrics');
  await expect(metrics).toContainText('Accuracy');
  await expect(metrics).not.toContainText('Words practiced');
  await expect(metrics).toContainText('Study time');
  await expect(metrics).not.toContainText('Preparation progress');
  await expect(page.locator('.word-progress-row')).toHaveCount(0);
  await expect(page.locator('.next-group-unlock')).toHaveCount(0);
  await expect(
    page.getByText('Difficult-word practice does not change exam readiness or group unlocks'),
  ).toHaveCount(0);
  expect(await journey(page)).toEqual(before.journey);
  await page.getByRole('link', { name: 'Return to pack', exact: true }).click();
  await expect(page).toHaveURL(/\/packs\/guided-pack$/);

  // The general Difficult words activity with this pack selected keeps the same limit.
  await page.goto('/practice?activity=difficult');
  const setup = page.getByRole('dialog', { name: 'Difficult words' });
  await setup.getByLabel('Selected packs', { exact: true }).check();
  await setup.getByLabel('Synthetic 50-word pack', { exact: true }).check();
  await setup.getByRole('button', { name: 'Start practice', exact: true }).click();
  await expect(page.locator('.question-area').first()).toBeVisible();
  const general = (await rows<Session>(page, 'sessions')).find((s) => s.status === 'active')!;
  expect(general.id).toMatch(/^isolated-/);
  expect(general.config).toMatchObject({ introducedOnly: true, packIds: ['guided-pack'] });
  for (const q of general.questions) {
    expect(q.targets.every((w) => introduced.has(w.id))).toBe(true);
    expect(q.choices.every((c) => introduced.has(c.id.replace(/^word:/, '')))).toBe(true);
  }
  expect(general.questions.some((q) => q.targets.some((w) => w.id === futureId))).toBe(false);
});

// v0.14.9 D24 (owner decision A): a guided practice finished early counts while it stays
// finished, leaves the count while it is resumed, and counts once when it finally ends.
test('D24 A: guided practice finished early and resumed counts once, on final completion', async ({
  page,
  context,
}) => {
  test.setTimeout(120000);
  await seed(page, 20, false);
  const card = page
    .locator('.pack-card')
    .filter({ has: page.getByRole('heading', { name: 'Synthetic 20-word pack', exact: true }) });
  await card.getByRole('button', { name: 'Start learning', exact: true }).click();
  await discover(page);
  await phase(page, 'practice', false, 1);

  const home = await context.newPage();
  await home.goto('/');
  const completed = home
    .locator('.today-panel')
    .getByText('Sessions completed', { exact: true })
    .locator('..')
    .locator('strong');
  // The introduction whose discovery has ended already counts once.
  const before = 1;
  await expect(completed).toHaveText(String(before));

  const saved = (await active(page))!;
  await page.getByRole('button', { name: 'Finish session', exact: true }).click();
  await confirmDialog(page);
  await expect(completed).toHaveText(String(before + 1));

  await card.getByRole('button', { name: 'Resume practice', exact: true }).click();
  expect((await active(page))!.id).toBe(saved.id);
  await expect(completed).toHaveText(String(before));

  await phase(page, 'practice');
  await expect(page.getByRole('heading', { name: 'Session results' })).toBeVisible();
  await expect(completed).toHaveText(String(before + 1));
  await home.reload();
  await expect(completed).toHaveText(String(before + 1));
  expect(
    (await rows<Session>(page, 'sessions')).filter(
      (s) => s.id === saved.id && s.status === 'completed',
    ),
  ).toHaveLength(1);
});

// v0.16.3 (issue #14): the opposite direction of A81. A word–exercise pair answered
// independently and correctly in the group's practice is complete, so the pack's next practice,
// started from Home after a reload, does not schedule it again while other exercises remain.
test('the pack practice after an introduction does not repeat a completed word–exercise pair', async ({
  page,
}) => {
  test.setTimeout(120000);
  await seed(page, 15, false);
  const card = page
    .locator('.pack-card')
    .filter({ has: page.getByRole('heading', { name: 'Synthetic 15-word pack', exact: true }) });
  await card.getByRole('button', { name: 'Start learning', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Group 1', exact: true })).toBeVisible();
  await discover(page);
  const guided = (await active(page))!;
  // The first typed or Flashcards answer is wrong: that pair is not complete and may return.
  await phase(page, 'practice', true);
  await expect(page.getByRole('heading', { name: 'Session results', exact: true })).toBeVisible();
  await page.reload();
  await page.goto('/');
  const hero = page.locator('.learning-hero');
  await expect(hero).toContainText('Synthetic 15-word pack');
  await expect(hero.locator('.hero-last')).toContainText('Last activity Group 1 practice');
  await hero.getByRole('button', { name: 'Practice', exact: true }).click();
  await page.locator('.question-area').first().waitFor();
  await page.reload();
  await page.locator('.question-area').first().waitFor();
  const next = (await rows<Session>(page, 'sessions')).find(
    (s) => s.status === 'active' && !s.guided,
  )!;
  expect(next.config.packIds).toEqual(['guided-pack']);
  const own = (await rows<Attempt>(page, 'attempts')).filter((a) => a.sessionId === guided.id);
  const completed = new Set(own.filter(independent).map((a) => `${a.vocabularyId}:${a.exercise}`));
  expect(completed.size).toBeGreaterThan(0);
  const planned = next.questions
    .filter((q) => q.phase === 'initial')
    .flatMap((q) => scoredTargets(q).map((word) => `${word.id}:${q.exercise}`));
  expect(planned.length).toBeGreaterThan(0);
  expect(planned.filter((key) => completed.has(key))).toEqual([]);
});
