import { expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { db } from '../db/database';
import { starterWords } from '../domain/starter';
import { defaultConfig, defaultSettings } from '../domain/models';
import { attempt } from '../test-fixtures';
import { advance, startSession, submitAnswer } from './engine';
import { undoAnswer } from './undo';

// Vitest's fake IndexedDB only: never opens a browser profile or normal user storage.
it.skipIf(!process.env.KOTOBA_BENCHMARK)(
  'measures transactional corrections with 5,000 words and 50,000 synthetic attempts',
  async () => {
    await db.delete();
    await db.open();
    await db.settings.put(defaultSettings);
    const base = starterWords()[0];
    const words = Array.from({ length: 5000 }, (_, i) => ({
      ...base,
      id: `correction-fixture-${i}`,
      japanese: `合成語${i}`,
      meanings: [`synthetic meaning ${i}`],
      source: 'Explicitly synthetic correction benchmark',
      packIds: [],
    }));
    await db.words.bulkPut(words);
    await db.attempts.bulkPut(
      Array.from({ length: 50000 }, (_, i) =>
        attempt(i, {
          vocabularyId: words[i % 5000].id,
          sessionId: `synthetic-history-${Math.floor(i / 5000)}`,
          questionId: `synthetic-question-${i}`,
          skill: 'meaning',
        }),
      ),
    );
    const s = await startSession({
      ...defaultConfig,
      adaptive: false,
      exercises: ['ja-en-type'],
      count: 2,
      maxRetries: 0,
    });
    const q = s.questions[0];
    const start = performance.now();
    await submitAnswer(s.id, q.targets[0].id, q.expected[0], { hint: false, durationMs: 20 });
    const submitted = performance.now();
    await advance(s.id);
    const advanced = performance.now();
    expect(await undoAnswer('practice')).toBe(true);
    const undone = performance.now();
    expect(await db.attempts.count()).toBe(50000);
    expect(await db.words.count()).toBe(5000);
    expect(await db.corrections.count()).toBe(1);
    const result = {
      fixture: 'Synthetic fake IndexedDB only; 5,000 words / 50,000 attempts',
      node: process.version,
      submitWithCheckpointMs: submitted - start,
      advanceWithCheckpointMs: advanced - submitted,
      transactionalUndoMs: undone - advanced,
    };
    mkdirSync('artifacts', { recursive: true });
    writeFileSync(
      `artifacts/correction-performance-${process.env.KOTOBA_BENCHMARK}.json`,
      JSON.stringify(result, null, 2),
    );
    console.log(JSON.stringify(result));
    await db.delete();
  },
  120000,
);
