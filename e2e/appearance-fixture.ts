import { expect, type Page } from './fixtures';
import {
  defaultConfig,
  exampleSchema,
  wordSchema,
  type Attempt,
  type ExerciseId,
  type Session,
} from '../src/domain/models';
import { designs, type Design, type Preferences } from '../src/appearance/presets';
import { registry, seeded } from '../src/practice/exercises';

/**
 * A small invented library for the appearance checks and pictures (v0.18.0): four packs, the first
 * one partly practiced, one finished session with two mistakes and one ongoing session. Synthetic
 * data only.
 */
const lines = [
  [
    '終電',
    'しゅうでん',
    'last train|final train',
    'まだ終電に間に合うよ。',
    'We can still catch the last train.',
  ],
  [
    '改札',
    'かいさつ',
    'ticket gate|ticket barrier',
    '改札の前で待ってるね。',
    'I’ll wait in front of the ticket gate.',
  ],
  [
    '出発',
    'しゅっぱつ',
    'departure|setting off',
    '出発まであと五分だよ。',
    'Five minutes until departure.',
  ],
  [
    '乗り換え',
    'のりかえ',
    'transfer|change of trains',
    'この先、乗り換えはある？',
    'Is there a transfer after this?',
  ],
  ['薬', 'くすり', 'medicine', '薬がやっと効いてきた。', 'The medicine is finally working.'],
  [
    '切符',
    'きっぷ',
    'ticket',
    '帰りの切符はもう買った？',
    'Did you already buy the return ticket?',
  ],
  [
    '忘れ物',
    'わすれもの',
    'lost property|something left behind',
    '電車の中で忘れ物をした。',
    'I left something on the train.',
  ],
  [
    '見送り',
    'みおくり',
    'seeing someone off',
    '駅まで妹の見送りに行った。',
    'I went to the station to see my sister off.',
  ],
  ['座席', 'ざせき', 'seat', '座席はもう決まっている。', 'The seats are already assigned.'],
  ['到着', 'とうちゃく', 'arrival', '到着は夜の九時です。', 'Arrival is at nine in the evening.'],
] as const;
const others = [
  ['A quiet mystery', '気配|けはい|sign of something', '手紙|てがみ|letter', '鍵|かぎ|key'],
  [
    'Around town',
    '街角|まちかど|street corner',
    '喫茶店|きっさてん|coffee shop',
    '郵便局|ゆうびんきょく|post office',
  ],
  ['Plans for tomorrow', '明日|あした|tomorrow', '予定|よてい|plan', '約束|やくそく|promise'],
] as const;

export const longWord = {
  japanese: '申し訳ございませんでした',
  reading: 'もうしわけございませんでした',
  meanings: [
    'I am extremely sorry for the inconvenience this has caused you',
    'a very formal and deeply apologetic expression used with customers',
  ],
};

export function appearanceFixture({ long = false } = {}) {
  const at = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
  const word = (id: string, packId: string, japanese: string, reading: string, meanings: string) =>
    wordSchema.parse({
      id,
      japanese,
      reading,
      meanings: meanings.split('|'),
      partOfSpeech: 'noun',
      tags: ['synthetic'],
      packIds: [packId],
      createdAt: '2026-01-01T12:00:00.000Z',
      updatedAt: '2026-01-01T12:00:00.000Z',
      familiarity: 'familiar',
    });
  const train = lines.map(([japanese, reading, meanings], i) =>
    word(`train-${i}`, 'pack-train', japanese, reading, meanings),
  );
  if (long) Object.assign(train[0], longWord);
  const packs = [{ id: 'pack-train', name: 'Last train home', description: '', starter: false }];
  const words = [...train];
  others.forEach(([name, ...entries], i) => {
    const id = `pack-${i + 1}`;
    packs.push({ id, name, description: '', starter: false });
    entries.forEach((entry, j) => {
      const [japanese, reading, meaning] = entry.split('|');
      words.push(word(`${id}-${j}`, id, japanese, reading, meaning));
    });
  });
  const examples = lines.map(([japanese, , , sentence, translation], i) => {
    const [before, after] = sentence.split(japanese);
    return exampleSchema.parse({
      id: `line-${i}`,
      japanese: sentence,
      translation,
      vocabularyIds: [`train-${i}`],
      targetVocabularyId: `train-${i}`,
      targetSurface: japanese,
      segments: [
        ...(before ? [{ text: before, blank: false, acceptedAnswers: [] }] : []),
        { text: japanese, blank: true, acceptedAnswers: [japanese] },
        { text: after, blank: false, acceptedAnswers: [] },
      ],
      distractors: lines
        .filter((_, j) => j !== i)
        .slice(0, 3)
        .map(([other]) => other),
    });
  });
  const config = {
    ...defaultConfig,
    adaptive: false,
    maxRetries: 0,
    count: 10,
    exercises: ['ja-en-type' as const],
  };
  const order: ExerciseId[] = ['ja-en-type', 'reading', 'ja-en-type'];
  const make = (id: string, exercises: ExerciseId[], start: number): Session => ({
    id,
    config: {
      ...config,
      exercises: [...new Set(exercises)],
      count: exercises.length,
      packIds: ['pack-train'],
      packActivity: 'preparation',
    },
    seed: 1,
    questions: exercises.map((exercise, i) => {
      const question = registry[exercise].generate(
        train[i % 10],
        train,
        seeded(i + 3),
        config,
        10,
        long ? [] : examples,
      );
      return { ...question, id: `${id}-${i}`, phase: 'initial' as const };
    }),
    index: 0,
    resolved: [],
    hintedQuestionIds: [],
    planned: exercises.length,
    status: 'active',
    startedAt: at(start),
  });
  const attempts: Attempt[] = [];
  const answer = (session: Session, count: number, wrong: number[], start: number) =>
    session.questions.slice(0, count).forEach((q, i) => {
      const correct = !wrong.includes(i);
      attempts.push({
        id: `${q.id}-attempt`,
        sessionId: session.id,
        vocabularyId: q.targets[0].id,
        questionId: q.id,
        exercise: q.exercise,
        variant: q.exercise,
        skill: q.skill,
        prompt: q.prompt,
        expected: q.expected,
        answer: correct ? q.expected[0] : 'platform',
        result: correct ? 'correct' : 'incorrect',
        hint: false,
        reveal: false,
        durationMs: 4000,
        timestamp: at(start - i),
      });
    });
  const finished = make(
    'finished',
    Array.from({ length: 10 }, (_, i) => order[i % 3]),
    60,
  );
  Object.assign(finished, { status: 'completed', index: 9, endedAt: at(40) });
  finished.resolved = finished.questions.map((q) => q.targets[0].id);
  answer(finished, 10, [3, 7], 58);
  return { packs, words, examples, sessions: [finished], attempts, config, make, answer };
}
type Fixture = ReturnType<typeof appearanceFixture>;

/** Puts the library into a fresh browser and, when given, one ongoing session of these exercises
 *  whose fourth question is on screen. */
export async function seedAppearance(
  page: Page,
  {
    exercises,
    fixture = appearanceFixture(),
  }: { exercises?: ExerciseId[]; fixture?: Fixture } = {},
) {
  const { packs, words, examples, sessions, attempts } = fixture;
  if (exercises) {
    const active = fixture.make('active', exercises, 10);
    if (exercises.length > 3) {
      fixture.answer(active, 3, [1], 9);
      active.index = 3;
    }
    sessions.push(active);
  }
  const learning = {
    version: 1,
    preferences: {
      groupSize: 10,
      objective: 'balanced',
      retrieval: 'typed',
      includePrevious: false,
    },
    packId: 'pack-train',
    groups: [
      {
        id: 'group-1',
        wordIds: words.slice(0, 10).map(({ id }) => id),
        introduced: Object.fromEntries(
          words
            .slice(0, 10)
            .map(({ id }) => [id, { source: 'discovered', familiarity: 'familiar' }]),
        ),
        phase: 'complete',
        sessionIds: [],
      },
    ],
  };
  await page.goto('/');
  await page.getByRole('heading', { name: 'Home', exact: true }).waitFor();
  await page.evaluate(
    (rows) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('kotoba');
        open.onsuccess = () => {
          const tx = open.result.transaction(Object.keys(rows), 'readwrite');
          for (const [name, list] of Object.entries(rows))
            for (const row of list) tx.objectStore(name).put(row);
          tx.oncomplete = () => {
            open.result.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    { packs, words, examples, sessions, attempts, packLearning: [learning] } as Record<
      string,
      object[]
    >,
  );
}

/** Chooses a design before the application starts, as this device would remember it. */
export const useDesign = (page: Page, design: Design, changes: Partial<Preferences> = {}) =>
  page.addInitScript(
    (value) => {
      if (!sessionStorage.getItem('appearance-seeded')) {
        sessionStorage.setItem('appearance-seeded', '1');
        localStorage.setItem('kotoba.appearance', value);
      }
    },
    JSON.stringify({ design, changes: { [design]: changes } }),
  );

export const chosen = designs.filter((design) => design !== 'classic');
export const ten = (exercise: ExerciseId): ExerciseId[] =>
  Array.from({ length: 10 }, () => exercise);
export const settings = '/settings?section=appearance';
export const root = (page: Page) => page.locator('html');

/** Nothing leaves the screen sideways, and no visible text control is cut off. */
export async function contained(page: Page, label: string) {
  const problems = await page.evaluate(() => {
    const found: string[] = [];
    const width = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth > width)
      found.push(`page ${document.documentElement.scrollWidth}`);
    for (const element of document.querySelectorAll<HTMLElement>(
      '.main :is(button, a, input, select, h1, h2, h3, p, .question-prompt, .feedback, .panel), .sidebar :is(a, button)',
    )) {
      const box = element.getBoundingClientRect();
      if (
        !box.width ||
        element.closest('.sr-only, [aria-hidden="true"], .vocabulary-table, [role="tablist"]')
      )
        continue;
      if (box.left < -1 || box.right > width + 1)
        found.push(
          `${element.tagName}.${element.className} ${Math.round(box.left)}–${Math.round(box.right)}`,
        );
      if (
        element.matches('button, a.btn') &&
        element.scrollWidth > element.clientWidth + 1 &&
        getComputedStyle(element).overflowX !== 'visible'
      )
        found.push(`cut ${element.textContent}`);
    }
    return found.slice(0, 5);
  });
  expect(problems, label).toEqual([]);
}
export const open = async (page: Page, path: string) => {
  await page.goto(path);
  await expect(page.locator('.page-workspace > *').first()).toBeVisible();
  await expect(page.getByText('Opening page…')).toHaveCount(0);
};
