import { beforeEach, expect, it } from 'vitest';
import { db, archiveWords, deleteWord, deleteWords } from '../db/database';
import { defaultConfig, defaultSettings, type Example } from '../domain/models';
import { startSession, submitAnswer, advance, selectPool } from '../practice/engine';
import { commitImport, previewRows } from './files';
import { createBackup, validateBackup } from '../backup/snapshot';
import { restoreBackup } from '../backup/restore';
import { importSummary, resolveDuplicates } from './duplicates';

const config = {
  ...defaultConfig,
  adaptive: false,
  maxRetries: 0,
  exercises: ['ja-en-type' as const],
  count: 1,
};
const water = {
  id: 'incoming',
  japanese: '水',
  reading: 'みず',
  meanings: '["water"]',
  packs: '["Incoming pack"]',
};
const sentence = (id: string, wordId = 'incoming'): Example => ({
  id,
  japanese: '水です。',
  translation: 'It is water.',
  vocabularyIds: [wordId],
  targetVocabularyId: wordId,
  targetSurface: '水',
  contextMeanings: ['water'],
  segments: [
    { text: '水', blank: true, acceptedAnswers: ['水'] },
    { text: 'です。', blank: false, acceptedAnswers: [] },
  ],
});
beforeEach(async () => {
  await db.delete();
  await db.open();
  await db.settings.put(defaultSettings);
});

it('permanently deletes archived vocabulary with history, retains unrelated history and restores its backup', async () => {
  await commitImport(
    await previewRows([
      { ...water, id: 'retained', packs: '["Original pack"]' },
      { ...water, id: 'other', japanese: '空', reading: 'そら', meanings: '["sky"]' },
    ]),
  );
  const first = await startSession({ ...config, wordIds: ['retained'] });
  await submitAnswer(first.id, 'retained', 'water', { hint: false, durationMs: 1 });
  await advance(first.id);
  const second = await startSession({ ...config, wordIds: ['other'] });
  await submitAnswer(second.id, 'other', 'sky', { hint: false, durationMs: 1 });
  const attempts = await db.attempts.toArray();
  const otherSession = await db.sessions.get(second.id);
  await archiveWords(['retained']);
  await deleteWord('retained');
  expect(await db.words.get('retained')).toBeUndefined();
  expect(await db.words.count()).toBe(1);
  expect(await db.attempts.toArray()).toEqual(attempts);
  expect(await db.sessions.get(second.id)).toEqual(otherSession);
  const history = (await db.sessions.get(first.id))!;
  expect(history.status).toBe('completed');
  expect(history.questions).toEqual(first.questions);
  expect(history.deletedVocabularyIds).toEqual(['retained']);
  const backup = await createBackup();
  expect(backup.version).toBe(16);
  expect(validateBackup(backup)).toEqual(backup);
  await restoreBackup(backup);
  expect(await db.words.get('retained')).toBeUndefined();
  expect(await db.attempts.toArray()).toEqual(attempts);
  expect(selectPool(await db.words.toArray(), attempts, config).map((w) => w.id)).toEqual([
    'other',
  ]);
  expect(() =>
    validateBackup({
      ...backup,
      sessions: backup.sessions.map((s) => ({ ...s, deletedVocabularyIds: undefined })),
    }),
  ).toThrow();
  expect(() => validateBackup({ ...backup, version: 2 })).toThrow();
  expect(() =>
    validateBackup({
      ...backup,
      sessions: backup.sessions.map((s) =>
        s.id === first.id ? { ...s, status: 'active' } : { ...s, status: 'completed' },
      ),
    }),
  ).toThrow();
});

it('removes targeted sentences, detaches other references and safely ends only affected active sessions', async () => {
  await commitImport(
    await previewRows([
      water,
      { ...water, id: 'other', japanese: '空', reading: 'そら', meanings: '["sky"]' },
    ]),
  );
  await db.examples.bulkAdd([
    sentence('targeted'),
    { ...sentence('retained', 'other'), vocabularyIds: ['incoming', 'other'] },
    {
      id: 'legacy',
      japanese: '水',
      translation: 'water',
      vocabularyIds: ['incoming'],
      segments: [],
    },
    {
      id: 'shared',
      japanese: '水と空',
      translation: 'water and sky',
      vocabularyIds: ['incoming', 'other'],
      segments: [],
    },
  ]);
  const active = await startSession({
    ...config,
    exercises: ['sentence-completion'],
    count: 2,
    wordIds: ['incoming'],
  });
  expect(active.questions[0].example?.id).toBe('targeted');
  await deleteWords(['incoming', 'nonexistent', 'incoming']);
  expect(await db.examples.get('targeted')).toBeUndefined();
  expect(await db.examples.get('legacy')).toBeUndefined();
  expect((await db.examples.get('retained'))?.vocabularyIds).toEqual(['other']);
  expect((await db.examples.get('retained'))?.targetVocabularyId).toBe('other');
  expect((await db.examples.get('shared'))?.vocabularyIds).toEqual(['other']);
  expect((await db.sessions.get(active.id))?.status).toBe('abandoned');
  expect(
    await submitAnswer(active.id, 'incoming', 'water', { hint: false, durationMs: 1 }),
  ).toBeUndefined();
  expect((await db.sessions.get(active.id))?.questions).toEqual(active.questions);
  expect(validateBackup(await createBackup())).toBeTruthy();
});

it('preserves a whole interrupted matching snapshot and unrelated targets when one practiced target is deleted', async () => {
  await commitImport(
    await previewRows([
      water,
      { ...water, id: 'other', japanese: '空', reading: 'そら', meanings: '["sky"]' },
    ]),
  );
  const session = await startSession({ ...config, exercises: ['matching'], count: 2 });
  const target = session.questions[0].targets[0];
  await submitAnswer(session.id, target.id, target.id, { hint: false, durationMs: 1 });
  const before = (await db.sessions.get(session.id))!;
  const attempts = await db.attempts.toArray();
  await deleteWord(target.id);
  const after = (await db.sessions.get(session.id))!;
  expect(after.status).toBe('abandoned');
  expect(after.questions).toEqual(before.questions);
  expect(after.questions[0].targets).toHaveLength(2);
  expect(after.resolved).toEqual(before.resolved);
  expect(await db.words.count()).toBe(1);
  expect(await db.attempts.toArray()).toEqual(attempts);
  expect(validateBackup(await createBackup())).toBeTruthy();
});

it('bulk overwrites restore archived entries and preserve IDs, creation dates, history and pack memberships while remapping sentences', async () => {
  await commitImport(await previewRows([{ ...water, id: 'retained', packs: '["Original pack"]' }]));
  const old = (await db.words.get('retained'))!;
  const s = await startSession(config);
  await submitAnswer(s.id, 'retained', 'water', { hint: false, durationMs: 1 });
  const attempts = await db.attempts.toArray();
  await archiveWords(['retained']);
  const preview = resolveDuplicates(
    await previewRows(
      [
        { ...water, meanings: '["drinking water"]' },
        { ...water, id: 'new', japanese: '空', reading: 'そら', meanings: '["sky"]' },
      ],
      [sentence('example')],
    ),
    'update',
  );
  expect(importSummary(preview)).toEqual({
    new: 1,
    overwrite: 1,
    skip: 0,
    invalid: 0,
    omitted: 0,
    unresolved: 0,
  });
  await commitImport(preview);
  const restored = (await db.words.get('retained'))!;
  expect(restored.archived).toBe(false);
  expect(restored.createdAt).toBe(old.createdAt);
  expect(restored.meanings).toEqual(['drinking water']);
  expect(restored.packIds).toHaveLength(2);
  expect(restored.packIds).toEqual(expect.arrayContaining(old.packIds));
  expect(await db.attempts.toArray()).toEqual(attempts);
  expect((await db.sessions.get(s.id))?.questions).toEqual(s.questions);
  expect((await db.examples.get('example'))?.vocabularyIds).toEqual(['retained']);
  expect((await db.examples.get('example'))?.targetVocabularyId).toBe('retained');
  expect(await db.words.get('incoming')).toBeUndefined();
});

it('bulk skipping links unambiguous contextual references without changing archived vocabulary or memberships', async () => {
  await commitImport(await previewRows([{ ...water, id: 'retained', packs: '["Original pack"]' }]));
  await archiveWords(['retained']);
  const old = await db.words.get('retained');
  const preview = resolveDuplicates(await previewRows([water], [sentence('skipped')]), 'skip');
  expect(preview.rows[0].targetId).toBe('retained');
  await commitImport(preview);
  expect(await db.words.get('retained')).toEqual(old);
  expect((await db.examples.get('skipped'))?.targetVocabularyId).toBe('retained');
  expect(await db.packs.count()).toBe(1);
  expect(selectPool(await db.words.toArray(), [], config)).toEqual([]);
});

it('requires individual ambiguous resolution for bulk overwrite and skip, never silently choosing the first', async () => {
  await commitImport(
    await previewRows([
      { ...water, id: 'one' },
      { ...water, id: 'two', meanings: '["Wednesday abbreviation"]' },
    ]),
  );
  let stale: Awaited<ReturnType<typeof previewRows>> | undefined;
  for (const action of ['update', 'skip'] as const) {
    const base = await previewRows([water], [sentence('ambiguous')]);
    expect(base.rows[0].targetId).toBeUndefined();
    const examples = await db.examples.toArray();
    // A34: a preview taken before the previous commit is stale and changes nothing.
    if (stale) {
      const reused = resolveDuplicates(stale, action);
      reused.rows[0].targetId = 'two';
      await expect(commitImport(reused)).rejects.toThrow(/changed after this preview/);
      expect(await db.examples.toArray()).toEqual(examples);
    }
    stale = base;
    const preview = resolveDuplicates(base, action);
    expect(importSummary(preview).unresolved).toBe(1);
    await expect(commitImport(preview)).rejects.toThrow(/unresolved duplicate/);
    expect(await db.examples.toArray()).toEqual(examples);
    preview.rows[0].targetId = 'two';
    await commitImport(preview);
    expect((await db.examples.get('ambiguous'))?.targetVocabularyId).toBe('two');
  }
});

it('creates separate entries even for stable-ID duplicates, remaps their context, and leaves invalid/new rows unchanged by bulk actions', async () => {
  await commitImport(await previewRows([water]));
  const preview = await previewRows(
    [
      water,
      { ...water, id: 'new', japanese: '空', reading: 'そら' },
      { ...water, id: 'invalid', reading: '' },
    ],
    [sentence('separate')],
  );
  const separate = resolveDuplicates(preview, 'new');
  expect(separate.rows.slice(1)).toEqual(preview.rows.slice(1));
  separate.rows = separate.rows.filter((r) => r.kind !== 'invalid');
  await commitImport(separate);
  expect(await db.words.count()).toBe(3);
  const id = (await db.examples.get('separate'))!.targetVocabularyId!;
  expect(id).not.toBe('incoming');
  expect(await db.words.get(id)).toBeDefined();
});

it('offers an explicit keep-archived overwrite option and rolls back every write for unresolved sentence references', async () => {
  await commitImport(await previewRows([{ ...water, id: 'retained' }]));
  await archiveWords(['retained']);
  const preview = resolveDuplicates(await previewRows([water]), 'update');
  preview.keepOverwrittenArchived = true;
  await commitImport(preview);
  expect((await db.words.get('retained'))?.archived).toBe(true);
  const before = await createBackup();
  const invalid = await previewRows(
    [{ ...water, id: 'fresh', japanese: '空', packs: '["Rollback pack"]' }],
    [sentence('invalid', 'missing')],
  );
  await expect(commitImport(invalid)).rejects.toThrow(/sentence references/);
  expect(await db.words.toArray()).toEqual(before.words);
  expect(await db.packs.toArray()).toEqual(before.packs);
  expect(await db.examples.toArray()).toEqual(before.examples);
});
