import { beforeEach, expect, it } from 'vitest';
import { db, initialize } from '../db/database';
import { createBackup, validateBackup } from '../backup/snapshot';
import { restoreBackup } from '../backup/restore';
import {
  freshGeneration,
  generationOf,
  generationOfContent,
  GENERATION_KEY,
  withFreshGeneration,
} from './generation';

beforeEach(async () => {
  await db.delete();
  await db.open();
  await initialize();
});

const row = {
  id: crypto.randomUUID(),
  exercise: 'reading' as const,
  day: '2026-12-03',
  durationMs: 1000,
};

it('writes format 15 and reads unmarked older ledgers as the initial generation', async () => {
  await db.studyTime.put(row);
  const b = await createBackup();
  expect(b.version).toBe(16);
  expect(generationOf(b)).toBeNull();
  expect(validateBackup({ ...b, version: 12 }).studyTime).toEqual([row]);
});

it('rejects a generation marker in an older format or with an empty value', async () => {
  const b = withFreshGeneration(await createBackup());
  expect(validateBackup(b).metadata.some((r) => r.key === GENERATION_KEY)).toBe(true);
  expect(() => validateBackup({ ...b, version: 12 })).toThrow('requires backup version 13');
  const empty = {
    ...b,
    metadata: [
      ...b.metadata.filter((r) => r.key !== GENERATION_KEY),
      { key: GENERATION_KEY, value: '' },
    ],
  };
  expect(() => validateBackup(empty)).toThrow('requires backup version 13');
});

it('restore keeps the file’s ledger, including older checkpoints, under a fresh generation', async () => {
  await db.studyTime.put(row);
  const file = withFreshGeneration(await createBackup());
  await db.studyTime.put({ ...row, durationMs: 9000 });
  await db.metadata.put(freshGeneration());
  const before = generationOf(await createBackup());
  await restoreBackup(file);
  const after = await createBackup();
  expect(after.studyTime).toEqual([row]);
  expect(generationOf(after)).not.toBe(generationOf(file));
  expect(generationOf(after)).not.toBe(before);
  expect(generationOf(after)).not.toBeNull();
});

it('reads the acknowledged generation from canonical sync content', async () => {
  const { content } = await import('../sync/snapshot');
  const { starterWords } = await import('../domain/starter');
  const b = await createBackup();
  // Text that looks like the marker inside a string value is escaped and never matches.
  b.words = [
    { ...starterWords()[0], packIds: [], notes: '{"key":"study-time-generation","value":"x"}' },
  ];
  expect(generationOfContent(content(b))).toBeNull();
  const marked = withFreshGeneration(b);
  expect(generationOfContent(content(marked))).toBe(generationOf(marked));
});
