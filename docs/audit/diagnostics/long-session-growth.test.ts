// Audit diagnostic (2026-12-10): per-answer write and synchronization cost in a long unlimited
// session. Every answer rewrites the whole session row and an undo checkpoint holding two more
// full copies of it; both tables are portable, so each answer's delta carries all three.
import { beforeEach, expect, it } from 'vitest';
import { db } from '../../../src/db/database';
import { defaultConfig, defaultSettings, type Config } from '../../../src/domain/models';
import { starterWords } from '../../../src/domain/starter';
import { advance, startSession, submitAnswer } from '../../../src/practice/engine';
import { createBackup } from '../../../src/backup/snapshot';
import { snapshotDelta } from '../../../src/sync/snapshot';

beforeEach(async () => {
  await db.delete();
  await db.open();
  await db.words.bulkAdd(starterWords());
  await db.settings.put(defaultSettings);
});

it('measures the per-answer delta as an unlimited session grows', async () => {
  const config: Config = {
    ...defaultConfig,
    adaptive: false,
    unlimited: true,
    exercises: ['ja-en-type'],
    maxRetries: 0,
  };
  const session = await startSession(config);
  const sizes: [number, number, number][] = [];
  for (let answered = 0; answered < 400; answered++) {
    const s = (await db.sessions.get(session.id))!;
    const q = s.questions[s.index];
    const before = answered % 100 === 99 ? await createBackup() : undefined;
    await submitAnswer(s.id, q.targets[0].id, q.expected[0], {
      hint: false,
      durationMs: 1000,
      questionId: q.id,
      revision: s.revision ?? 0,
    });
    if (before) {
      const after = await createBackup();
      const delta = JSON.stringify(snapshotDelta(before, after));
      const row = JSON.stringify(await db.sessions.get(s.id)).length;
      sizes.push([answered + 1, row, delta.length]);
    }
    await advance(s.id);
  }
  console.table(
    sizes.map(([answers, row, delta]) => ({ answers, sessionRowBytes: row, deltaBytes: delta })),
  );
  // The delta of a single answer grows with the session and is ~3x the session row.
  expect(sizes.at(-1)![2]).toBeGreaterThan(sizes[0][2] * 3);
});
