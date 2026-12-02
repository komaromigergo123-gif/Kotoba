import { readFileSync } from 'node:fs';
import { beforeEach, expect, it } from 'vitest';
import { db } from '../db/database';
import { deleteFolder, movePack, saveFolder } from '../db/folders';
import { defaultConfig, defaultSettings, type Word } from '../domain/models';
import { startSession, submitAnswer } from '../practice/engine';
import { content, snapshotDelta } from '../sync/snapshot';
import { createBackup, restoreBackup, validateBackup } from './files';
import { makeNativePack, nativePackSchema } from './packFormat';
import {
  combineNewRows,
  importPack,
  previewPackFile,
  previewPackJSON,
  reviewPack,
} from './packImport';

const load = (name: string) => JSON.parse(readFileSync(name, 'utf8'));
const file = load('examples/multiple-meanings.kotoba.json');
const first = file.vocabulary[0];
const review = (vocabulary: unknown[], words: Word[] = []) =>
  reviewPack({ name: 'Test pack', vocabulary }, words);
beforeEach(async () => {
  await db.delete();
  await db.open();
  await db.settings.put(defaultSettings);
});

it('round trips a native pack with accepted answers and the right example for each meaning', async () => {
  const id = await importPack(previewPackJSON(JSON.stringify(file), []));
  const [word] = await db.words.toArray();
  await db.words.update(word.id, {
    familiarity: 'familiar',
    manuallyDifficult: true,
    archived: true,
  });
  const result = await makeNativePack(id);
  expect(
    result.vocabulary[0].meanings.map((sense) => [
      sense.meaning,
      sense.acceptedAnswers,
      sense.examples?.[0].translation,
    ]),
  ).toEqual(
    first.meanings.map((sense: (typeof first.meanings)[number]) => [
      sense.meaning,
      sense.acceptedAnswers,
      sense.examples[0].translation,
    ]),
  );
  expect(JSON.stringify(result)).not.toMatch(
    /familiarity|manuallyDifficult|archived|packIds|meaningId/,
  );
  await db.words.clear();
  await db.examples.clear();
  const secondId = await importPack(previewPackJSON(JSON.stringify(result), []));
  expect(await makeNativePack(secondId)).toEqual(result);
});

it('rejects invalid envelopes, forbidden metadata and broken completion, and supports excluding a row', async () => {
  expect(() => previewPackJSON(JSON.stringify({ ...file, version: 123 }), [])).toThrow();
  expect(() => previewPackJSON(JSON.stringify({ ...file, account: 'private' }), [])).toThrow();
  const bad = {
    ...first,
    meanings: [
      {
        meaning: 'to hang',
        examples: [
          {
            japanese: '掛ける。',
            translation: 'Hang it.',
            targetSurface: '掛ける',
            segments: [{ text: 'wrong', blank: true, acceptedAnswers: [] }],
          },
        ],
      },
    ],
  };
  const preview = review([bad, first]);
  expect(preview.rows.map((row) => row.status)).toEqual(['invalid', 'new']);
  await expect(importPack(preview)).rejects.toThrow(/invalid rows/);
  expect(await db.packs.count()).toBe(0);
  preview.rows[0].excluded = true;
  await importPack(preview);
  expect(await db.words.count()).toBe(1);
});

it('checks the whole library and distinguishes exact, uncertain, new, archived and internal matches', async () => {
  await importPack(review([first]));
  const [existing] = await db.words.toArray();
  const meaning = (value: string) => ({
    japanese: first.japanese,
    reading: first.reading,
    meanings: [{ meaning: value }],
  });
  const result = (entry: unknown, words = [existing]) => review([entry], words).rows[0];
  expect(result(meaning(' HANG. '))).toMatchObject({ status: 'existing', action: 'skip' });
  expect(result(meaning('make a phone call'))).toMatchObject({ status: 'review', action: 'skip' });
  expect(result(meaning('to hang a coat'))).toMatchObject({ status: 'meaning', action: 'skip' });
  expect(result({ ...meaning('to wash'), reading: 'あらう' }).status).toBe('new');
  expect(result({ ...meaning('hang'), reading: 'あらう' }).status).toBe('review');
  expect(result(meaning('hang'), [{ ...existing, archived: true }]).status).toBe('review');
  expect(review([first, meaning('a different sense')]).rows[1]).toMatchObject({
    withinFile: true,
    status: 'review',
  });
  expect(result(first, [existing, { ...existing, id: 'legacy' }]).status).toBe('review');
});

it('adds a sense and links the same identity without changing saved questions, attempts or word learning flags', async () => {
  const { japanese, reading, meanings } = first;
  const oldPack = await importPack(review([{ japanese, reading, meanings: [meanings[0]] }]));
  const [word] = await db.words.toArray();
  await db.words.update(word.id, { manuallyDifficult: true, familiarity: 'familiar' });
  const session = await startSession({
    ...defaultConfig,
    exercises: ['ja-en-type'],
    adaptive: false,
    count: 2,
  });
  await submitAnswer(session.id, word.id, 'hang', { hint: false, durationMs: 1 });
  const before = await createBackup();
  const preview = review([first], await db.words.toArray());
  preview.rows[0].action = 'add-and-link';
  const id = await importPack(preview);
  const updated = await db.words.get(word.id);
  expect(updated).toMatchObject({
    manuallyDifficult: true,
    familiarity: 'familiar',
    packIds: [oldPack, id],
  });
  expect(updated?.meanings).toHaveLength(3);
  expect(await db.words.count()).toBe(1);
  expect(await db.attempts.toArray()).toEqual(before.attempts);
  expect(await db.sessions.toArray()).toEqual(before.sessions);
  expect(before.sessions[0].questions[0].expected).not.toContain('to call');
  const stale = review([{ japanese: '空', reading: 'そら', meanings: [{ meaning: 'sky' }] }]);
  await importPack(stale);
  await expect(importPack(stale)).rejects.toThrow(/library or import selection changed/);
});

it('validates catalogue entries and imports them through the same preview', async () => {
  const index = load('public/packs/index.json');
  expect(index.packs.length).toBeGreaterThan(0);
  for (const card of index.packs) {
    const source = load(`public/packs/${card.file}`);
    const value = nativePackSchema.parse(source);
    expect(card).toMatchObject({
      name: value.name,
      description: value.description,
      wordCount: value.vocabulary.length,
    });
    await importPack(previewPackJSON(JSON.stringify(value), await db.words.toArray()));
  }
  expect(await db.packs.count()).toBe(index.packs.length);
});

it('accepts a legacy CSV as a pack source', async () => {
  const csv = new File(['japanese,reading,meanings\n空,そら,"[""sky""]"'], 'sky.csv');
  const preview = await previewPackFile(csv);
  expect(preview.rows[0]).toMatchObject({
    status: 'new',
    entry: { japanese: '空', reading: 'そら' },
  });
  await importPack(preview);
  expect(await db.packs.count()).toBe(1);
});

it('moves, renames, syncs and removes folders while preserving pack recency and legacy backups', async () => {
  const pack = await importPack(review([first]));
  const before = await createBackup();
  const { folders: _folders, ...legacy } = before;
  expect(content(validateBackup({ ...legacy, version: 8 }))).toBe(content(before));
  await db.packs.update(pack, { lastLearningAt: '2026-12-01T10:00:00Z' });
  await saveFolder('Before', 'folder');
  await movePack(pack, 'folder');
  await saveFolder('After', 'folder');
  const grouped = await createBackup();
  expect(snapshotDelta(before, grouped).tables.folders).toEqual({
    upsert: [{ id: 'folder', name: 'After' }],
    remove: [],
  });
  await deleteFolder('folder');
  expect(await db.packs.get(pack)).toMatchObject({ lastLearningAt: '2026-12-01T10:00:00Z' });
  expect((await db.packs.get(pack))?.folderId).toBeUndefined();
  expect(await db.words.count()).toBe(1);
  await restoreBackup(grouped);
  expect(await db.folders.get('folder')).toEqual({ id: 'folder', name: 'After' });
  expect((await db.packs.get(pack))?.folderId).toBe('folder');
});

it('combines same-form rows explicitly while keeping different readings separate', async () => {
  const alternate = { ...first, meanings: [{ meaning: 'to multiply' }] };
  const differentReading = { ...first, reading: 'けける', meanings: [{ meaning: 'another term' }] };
  const model = review([first, alternate, differentReading]);
  expect(model.rows.map((row) => row.status)).toEqual(['new', 'review', 'new']);
  const id = await importPack(combineNewRows(model));
  const result = await makeNativePack(id);
  expect(result.vocabulary).toHaveLength(2);
  expect(result.vocabulary[0].meanings.map((meaning) => meaning.meaning)).toContain('to multiply');
});
