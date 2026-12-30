import { test, confirmDialog, expect, type Page } from './fixtures';
import {
  examReadyFixture,
  openExamQuestion as open,
  rows,
  seedPack,
  uncoverExam,
} from './exam-fixture';
import type { Attempt, Session } from '../src/domain/models';

// D14 review: drafts survive interruptions, outdated tabs never overwrite newer answers or submit a
// state the learner did not review, and question navigation sits below the answer.

async function beginExam(page: Page, words = 12) {
  await seedPack(page, examReadyFixture(words));
  await page.goto('/packs/synthetic-pack/exam');
  await page.getByRole('button', { name: 'Begin exam' }).click();
  await expect(page.locator('.question-area[data-exercise]')).toBeVisible();
  return active(page);
}

async function active(page: Page) {
  const sessions = await rows<Session>(page, 'sessions');
  return sessions.find((s) => s.status === 'active' && s.exam)!;
}

const firstOf = (s: Session, exercise: string) =>
  s.questions.findIndex((q) => q.exercise === exercise);

test('drafts survive a rapid reload, navigation before autosave, clearing and a browser restart', async ({
  page,
  browser,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const s = await beginExam(page);
  const meaning = firstOf(s, 'ja-en-type');
  const reading = firstOf(s, 'reading');
  const building = firstOf(s, 'word-building');
  expect(Math.min(meaning, reading, building)).toBeGreaterThanOrEqual(0);

  // A reload straight after typing keeps the answer, before any autosave could run.
  await open(page, meaning);
  await page.getByLabel('Your answer').pressSequentially('rapid');
  await page.reload();
  await uncoverExam(page);
  await expect(page.getByLabel('Your answer')).toHaveValue('rapid');
  await expect
    .poll(async () => (await active(page)).exam!.responses[s.questions[meaning].id]?.answer)
    .toBe('rapid');

  // Unconverted kana input is restored exactly as typed.
  await open(page, reading);
  await page.getByLabel('Your answer').pressSequentially('miz');
  await expect(page.getByLabel('Your answer')).toHaveValue('みz');
  await page.reload();
  await uncoverExam(page);
  await expect(page.getByLabel('Your answer')).toHaveValue('みz');

  // Moving on at once saves the answer as part of the navigation, without a conflict.
  await page.getByLabel('Your answer').fill('みず');
  await open(page, meaning);
  await expect(page.locator('.exam-conflict')).toHaveCount(0);
  expect((await active(page)).exam!.responses[s.questions[reading].id]).toMatchObject({
    answer: 'みず',
  });

  // Clearing an answer and reloading at once leaves the question unanswered.
  await page.getByLabel('Your answer').fill('');
  await page.reload();
  await uncoverExam(page);
  await expect(page.getByLabel('Your answer')).toHaveValue('');
  await expect
    .poll(async () => (await active(page)).exam!.responses[s.questions[meaning].id])
    .toBeUndefined();
  await expect(
    page.getByRole('button', { name: `Question ${meaning + 1}, unanswered` }),
  ).toBeVisible();

  // A partial word-building selection is restored tile by tile.
  await open(page, building);
  const tiles = page.locator('.word-building-tiles button');
  await tiles.nth(0).click();
  const chosen = page.locator('.word-building-answer-tiles button');
  const label = await chosen.getAttribute('aria-label');
  await page.reload();
  await uncoverExam(page);
  await expect(chosen).toHaveCount(1);
  await expect(chosen).toHaveAttribute('aria-label', label!);

  // A browser restart (a new browser context from saved storage) keeps an unsaved answer.
  await open(page, meaning);
  await page.getByLabel('Your answer').pressSequentially('after restart');
  const storage = await page.context().storageState({ indexedDB: true });
  const journal = storage.origins
    .flatMap((origin) => origin.localStorage)
    .find((item) => item.name.startsWith(`kotoba-exam-draft:${s.id}:`));
  expect(JSON.parse(journal!.value)).toMatchObject({ text: 'after restart' });
  const url = page.url();
  await page.close();
  const restarted = await browser.newContext({ storageState: storage });
  const again = await restarted.newPage();
  await again.setViewportSize({ width: 1280, height: 800 });
  await again.goto(url);
  await uncoverExam(again);
  await expect(again.getByLabel('Your answer')).toHaveValue('after restart');
  await restarted.close();
});

test('an outdated tab cannot overwrite a newer answer or submit an unreviewed exam', async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const s = await beginExam(page);
  const q = firstOf(s, 'ja-en-type');
  await open(page, q);
  const other = await context.newPage();
  await other.setViewportSize({ width: 1280, height: 800 });
  await other.goto(page.url());
  await uncoverExam(other);
  await expect(other.getByLabel('Your answer')).toHaveValue('');

  // Without unsaved edits, the other tab shows a newer answer as soon as it is saved.
  await page.getByLabel('Your answer').fill('first answer');
  await expect(other.getByLabel('Your answer')).toHaveValue('first answer');

  // With an unsaved edit (held open by an IME composition), the newer answer wins and the
  // outdated tab reports what it could not save instead of overwriting it.
  const input = other.getByLabel('Your answer');
  await input.focus();
  await input.dispatchEvent('compositionstart');
  await input.fill('stale answer');
  await page.getByLabel('Your answer').fill('newer answer');
  await expect(other.locator('.exam-conflict')).toContainText('Not saved: “stale answer”');
  await expect(input).toHaveValue('newer answer');
  await input.dispatchEvent('compositionend');
  await expect
    .poll(async () => (await active(page)).exam!.responses[s.questions[q].id]?.answer)
    .toBe('newer answer');

  // The confirmation summarizes the saved state; a later change elsewhere refuses submission.
  await page.getByRole('button', { name: 'Submit exam', exact: true }).first().click();
  await expect(page.locator('.confirm-dialog')).toContainText(`1 of ${s.questions.length}`);
  await open(other, q + 1);
  await other.getByLabel('Your answer').fill('added elsewhere');
  await expect.poll(async () => Object.keys((await active(page)).exam!.responses).length).toBe(2);
  await confirmDialog(page);
  await expect(
    page.getByText(/changed in another tab or on another device after you reviewed it/),
  ).toBeVisible();
  expect((await active(page)).status).toBe('active');
  expect((await rows<Attempt>(page, 'attempts')).filter((a) => a.sessionId === s.id)).toHaveLength(
    0,
  );

  // Both tabs submit the reviewed state: the exam is scored exactly once.
  await page.getByRole('button', { name: 'Submit exam', exact: true }).first().click();
  await expect(page.locator('.confirm-dialog')).toContainText(`2 of ${s.questions.length}`);
  await other.getByRole('button', { name: 'Submit exam', exact: true }).first().click();
  await expect(other.locator('.confirm-dialog')).toContainText(`2 of ${s.questions.length}`);
  // Both confirmations are accepted at the same moment; whichever tab is second changes nothing.
  const accept = (tab: Page) =>
    tab
      .locator('.confirm-dialog .dialog-actions > .btn')
      .last()
      .click({ timeout: 5000 })
      .catch(() => undefined);
  await Promise.all([accept(page), accept(other)]);
  await expect(page.getByRole('heading', { name: 'Final exam results' })).toBeVisible();
  await expect(other.getByRole('heading', { name: 'Final exam results' })).toBeVisible();
  const scored = (await rows<Attempt>(page, 'attempts')).filter((a) => a.sessionId === s.id);
  expect(scored).toHaveLength(2);
});

test('question navigation expands across sections and keeps its phone tiles fully visible', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const s = await beginExam(page, 76);
  expect(s.questions).toHaveLength(76);
  const markers = page.getByRole('navigation', { name: 'Exam questions' });
  const navigation = page.locator('.exam-navigation');
  const answer = page.locator('.question-area');
  await expect(page.locator('.exam-transition')).toHaveCount(0);
  const [progress, question, controls, list] = await Promise.all([
    page.locator('.exam-progress').boundingBox(),
    answer.boundingBox(),
    navigation.boundingBox(),
    markers.boundingBox(),
  ]);
  expect(progress!.y + progress!.height).toBeLessThanOrEqual(question!.y);
  expect(controls!.y + controls!.height).toBeLessThanOrEqual(list!.y);

  const expand = markers.getByRole('button', { name: 'All questions' });
  const tiles = markers.locator('.exam-marker');
  await expect(expand).toHaveAttribute('aria-expanded', 'false');
  expect(await tiles.count()).toBeLessThan(12);
  await expand.click();
  await expect(markers.getByRole('group')).toHaveCount(s.exam!.sections.length);
  await expect(tiles).toHaveCount(76);
  expect(
    await tiles.evaluateAll((elements) =>
      elements.every((el) => {
        const { left, right, width, height } = el.getBoundingClientRect();
        return left >= 0 && right <= innerWidth && width >= 44 && height >= 44;
      }),
    ),
  ).toBe(true);
  await markers.getByRole('button', { name: 'Fewer questions' }).click();

  const typed = firstOf(s, 'ja-en-type');
  await open(page, typed);
  await page.getByLabel('Your answer').fill('an answer');
  await page.getByRole('button', { name: 'Next question' }).click();
  await page.getByLabel('Your answer').fill('typed then skipped');
  await page.getByRole('button', { name: 'Skip', exact: true }).click();
  await expect
    .poll(async () => (await active(page)).exam!.responses[s.questions[typed + 1].id])
    .toMatchObject({ kind: 'skip', answer: '' });
  await expand.click();
  const fill = (name: string) =>
    markers
      .getByRole('button', { name })
      .evaluate((element) => getComputedStyle(element).backgroundColor);
  const neutral = await fill(`Question ${typed + 4}, unanswered`);
  expect(await fill(`Question ${typed + 1}, answered`)).not.toBe(neutral);
  expect(await fill(`Question ${typed + 2}, skipped`)).toBe(neutral);
  for (const state of await tiles.evaluateAll((all) => all.map((b) => b.dataset.state)))
    expect(['answered', 'skipped', 'unanswered']).toContain(state);
  await markers.getByRole('button', { name: /^Question 71,/ }).click();
  await expect(answer).toHaveAttribute('data-exercise', s.questions[70].exercise);
  await expect(page.locator('.exam-progress')).toContainText(
    `Section ${s.exam!.sections.length} of ${s.exam!.sections.length}`,
  );

  await page.setViewportSize({ width: 390, height: 844 });
  const window = page.locator('.exam-marker-window');
  const current = markers.getByRole('button', { name: /^Question 71,/ });
  await expect(current).toHaveAttribute('aria-current', 'step');
  await expect.poll(() => window.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect(await tiles.count()).toBeLessThan(7);
  const firstRange = await tiles.allTextContents();
  await markers.getByRole('button', { name: 'Show earlier questions' }).click();
  expect(await tiles.allTextContents()).not.toEqual(firstRange);
  await markers.getByRole('button', { name: 'Show later questions' }).click();
  expect(await tiles.allTextContents()).toEqual(firstRange);
  const boxes = await tiles.evaluateAll((all) =>
    all.map((b) => b.getBoundingClientRect().toJSON()),
  );
  const visible = (await window.boundingBox())!;
  for (const box of boxes) {
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.left).toBeGreaterThanOrEqual(visible.x - 0.1);
    expect(box.right).toBeLessThanOrEqual(visible.x + visible.width + 0.1);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await expect(navigation).toBeVisible();
  expect((await navigation.boundingBox())!.y).toBeLessThan((await window.boundingBox())!.y);
  await open(page, 3);
  await expect(page.locator('.exam-progress')).toContainText('4 / 76');
});

test('a failed Begin exam prepares a fresh plan on the entrance', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedPack(page, examReadyFixture(12));
  await page.goto('/packs/synthetic-pack/exam');
  const begin = page.getByRole('button', { name: 'Begin exam' });
  await expect(begin).toBeEnabled();
  // The next session write fails once, as a storage error would.
  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add = function (...args: Parameters<typeof original>) {
      if (this.name !== 'sessions') return original.apply(this, args);
      IDBObjectStore.prototype.add = original;
      throw new DOMException('Synthetic storage failure', 'UnknownError');
    };
  });
  await begin.click();
  await expect(page.getByRole('alert')).toBeVisible();
  // A new plan is prepared without leaving the screen, and the exam then begins.
  await expect(page.locator('.exam-plan-sections li').first()).toBeVisible();
  await expect(begin).toBeEnabled();
  await begin.click();
  await expect(page.locator('.question-area[data-exercise]')).toBeVisible();
  expect((await active(page)).exam!.responses).toEqual({});
});

test('a failed draft recovery keeps the journal and the next opening recovers it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const s = await beginExam(page);
  const q = firstOf(s, 'ja-en-type');
  const key = `kotoba-exam-draft:${s.id}:closed-tab`;
  // A tab closed before its answer reached the database left only its journal.
  await page.evaluate(
    ([key, sessionId, questionId]) => {
      const draft = {
        sessionId,
        questionId,
        base: '',
        text: 'recovered answer',
        response: { kind: 'answer', answer: 'recovered answer' },
        durationMs: 1000,
        at: 0,
        tab: 'closed-tab',
      };
      localStorage.setItem(key, JSON.stringify(draft));
      localStorage.setItem('test-fail-recovery', '1');
    },
    [key, s.id, s.questions[q].id],
  );
  // Every save of that answer fails during the first opening, as a full disk would.
  await page.addInitScript(() => {
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args: Parameters<typeof original>) {
      if (
        ['sessions', 'sessionJournal'].includes(this.name) &&
        localStorage.getItem('test-fail-recovery') &&
        JSON.stringify(args[0]).includes('recovered answer')
      )
        throw new DOMException('Synthetic storage failure', 'UnknownError');
      return original.apply(this, args);
    };
  });
  await page.reload();
  await expect(page.getByText(/Synthetic storage failure/)).toBeVisible();
  expect(await page.evaluate((key) => localStorage.getItem(key), key)).not.toBeNull();
  expect((await active(page)).exam!.responses[s.questions[q].id]).toBeUndefined();

  // Opening the exam again recovers it and only then removes the journal.
  await page.evaluate(() => localStorage.removeItem('test-fail-recovery'));
  await page.reload();
  await expect
    .poll(async () => (await active(page)).exam!.responses[s.questions[q].id]?.answer)
    .toBe('recovered answer');
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), key)).toBeNull();
  await uncoverExam(page);
  await expect(page.getByRole('button', { name: `Question ${q + 1}, answered` })).toBeVisible();
});

test('a duplicated tab takes its own journal identity', async ({ page, context }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const s = await beginExam(page);
  const q = firstOf(s, 'ja-en-type');
  const other = firstOf(s, 'reading');
  const original = await page.evaluate(() => sessionStorage.getItem('kotoba-tab'));
  expect(original).toBeTruthy();
  await expect
    .poll(() =>
      page.evaluate(async () => (await navigator.locks.query()).held?.map((lock) => lock.name)),
    )
    .toContain(`kotoba-tab:${original}`);
  // The original tab's unsaved answer to another question, as its journal holds it.
  const key = `kotoba-exam-draft:${s.id}:${original}`;
  const journal = JSON.stringify({
    sessionId: s.id,
    questionId: s.questions[other].id,
    base: '',
    text: 'original tab',
    response: { kind: 'answer', answer: 'original tab' },
    durationMs: 1000,
    at: Date.now(),
    tab: original,
  });
  await page.evaluate(([key, journal]) => localStorage.setItem(key, journal), [key, journal]);

  // Duplicate tab copies session storage, and with it the tab ID.
  const copy = await context.newPage();
  await copy.addInitScript((id) => sessionStorage.setItem('kotoba-tab', id), original!);
  await copy.setViewportSize({ width: 1280, height: 800 });
  await copy.goto(page.url());
  await uncoverExam(copy);
  await open(copy, q);
  await copy.getByLabel('Your answer').pressSequentially('duplicate');
  await expect
    .poll(() => copy.evaluate(() => sessionStorage.getItem('kotoba-tab')))
    .not.toBe(original);
  const own = await copy.evaluate(() => sessionStorage.getItem('kotoba-tab'));
  await expect
    .poll(async () => (await active(copy)).exam!.responses[s.questions[q].id]?.answer)
    .toBe('duplicate');
  // The original's journal is neither overwritten nor taken over by the copy. Opening the copy
  // paused the exam (24A), and a pause keeps every tab's unsaved answer.
  expect(await page.evaluate((key) => localStorage.getItem(key), key)).toBe(journal);
  expect((await active(copy)).exam!.responses[s.questions[other].id]).toMatchObject({
    answer: 'original tab',
  });
  expect(
    await copy.evaluate(async () => (await navigator.locks.query()).held?.map((lock) => lock.name)),
  ).toEqual(expect.arrayContaining([`kotoba-tab:${original}`, `kotoba-tab:${own}`]));
  await copy.close();
});

const instant = Date.parse('2026-12-12T10:00:00Z');
async function showTime(page: Page, at: number) {
  await page.clock.setFixedTime(at);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
}

test('one shared budget runs through navigation, pauses on Save & exit and expires during confirmation', async ({
  page,
}, info) => {
  await page.clock.setFixedTime(instant);
  await seedPack(page, examReadyFixture(12));
  await page.goto('/packs/synthetic-pack/exam');
  const begin = page.getByRole('button', { name: 'Begin exam' });
  await expect(begin).toBeEnabled();
  await showTime(page, instant + 600000);
  await begin.click();
  const clock = page.getByRole('timer');
  await expect(clock).toBeVisible();
  const s = await active(page);
  const t = s.exam!.timing;
  if (t?.state !== 'running') throw Error('Missing deadline');
  expect(t.deadline).toBe(instant + 600000 + t.limitMs);
  await expect(page.locator('.study-indicator')).toBeVisible();
  await open(page, 0);
  await page.getByLabel('Your answer').fill('retained');
  await showTime(page, t.deadline - 65000);
  await expect(clock).toHaveText('01:05');
  await open(page, s.exam!.sections[0].count);
  await expect(clock).toHaveText('01:05');
  await open(page, 0);
  await expect(page.getByLabel('Your answer')).toHaveValue('retained');
  const url = page.url();
  await page.getByRole('button', { name: 'Save & exit' }).click();
  await expect(clock).toHaveCount(0);
  expect((await active(page)).exam?.timing).toMatchObject({ state: 'paused', remainingMs: 65000 });
  const resumed = t.deadline + 86400000;
  await page.clock.setFixedTime(resumed);
  await page.goto(url);
  await uncoverExam(page);
  await expect(page.getByLabel('Your answer')).toBeEnabled();
  await expect(clock).toHaveText('01:05');
  await showTime(page, resumed + 6000);
  await expect(clock).toHaveText('00:59');
  await expect(clock).toHaveAttribute('data-warning', 'true');
  await page.screenshot({ path: info.outputPath('final-minute.png') });
  await page.getByRole('button', { name: 'Submit exam', exact: true }).first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await showTime(page, resumed + 65000);
  await expect(page.locator('.exam-summary')).toContainText('Time expired');
  await expect(page.locator('.exam-summary')).toContainText('Submitted incomplete');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('timeout.png') });
});

test('a last-second draft survives offline expiry, a failed finalization and a retry', async ({
  page,
  context,
}) => {
  await page.clock.setFixedTime(instant);
  const s = await beginExam(page);
  const t = s.exam!.timing;
  if (t?.state !== 'running') throw Error('Missing deadline');
  await open(page, 0);
  await context.setOffline(true);
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (['sessions', 'sessionJournal'].includes(this.name) && args[0]?.status === 'completed') {
        IDBObjectStore.prototype.put = put;
        throw new DOMException('Synthetic submission failure', 'UnknownError');
      }
      return put.apply(this, args);
    };
  });
  await showTime(page, t.deadline - 100);
  await page.getByLabel('Your answer').fill(s.questions[0].expected[0]);
  await showTime(page, t.deadline);
  await expect(page.getByLabel('Your answer')).toBeDisabled();
  await page.getByRole('button', { name: 'Retry submission' }).click();
  await expect(page.locator('.exam-summary')).toContainText('Time expired');
  await context.setOffline(false);
  await page.reload();
  await expect(page.locator('.exam-summary')).toContainText('Time expired');
  const attempts = (await rows<Attempt>(page, 'attempts')).filter((a) => a.sessionId === s.id);
  expect(attempts).toHaveLength(1);
  expect(attempts[0].result).toBe('correct');
});

test('a closed exam expires on reopening with the same absolute deadline', async ({
  page,
  context,
}) => {
  await page.clock.setFixedTime(instant);
  const s = await beginExam(page);
  const url = page.url();
  const t = s.exam!.timing;
  if (t?.state !== 'running') throw Error('Missing deadline');
  await page.close();
  const next = await context.newPage();
  await next.clock.setFixedTime(t.deadline + 3600000);
  // A crash or a killed app saves no pause: the running deadline is all that is left.
  await next.goto('/');
  await next.getByRole('heading', { name: 'Home', exact: true }).waitFor();
  const interrupted = (await rows<Session>(next, 'sessions')).find((row) => row.id === s.id)!;
  await next.evaluate(
    (session) =>
      new Promise<void>((resolve) => {
        const open = indexedDB.open('kotoba');
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction('sessions', 'readwrite');
          tx.objectStore('sessions').put(session);
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
        };
      }),
    { ...interrupted, exam: { ...interrupted.exam!, timing: t } },
  );
  await next.goto(url);
  await expect(next.locator('.exam-summary')).toContainText('Time expired');
  const completed = (await rows<Session>(next, 'sessions')).find((row) => row.id === s.id);
  expect(completed?.exam?.timing).toMatchObject({
    state: 'finished',
    elapsedMs: t.limitMs,
    expired: true,
  });
});

test('two tabs share pause and score a last-second composition only once', async ({
  page,
  context,
}) => {
  await page.clock.setFixedTime(instant);
  const s = await beginExam(page);
  await open(page, 0);
  const url = page.url();
  const other = await context.newPage();
  await other.goto(url);
  await uncoverExam(other);
  const input = other.getByLabel('Your answer');
  await expect(input).toBeEnabled();
  await page.getByRole('button', { name: 'Save & exit' }).click();
  await expect(page.getByRole('timer')).toHaveCount(0);
  await expect(input).toBeDisabled();
  await showTime(other, instant + 86400000);
  expect((await active(other)).exam?.timing?.state).toBe('paused');
  await page.goto(url);
  await uncoverExam(page);
  await expect(input).toBeEnabled();
  const t = (await active(other)).exam!.timing;
  if (t?.state !== 'running') throw Error('Missing resumed deadline');
  await showTime(other, t.deadline - 1);
  await input.focus();
  await input.dispatchEvent('compositionstart');
  await input.fill(s.questions[0].expected[0]);
  expect((await active(other)).exam!.responses).toEqual({});
  await showTime(page, t.deadline);
  await other.evaluate(() => window.dispatchEvent(new Event('focus')));
  for (const tab of [page, other])
    await expect(tab.locator('.exam-summary')).toContainText('Time expired');
  const scored = (await rows<Attempt>(page, 'attempts')).filter((a) => a.sessionId === s.id);
  expect(scored).toHaveLength(1);
  expect(scored[0].result).toBe('correct');
});

test('a sibling tab whose unsaved answer is kept by another tab’s Save & exit reports no loss', async ({
  page,
  context,
}) => {
  await page.clock.setFixedTime(instant);
  const s = await beginExam(page);
  await open(page, 0);
  const url = page.url();
  const other = await context.newPage();
  await other.clock.setFixedTime(instant);
  await other.goto(url);
  await uncoverExam(other);
  const input = other.getByLabel('Your answer');
  await expect(input).toBeEnabled();
  // An open composition holds the autosave, so only the device journal has the answer.
  await input.focus();
  await input.dispatchEvent('compositionstart');
  await input.fill('kept by pause');
  expect((await active(other)).exam!.responses).toEqual({});
  await page.getByRole('button', { name: 'Save & exit' }).click();
  await expect(page.getByRole('timer')).toHaveCount(0);
  await expect(input).toBeDisabled();
  const paused = await active(other);
  expect(paused.exam?.timing?.state).toBe('paused');
  expect(paused.exam!.responses[s.questions[0].id]).toMatchObject({ answer: 'kept by pause' });
  await expect(input).toHaveValue('kept by pause');
  await expect(other.getByRole('alert')).toHaveCount(0);
});

test('conflicting unsaved answers from two tabs at expiry: one is scored, the other is reported', async ({
  page,
  context,
}) => {
  await page.clock.setFixedTime(instant);
  const s = await beginExam(page);
  await open(page, 0);
  const url = page.url();
  const t = s.exam!.timing;
  if (t?.state !== 'running') throw Error('Missing deadline');
  const other = await context.newPage();
  await other.clock.setFixedTime(instant);
  await other.goto(url);
  await uncoverExam(other);
  // Open compositions hold both autosaves, so each answer is only in its tab's journal.
  for (const [tab, answer, at] of [
    [page, 'first tab', t.deadline - 2000],
    [other, 'second tab', t.deadline - 1000],
  ] as const) {
    await showTime(tab, at);
    const input = tab.getByLabel('Your answer');
    await expect(input).toBeEnabled();
    await input.focus();
    await input.dispatchEvent('compositionstart');
    await input.fill(answer);
  }
  expect((await active(page)).exam!.responses).toEqual({});
  await showTime(page, t.deadline);
  await expect(page.locator('.exam-summary')).toContainText('Time expired');
  const done = (await rows<Session>(page, 'sessions')).find((row) => row.id === s.id)!;
  const scored = done.exam!.responses[s.questions[0].id].answer;
  const lost = scored === 'first tab' ? 'second tab' : 'first tab';
  await expect(page.getByRole('alert')).toContainText(
    `A different draft for question 1 was not scored: ${lost}.`,
  );
  expect((await rows<Attempt>(page, 'attempts')).filter((a) => a.sessionId === s.id)).toHaveLength(
    1,
  );
});
