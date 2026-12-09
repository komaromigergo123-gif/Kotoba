import { refinementFixture } from './refinement-fixture';
import type { Page } from './fixtures';
import { registry, seeded } from '../src/practice/exercises';
import { packContents } from '../src/progression/policy';
import { defaultConfig } from '../src/domain/models';

/** A learned synthetic pack whose final exam is unlocked, with one earlier-format exam. */
export function examReadyFixture(words: number) {
  const fixture = refinementFixture();
  const original = fixture.words[0];
  fixture.words = Array.from({ length: words }, (_, i) => ({
    ...original,
    id: 'exam-word-' + i,
    japanese: original.japanese + i,
    meanings: ['exam meaning ' + i],
  }));
  const count = fixture.words.length;
  fixture.attempts = [];
  fixture.sessions = [];
  const config = { ...defaultConfig, adaptive: false, count, maxRetries: 0 };
  for (const [i, exercise] of (['ja-en-type', 'en-ja-type'] as const).entries()) {
    const questions = fixture.words.map((w) =>
      registry[exercise].generate(w, fixture.words, seeded(i + 1), config, count),
    );
    fixture.sessions.push({
      id: `evidence-${i}`,
      config,
      questions,
      seed: 1,
      startedAt: fixture.words[0].createdAt,
      endedAt: fixture.words[0].createdAt,
      status: 'completed',
      index: questions.length,
      resolved: [],
      hintedQuestionIds: [],
      planned: count,
    });
    for (const q of questions)
      fixture.attempts.push({
        id: q.id + i,
        sessionId: `evidence-${i}`,
        vocabularyId: q.targets[0].id,
        questionId: q.id,
        exercise,
        variant: exercise,
        skill: q.skill,
        prompt: q.prompt,
        expected: q.expected,
        answer: q.expected[0],
        result: 'correct',
        hint: false,
        reveal: false,
        durationMs: 1,
        timestamp: fixture.words[0].createdAt,
      });
  }
  fixture.sessions[0].officialExam = {
    packId: fixture.packs[0].id,
    contents: packContents(fixture.words, fixture.examples),
  };
  return fixture;
}

export async function seedPack(page: Page, fixture: ReturnType<typeof refinementFixture>) {
  await page.goto('/');
  await page.getByRole('heading', { name: 'Home', exact: true }).waitFor();
  await page.evaluate(
    (f) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('kotoba');
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction(
            [
              'words',
              'packs',
              'sessions',
              'attempts',
              'settings',
              'packLearning',
              'examples',
              'studyTime',
            ],
            'readwrite',
          );
          for (const name of ['words', 'packs', 'sessions', 'attempts', 'examples'] as const)
            for (const row of f[name]) tx.objectStore(name).put(row);
          tx.objectStore('settings').put(f.settings);
          if (f.sessions.some((s) => s.id === 'failed-final-exam'))
            tx.objectStore('studyTime').put({
              id: '2a204396-5902-47c6-9add-330a75356c5a',
              day: '2026-01-01',
              exercise: 'ja-en-type',
              packId: f.packs[0].id,
              sessionId: 'failed-final-exam',
              durationMs: 762_000,
            });
          tx.objectStore('packLearning').put({
            version: 1,
            preferences: {
              groupSize: 10,
              objective: 'balanced',
              retrieval: 'typed',
              includePrevious: false,
            },
            packId: 'synthetic-pack',
            groups: [
              {
                id: 'introduced',
                wordIds: f.words.map((w) => w.id),
                introduced: Object.fromEntries(
                  f.words.map((w) => [w.id, { source: 'discovered', familiarity: 'familiar' }]),
                ),
                phase: 'complete',
                sessionIds: [],
                createdAt: f.words[0].createdAt,
              },
            ],
            updatedAt: f.words[0].createdAt,
          });
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    fixture,
  );
}

export async function rows<T>(page: Page, table: string) {
  return page.evaluate(
    (table) =>
      new Promise<T[]>((resolve, reject) => {
        const open = indexedDB.open('kotoba');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction(table);
          const get = tx.objectStore(table).getAll();
          get.onsuccess = () => resolve(get.result);
          get.onerror = () => reject(get.error);
          tx.oncomplete = () => db.close();
        };
      }),
    table,
  );
}
