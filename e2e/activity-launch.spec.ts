import { confirmDialog, expect, readTable, test, type Page } from './fixtures';
import { examReadyFixture, seedPack } from './exam-fixture';
import {
  ISOLATED_SESSION_PREFIX,
  type Attempt,
  type Config,
  type Session,
} from '../src/domain/models';
import { sessionHref } from '../src/guided/activity';
import { packLearningSchema, type PackLearning } from '../src/guided/models';
import { timingPolicy } from '../src/practice/examTiming';
import { packContents } from '../src/progression/policy';

test.describe.configure({ mode: 'parallel' });

const packId = 'synthetic-pack';
const otherPack = 'synthetic-shared';
const packHref = `/packs/${packId}`;
const examHref = `${packHref}/exam`;
const historyHref = `${packHref}/session?session=evidence-0`;
const ordinaryResult = '/practice?session=evidence-1';
const packResult = `${packHref}/session?session=pack-result`;
const difficultResultId = `${ISOLATED_SESSION_PREFIX}result`;

const blockers = ['none', 'practice', 'pack practice', 'guided practice', 'Final exam'] as const;
type Blocker = (typeof blockers)[number];

async function putLearning(page: Page, row: PackLearning) {
  await page.evaluate(
    (value) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('kotoba');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const connection = open.result;
          const tx = connection.transaction('packLearning', 'readwrite');
          tx.objectStore('packLearning').put(value);
          tx.oncomplete = () => {
            connection.close();
            resolve();
          };
          tx.onabort = () => {
            connection.close();
            reject(tx.error);
          };
        };
      }),
    row,
  );
}

async function seed(
  page: Page,
  blocker: Blocker,
  options: { firstExam?: boolean; samePack?: boolean; examResults?: boolean } = {},
) {
  const fixture = examReadyFixture(6);
  fixture.words[0].manuallyDifficult = true;
  fixture.words[1].manuallyDifficult = true;
  fixture.packs[0].lastLearningAt = '2099-01-01T00:00:00.000Z';
  fixture.settings.config = {
    ...fixture.settings.config,
    adaptive: false,
    exercises: ['ja-en-type'],
  };
  const [history, ordinary] = fixture.sessions;
  const question = history.questions[0];
  const evidence = fixture.attempts[0];
  if (options.firstExam) {
    // The two independent legacy sessions already earn access before the first Final exam.
    delete history.officialExam;
  } else {
    // A historical mistake makes the exam's separate Practice mistakes action available.
    evidence.result = 'incorrect';
    evidence.answer = 'synthetic wrong answer';
    if (options.examResults) {
      // The base fixture uses exam metadata for unlock history. A result route also
      // needs the practice mode and feedback policy of a saved Final exam.
      history.config = {
        ...history.config,
        packIds: [packId],
        mode: 'exam',
        packActivity: 'exam',
        feedbackMode: 'deferred',
      };
    }
  }
  fixture.sessions.push({
    ...ordinary,
    id: 'pack-result',
    config: { ...ordinary.config, packIds: [packId], packActivity: 'practice' },
  });
  fixture.sessions.push({
    ...ordinary,
    id: difficultResultId,
    config: { ...ordinary.config, isolated: true, selection: 'weak' },
  });
  const ownerPack = options.samePack ? packId : otherPack;
  const guided = blocker === 'guided practice';
  const official = blocker === 'Final exam';
  const existing: Session | undefined =
    blocker === 'none'
      ? undefined
      : {
          ...history,
          id: 'ongoing-session',
          config: {
            ...fixture.settings.config,
            mode: official ? 'exam' : 'practice',
            packIds: blocker === 'practice' ? [] : [ownerPack],
            packActivity: official ? 'exam' : blocker === 'pack practice' ? 'practice' : undefined,
          },
          guided: guided
            ? { packId: ownerPack, groupId: 'ongoing-group', phase: 'practice' }
            : undefined,
          officialExam: official
            ? { packId: ownerPack, contents: packContents(fixture.words, fixture.examples) }
            : undefined,
          exam: official
            ? {
                policy: 'sections-v1',
                timing: {
                  policy: timingPolicy,
                  state: 'paused',
                  limitMs: 120_000,
                  remainingMs: 110_000,
                },
                sections: [{ exercise: 'ja-en-type', count: history.questions.length }],
                responses: {
                  [question.id]: {
                    kind: 'answer',
                    answer: question.expected[0],
                    updatedAt: history.startedAt,
                    durationMs: 100,
                  },
                },
                entered: [0],
              }
            : undefined,
          status: 'active',
          endedAt: undefined,
          index: 1,
          resolved: official ? [] : [question.targets[0].id],
        };
  if (existing) {
    fixture.sessions.push(existing);
    if (!official)
      fixture.attempts.push({
        ...evidence,
        id: 'ongoing-earned-answer',
        sessionId: existing.id,
        result: 'correct',
        answer: question.expected[0],
      });
  }
  await seedPack(page, fixture);
  if (guided) {
    const group = packLearningSchema.parse(
      (await readTable<PackLearning>(page, 'packLearning'))[0],
    );
    group.packId = ownerPack;
    group.groups[0].id = 'ongoing-group';
    group.groups[0].phase = 'practice';
    group.groups[0].sessionIds = [existing!.id];
    await putLearning(page, group);
  }
  return existing;
}

const visited = new WeakSet<Page>();
const go = async (page: Page, route: string) => {
  const url = new URL(page.url());
  if (!visited.has(page) || url.pathname + url.search !== route) {
    await page.goto(route);
    visited.add(page);
  }
};
const card = (page: Page, title: string) =>
  page.locator('.activity-card').filter({ hasText: title });
const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: typeof name === 'string' });
const selectActivity = async (page: Page, title: string, home = false) => {
  // v0.16.1: Difficult words options opens its setup; other Practice rows open their setup.
  if (home) {
    await go(page, '/');
    await page
      .locator('.quick-actions')
      .getByRole('button', { name: `${title} options` })
      .click();
  } else {
    await go(page, '/practice');
    await card(page, title).click();
  }
  return page
    .getByRole('dialog', { name: title })
    .getByRole('button', { name: 'Start practice', exact: true });
};
const readState = async (page: Page) => ({
  sessions: await readTable<Session>(page, 'sessions'),
  attempts: await readTable<Attempt>(page, 'attempts'),
  learning: await readTable<PackLearning>(page, 'packLearning'),
});

const at = (route: string, label: string | RegExp) => async (page: Page) => {
  await go(page, route);
  return button(page, label);
};

const quick: Partial<Config> = { count: 5, packIds: [], packActivity: undefined };
const weak: Partial<Config> = { isolated: true, selection: 'weak', count: 10, unlimited: false };
const pack: Partial<Config> = { packIds: [packId], packActivity: 'practice' };
type Entry = {
  title: string;
  prepare: (page: Page) => ReturnType<typeof button> | Promise<ReturnType<typeof button>>;
  expected: Partial<Config>;
  entrance?: boolean;
  firstExam?: boolean;
  samePack?: boolean;
  examResults?: boolean;
};

const entries: Entry[] = [
  {
    title: 'Practice menu Quick practice',
    prepare: at('/practice', 'Start practice'),
    expected: quick,
  },
  { title: 'Home Quick practice', prepare: at('/', 'Quick practice'), expected: quick },
  {
    title: 'Custom practice from Practice',
    prepare: async (page) => {
      const start = await selectActivity(page, 'Custom practice');
      await page
        .getByRole('dialog', { name: 'Custom practice' })
        .getByLabel('Question count')
        .fill('4');
      return start;
    },
    expected: { ...quick, count: 4 },
  },
  // v0.16.1: Difficult words starts at once from Home and Practice; its options open the setup.
  {
    title: 'Difficult words from Practice',
    prepare: at('/practice', /^Difficult words \(\d+\)/),
    expected: { ...weak, packIds: [] },
  },
  {
    title: 'Difficult words from Home',
    prepare: at('/', /^Difficult words \(\d+\)$/),
    expected: { ...weak, packIds: [] },
  },
  {
    title: 'Difficult words options from Home',
    prepare: (page) => selectActivity(page, 'Difficult words', true),
    expected: { ...weak, packIds: [] },
  },
  {
    title: 'Difficult words from Statistics',
    prepare: at('/statistics', 'Practice difficult words'),
    expected: weak,
  },
  {
    title: 'Pack difficult words from Statistics',
    prepare: async (page) => {
      await go(page, '/statistics');
      await page.getByLabel('Pack', { exact: true }).selectOption(packId);
      return button(page, 'Practice difficult words');
    },
    expected: { ...weak, packIds: [packId] },
  },
  { title: 'Pack card Practice', prepare: at(packHref, 'Practice'), expected: pack },
  { title: 'Home Continue learning Practice', prepare: at('/', 'Practice'), expected: pack },
  {
    title: 'Guided results continuation',
    prepare: at(`${packHref}/learn`, 'Practice'),
    expected: pack,
  },
  {
    title: 'Pack card difficult words',
    prepare: at(packHref, 'Practice difficult words (2)'),
    expected: { ...weak, packIds: [packId], packActivity: 'difficult' },
  },
  {
    title: 'Ordinary results New session',
    prepare: at(ordinaryResult, 'New session'),
    expected: { packIds: [], count: 6 },
  },
  {
    title: 'Ordinary results difficult words',
    prepare: at(ordinaryResult, /^Practice difficult words \(\d+\)$/),
    expected: weak,
  },
  { title: 'Pack results Practice', prepare: at(packResult, 'Practice'), expected: pack },
  {
    title: 'Pack results difficult words',
    prepare: at(packResult, /^Practice difficult words \(\d+\)$/),
    expected: { ...weak, packIds: [packId], packActivity: 'difficult' },
  },
  {
    title: 'Difficult words results repeat',
    prepare: at(`/practice?session=${difficultResultId}`, 'Practice difficult words again (2)'),
    expected: weak,
  },
  {
    title: 'Exam results Practice mistakes',
    prepare: at(historyHref, 'Practice mistakes'),
    expected: {
      mode: 'practice',
      packIds: [packId],
      packActivity: 'practice',
      wordIds: ['exam-word-0'],
    },
    examResults: true,
  },
  {
    title: 'Pack card Take exam',
    prepare: at(packHref, 'Take exam'),
    expected: { packActivity: 'exam' },
    entrance: true,
    firstExam: true,
  },
  {
    title: 'Pack card Retake exam',
    prepare: at(packHref, 'Retake exam'),
    expected: { packActivity: 'exam' },
    entrance: true,
  },
  {
    title: 'Exam results Retake exam',
    prepare: at(historyHref, 'Retake exam'),
    expected: { packActivity: 'exam' },
    entrance: true,
    examResults: true,
  },
  {
    title: 'Final exam entrance Begin exam',
    prepare: at(examHref, 'Begin exam'),
    expected: { packActivity: 'exam' },
    samePack: true,
  },
  {
    title: 'Vocabulary Practice selected',
    prepare: async (page) => {
      await go(page, '/vocabulary');
      await page.getByRole('checkbox', { name: 'Select 水0', exact: true }).check();
      return button(page, 'Practice selected');
    },
    expected: { count: 1, wordIds: ['exam-word-0'] },
  },
];

for (const entry of entries) {
  for (const blocker of blockers) {
    test(`${entry.title} with ${blocker === 'none' ? 'no ongoing session' : `ongoing ${blocker}`}`, async ({
      page,
    }) => {
      const existing = await seed(page, blocker, {
        ...entry,
        samePack:
          entry.samePack ||
          (entry.title === 'Pack results Practice' && blocker === 'pack practice'),
      });
      const start = await entry.prepare(page);
      await expect(start).toBeEnabled();
      const before = await readState(page);
      const origin = page.url();
      const conflict = existing && (blocker !== 'guided practice' || entry.samePack);
      await start.click();
      if (conflict) {
        const activity = blocker === 'guided practice' ? 'pack practice' : blocker;
        const dialog = page.getByRole('dialog', { name: `Ongoing ${activity}` });
        await expect(dialog).toBeVisible();
        await expect(page).toHaveURL(origin);
        await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
        await expect(dialog).toBeHidden();
        await expect(page).toHaveURL(origin);
        expect(await readState(page)).toEqual(before);

        // Resume is shared across entry points. Exercise it once per incompatible session type.
        if (entry === entries[0] || (entry.samePack && blocker === 'guided practice')) {
          await (await entry.prepare(page)).click();
          await dialog.getByRole('button', { name: `Resume ${activity}`, exact: true }).click();
          await expect(page).toHaveURL(new URL(sessionHref(existing), origin).href);
          await expect(
            page.getByRole('button', { name: 'Save & exit', exact: true }),
          ).toBeVisible();
          await page.getByRole('button', { name: 'Save & exit', exact: true }).click();
          await expect(page).not.toHaveURL(new URL(sessionHref(existing), origin).href);
        }
        await (await entry.prepare(page)).click();
        const finish = dialog.getByRole('button', { name: /^(Finish session|Submit exam) and / });
        const finishLabel = await finish.innerText();
        await finish.click();
        await expect(page.locator('.confirm-step')).toBeVisible();
        expect((await readState(page)).attempts).toEqual(before.attempts);
        expect((await readState(page)).sessions.find(({ id }) => id === existing.id)?.status).toBe(
          'active',
        );
        await confirmDialog(page, finishLabel);
      }
      if (entry.entrance) {
        await expect(page).toHaveURL(new URL(examHref, origin).href);
        await button(page, 'Begin exam').click();
      }
      await expect(page).toHaveURL(/\/((packs\/synthetic-pack\/session)|practice)\?session=/);
      const after = await readState(page);
      expect(after.sessions).toHaveLength(before.sessions.length + 1);
      const id = new URL(page.url()).searchParams.get('session');
      const created = after.sessions.find((session) => session.id === id)!;
      expect(created.status).toBe('active');
      expect(created.config).toMatchObject(entry.expected);
      expect(after.sessions.filter((s) => s.status === 'active' && !s.guided)).toEqual([created]);
      if (existing) {
        const saved = after.sessions.find((s) => s.id === existing.id)!;
        if (!conflict) expect(saved).toEqual(existing);
        else
          expect(saved).toMatchObject({
            status: blocker === 'guided practice' ? 'abandoned' : 'completed',
            questions: existing.questions,
            index: existing.index,
            resolved: existing.resolved,
          });
      }
      const scored = blocker === 'Final exam' && conflict ? 1 : 0;
      const oldAttempts = new Set(before.attempts.map(({ id }) => id));
      expect(after.attempts.filter(({ id }) => oldAttempts.has(id))).toEqual(before.attempts);
      expect(after.attempts).toHaveLength(before.attempts.length + scored);
      if (scored)
        expect(after.attempts.filter(({ id }) => !oldAttempts.has(id))).toMatchObject([
          { sessionId: existing!.id, questionId: existing!.questions[0].id, result: 'correct' },
        ]);
      if (blocker === 'guided practice' && conflict) {
        expect(after.learning[0].groups[0]).toMatchObject({
          finishedEarly: true,
          resumeSessionId: existing!.id,
        });
      } else {
        expect(after.learning).toEqual(before.learning);
      }
    });
  }
}

test('a failed replacement rolls back the completion, the exam score and the new session', async ({
  page,
}) => {
  const exam = await seed(page, 'Final exam');
  const start = await entries[0].prepare(page);
  await expect(start).toBeEnabled();
  const before = await readState(page);
  await start.click();
  const dialog = page.getByRole('dialog', { name: 'Ongoing Final exam' });
  const finish = 'Submit exam and start new practice';
  await dialog.getByRole('button', { name: finish, exact: true }).click();
  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add = function (value, key) {
      if (this.name === 'sessions')
        throw new DOMException('Synthetic storage failure', 'AbortError');
      return original.call(this, value, key);
    };
  });
  await confirmDialog(page, finish);
  await expect(page.getByRole('alert')).toContainText('Synthetic storage failure');
  expect(await readState(page)).toEqual(before);
  await page.reload();
  await start.click();
  await dialog.getByRole('button', { name: finish, exact: true }).click();
  await confirmDialog(page, finish);
  await expect(page).toHaveURL(/\/practice\?session=/);
  const after = await readState(page);
  expect(after.sessions).toHaveLength(before.sessions.length + 1);
  expect(after.sessions.find(({ id }) => id === exam!.id)?.status).toBe('completed');
  expect(after.attempts.filter(({ sessionId }) => sessionId === exam!.id)).toHaveLength(1);
});

test('a different ongoing session requires a fresh confirmation', async ({ page }) => {
  const existing = (await seed(page, 'practice'))!;
  const start = await entries[0].prepare(page);
  await expect(start).toBeEnabled();
  await start.click();
  const original = page.getByRole('dialog', { name: 'Ongoing practice' });
  const finish = 'Finish session and start new practice';
  await original.getByRole('button', { name: finish, exact: true }).click();
  // Another tab can end the first session and start a different one while the dialog is open.
  // This is the storage state after those actions, without affecting this tab's modal.
  await page.evaluate(
    (session) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('kotoba');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const connection = open.result;
          const tx = connection.transaction('sessions', 'readwrite');
          const sessions = tx.objectStore('sessions');
          sessions.put({ ...session, status: 'completed', endedAt: session.startedAt });
          sessions.add({
            ...session,
            id: 'later-session',
            config: { ...session.config, packIds: ['synthetic-shared'], packActivity: 'practice' },
          });
          tx.oncomplete = () => {
            connection.close();
            resolve();
          };
          tx.onabort = () => {
            connection.close();
            reject(tx.error);
          };
        };
      }),
    existing,
  );
  const changed = await readState(page);
  await original.getByRole('button', { name: finish, exact: true }).click();
  const replacement = page.getByRole('dialog', { name: 'Ongoing pack practice' });
  await expect(replacement).toContainText('Synthetic shared vocabulary');
  await replacement.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page).toHaveURL(/\/practice$/);
  expect(await readState(page)).toEqual(changed);
});

test('older pack results ask before opening another group in the same pack', async ({ page }) => {
  const existing = (await seed(page, 'pack practice', { samePack: true }))!;
  const journey = packLearningSchema.parse(
    (await readTable<PackLearning>(page, 'packLearning'))[0],
  );
  const group = journey.groups[0];
  const pending = group.wordIds.pop()!;
  delete group.introduced[pending];
  group.nextGroupUnlocked = true;
  await putLearning(page, journey);
  const start = await at(packResult, 'Learn new words')(page);
  await expect(start).toBeEnabled();
  const before = await readState(page);
  await start.click();
  const dialog = page.getByRole('dialog', { name: 'Ongoing pack practice' });
  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL(/session=pack-result$/);
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(await readState(page)).toEqual(before);
  await start.click();
  const finish = 'Finish session and continue learning';
  await dialog.getByRole('button', { name: finish, exact: true }).click();
  await confirmDialog(page, finish);
  await expect(page).toHaveURL(/\/packs\/synthetic-pack\/learn$/);
  await expect(page.getByRole('heading', { name: 'Group 2', exact: true })).toBeVisible();
  const after = await readState(page);
  expect(after.attempts).toEqual(before.attempts);
  expect(after.sessions.find(({ id }) => id === existing.id)).toMatchObject({
    status: 'completed',
    index: existing.index,
    resolved: existing.resolved,
  });
  expect(after.learning[0].groups.map(({ wordIds }) => wordIds)).toEqual([
    group.wordIds,
    [pending],
  ]);
  expect(after.sessions.filter((session) => session.status === 'active')).toMatchObject([
    { guided: { packId, groupId: after.learning[0].groups[1].id, phase: 'practice' } },
  ]);
});

test('Take exam from older pack results still opens the entrance after submitting the current exam', async ({
  page,
}) => {
  const existing = (await seed(page, 'Final exam', { firstExam: true, samePack: true }))!;
  const start = await at(packResult, 'Take exam')(page);
  await expect(start).toBeEnabled();
  const before = await readState(page);
  await start.click();
  const dialog = page.getByRole('dialog', { name: 'Ongoing Final exam' });
  const finish = 'Submit exam and open the Final exam';
  await dialog.getByRole('button', { name: finish, exact: true }).click();
  await confirmDialog(page, finish);
  await expect(page).toHaveURL(/\/packs\/synthetic-pack\/exam$/);
  await expect(button(page, 'Begin exam')).toBeEnabled();
  const after = await readState(page);
  expect(after.sessions).toHaveLength(before.sessions.length);
  expect(after.sessions.find(({ id }) => id === existing.id)?.status).toBe('completed');
  expect(after.attempts.filter(({ sessionId }) => sessionId === existing.id)).toHaveLength(1);
});
