import { beforeEach, expect, it } from 'vitest';
import { db } from '../db/database';
import { starterWords } from '../domain/starter';
import { makeNativePack, packEntrySchema } from '../transfer/packFormat';
import { columns, previewRows } from '../transfer/files';
import { createBackup, validateBackup } from '../backup/snapshot';
import { changeTag, listTags, updateWordTags } from './tags';

const [alpha, beta] = starterWords();
beforeEach(async () => {
  await db.delete();
  await db.open();
  await db.words.bulkPut([
    { ...alpha, tags: ['探索'] },
    { ...beta, tags: ['ＥＸＰ'] },
  ]);
  await db.packs.put({ id: alpha.packIds[0], name: 'Sample', description: '', starter: false });
});

it('creates and normalizes tags and safely renames, merges, and removes associations', async () => {
  await changeTag({ kind: 'create', name: '  Cafe\u0301  ' });
  await expect(changeTag({ kind: 'create', name: 'CAFÉ' })).rejects.toThrow('already exists');
  await updateWordTags([alpha.id, beta.id], ['Café'], false);
  await changeTag({ kind: 'rename', name: '探索', to: '冒険' });
  await changeTag({ kind: 'merge', name: 'ＥＸＰ', to: '冒険' });
  expect(listTags(await db.words.toArray())).toEqual([
    { name: 'Café', count: 2 },
    { name: '冒険', count: 2 },
  ]);
  await updateWordTags([beta.id], ['CAFÉ'], true);
  await changeTag({ kind: 'delete', name: '冒険' });
  expect(await db.words.get(alpha.id)).toMatchObject({
    id: alpha.id,
    meanings: alpha.meanings,
    tags: ['Café'],
  });
  expect(await db.words.get(beta.id)).toMatchObject({
    id: beta.id,
    meanings: beta.meanings,
    tags: [],
  });
  expect(validateBackup(await createBackup()).settings[0].vocabularyTags).toEqual(['Café']);
  expect((await makeNativePack(alpha.packIds[0])).vocabulary[0].tags).toEqual(['Café']);
});

it('discards obsolete vocabulary properties in legacy files and exports the new schema', async () => {
  const legacy = { ...alpha, jlpt: 'retired', partOfSpeech: 'noun' };
  const old = { ...(await createBackup()), version: 11, words: [legacy] };
  expect(validateBackup(old).words[0]).toEqual(alpha);
  const preview = await previewRows([
    {
      japanese: '空',
      reading: 'そら',
      meanings: '["sky"]',
      tags: '["日常"]',
      jlpt: 'retired',
      part_of_speech: 'noun',
    },
  ]);
  expect(preview.rows[0].word).toMatchObject({ japanese: '空', tags: ['日常'] });
  expect(preview.rows[0].word).not.toHaveProperty('jlpt');
  expect(columns).not.toContain('part_of_speech');
  expect(columns).not.toContain('jlpt');
  expect(
    packEntrySchema.parse({
      japanese: '空',
      reading: 'そら',
      meanings: [{ meaning: 'sky' }],
      jlpt: 'N5',
      partOfSpeech: 'noun',
    }),
  ).toEqual({ japanese: '空', reading: 'そら', meanings: [{ meaning: 'sky' }] });
});
