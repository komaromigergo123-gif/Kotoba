import { beforeEach, expect, it } from 'vitest';
import { db } from '../db/database';
import { starterWords } from '../domain/starter';
import { generationPreview, generationPrompt, parseGeneration } from './generation';
import { commitImport, createBackup, validateBackup } from '../transfer/files';
import { content, checkedSnapshot, snapshotDelta } from '../sync/snapshot';
import { defaultConfig } from '../domain/models';
import { selectPool } from '../practice/engine';
import { vocabularyWeight } from '../practice/policy';
import { effectiveDifficulty, wordMetrics } from '../analytics/metrics';
import { attempt } from '../test-fixtures';

const entry = {
  japanese: '橋',
  reading: 'はし',
  meanings: ['bridge'],
  sentence: '橋を渡ります。',
  translation: 'I cross the bridge.',
  notes: '',
};
beforeEach(async () => {
  await db.delete();
  await db.open();
});
it('validates untrusted JSON before any library mutation', async () => {
  expect(parseGeneration('```json\n' + JSON.stringify({ words: [entry] }) + '\n```')).toEqual([
    entry,
  ]);
  for (const value of [
    '{}',
    '{',
    'x'.repeat(2_000_001),
    JSON.stringify({ words: Array.from({ length: 201 }, () => entry) }),
    JSON.stringify({ words: [{ ...entry, reading: 'bridge' }] }),
    JSON.stringify({ words: [{ ...entry, sentence: '' }] }),
    JSON.stringify({ words: [entry], token: 'unexpected' }),
  ])
    expect(() => parseGeneration(value)).toThrow();
  expect(await db.words.count()).toBe(0);
});
it('reuses duplicate resolution and transactionally remaps sentences to the chosen stable identity', async () => {
  const word = {
    ...starterWords()[0],
    id: 'bridge',
    japanese: entry.japanese,
    reading: entry.reading,
    meanings: entry.meanings,
    packIds: [],
    manuallyDifficult: true,
    familiarity: 'partial' as const,
  };
  await db.words.put(word);
  const preview = await generationPreview([entry], 'Fantasy');
  expect(preview.rows[0]).toMatchObject({ kind: 'duplicate', action: 'skip', targetId: word.id });
  preview.rows[0].action = 'update';
  await commitImport(preview);
  expect(await db.words.count()).toBe(1);
  expect(await db.words.get(word.id)).toMatchObject({
    manuallyDifficult: true,
    familiarity: 'partial',
  });
  expect((await db.examples.toArray())[0].vocabularyIds).toEqual([word.id]);
  const separate = await generationPreview(
    [{ ...entry, meanings: ['a distinct authored sense'] }],
    'Fantasy',
  );
  separate.rows[0].action = 'new';
  await commitImport(separate);
  expect(await db.words.count()).toBe(2);
});
it('preserves manual flags in validated backups, synchronization and conflict snapshots without changing evidence', async () => {
  const word = { ...starterWords()[0], id: 'manual', packIds: [], manuallyDifficult: true };
  await db.words.put(word);
  const old = await createBackup();
  expect(content({ ...old, version: 5 })).toBe(content(old));
  expect(validateBackup(old).words[0].manuallyDifficult).toBe(true);
  expect(checkedSnapshot(old).words[0].manuallyDifficult).toBe(true);
  await db.words.update(word.id, { manuallyDifficult: false });
  const next = await createBackup();
  expect(content(old)).not.toBe(content(next));
  expect(snapshotDelta(old, next).tables.words.upsert).toMatchObject([
    { manuallyDifficult: false },
  ]);
  expect(selectPool([word], [], { ...defaultConfig, selection: 'weak' })).toEqual([word]);
  const measured = wordMetrics([
    attempt(1, { result: 'incorrect' }),
    attempt(2, { result: 'incorrect' }),
  ]);
  expect(vocabularyWeight(word, measured, { ...defaultConfig, selection: 'mixed' })).toBe(4);
  expect(
    vocabularyWeight({ ...word, manuallyDifficult: false }, measured, {
      ...defaultConfig,
      selection: 'mixed',
    }),
  ).toBe(4);
  expect(effectiveDifficulty({ ...word, manuallyDifficult: false }, wordMetrics([]))).toBe(false);
  expect(await db.attempts.count()).toBe(0);
});
it('bounds prompt context and avoids unsupported source claims', () => {
  const prompt = generationPrompt(
    { description: 'Zelda', count: 50, level: 'intermediate', context: '' },
    Array.from({ length: 501 }, (_, i) => `word-${i}`),
  );
  expect(prompt).toContain('Do not claim');
  expect(prompt).not.toContain('word-500');
});
