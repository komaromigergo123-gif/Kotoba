import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db/database';
import { defaultSettings, type Example } from '../domain/models';
import { commitImport, previewRows, refreshPreview, ImportChangedError } from './files';

// A34: a spreadsheet preview is applied only to the destinations it showed.
const row = (id: string, japanese: string, notes = '') => ({
  id,
  japanese,
  reading: japanese === '水' ? 'みず' : 'そら',
  meanings: japanese === '水' ? '["water"]' : '["sky"]',
  notes,
});
const sentence = (id: string, wordId: string, translation = 'It is water.'): Example => ({
  id,
  japanese: '水です。',
  translation,
  vocabularyIds: [wordId],
  segments: [],
});

beforeEach(async () => {
  await db.delete();
  await db.open();
  await db.settings.put(defaultSettings);
  await commitImport(await previewRows([row('water', '水'), row('sky', '空')]));
});

const snapshot = async () => ({
  words: await db.words.orderBy('id').toArray(),
  examples: await db.examples.orderBy('id').toArray(),
  packs: await db.packs.toArray(),
});

describe('spreadsheet destinations are rechecked inside the write transaction', () => {
  it('rejects an overwrite after a later edit, then applies the refreshed confirmation', async () => {
    const preview = await previewRows([row('water', '水', 'from file')]);
    expect(preview.rows[0].action).toBe('update');
    await db.words.update('water', { notes: 'edited later', updatedAt: new Date().toISOString() });
    const before = await snapshot();
    const error = await commitImport(preview).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ImportChangedError);
    expect((error as ImportChangedError).rows).toEqual([2]);
    expect(await snapshot()).toEqual(before);
    const refreshed = await refreshPreview(preview);
    expect(refreshed.rows[0].changed).toBe(true);
    await commitImport(refreshed);
    expect((await db.words.get('water'))?.notes).toBe('from file');
  });

  it('rejects a deleted destination and a reused ID created after the preview', async () => {
    const overwrite = await previewRows([row('water', '水', 'x')]);
    await db.words.delete('water');
    await expect(commitImport(overwrite)).rejects.toThrow(ImportChangedError);
    const fresh = await previewRows([{ ...row('reused', '空', 'file'), meanings: '["heaven"]' }]);
    expect(fresh.rows[0].kind).toBe('duplicate');
    fresh.rows[0].action = 'new';
    await db.words.put({ ...(await db.words.get('sky'))!, id: 'reused' });
    await expect(commitImport(fresh)).rejects.toThrow(ImportChangedError);
    expect((await db.words.get('reused'))?.notes).toBe('');
  });

  it('shows sentence ID replacements and rejects a new collision', async () => {
    await db.examples.put(sentence('existing', 'water'));
    const preview = await previewRows([], [sentence('existing', 'water', 'Replaced.')]);
    expect(preview.sentenceReplacements).toEqual(['existing']);
    const collision = await previewRows([], [sentence('later', 'water')]);
    expect(collision.sentenceReplacements).toEqual([]);
    await db.examples.put(sentence('later', 'water', 'Written after preview.'));
    const error = await commitImport(collision).catch((e: unknown) => e);
    expect((error as ImportChangedError).sentences).toEqual(['later']);
    expect((await db.examples.get('later'))?.translation).toBe('Written after preview.');
    const refreshed = await refreshPreview(collision);
    expect(refreshed.sentenceReplacements).toEqual(['later']);
    await commitImport(preview);
    expect((await db.examples.get('existing'))?.translation).toBe('Replaced.');
  });

  it('ignores unrelated concurrent edits', async () => {
    const preview = await previewRows([row('water', '水', 'from file')]);
    await db.words.update('sky', { notes: 'unrelated', updatedAt: new Date().toISOString() });
    await commitImport(preview);
    expect((await db.words.get('water'))?.notes).toBe('from file');
    expect((await db.words.get('sky'))?.notes).toBe('unrelated');
  });

  it('rolls back a mixed import completely and keeps still-valid choices on refresh', async () => {
    const preview = await previewRows([
      row('water', '水', 'file water'),
      row('sky', '空', 'file sky'),
      { ...row('new-word', '空'), meanings: '["heavens"]' },
    ]);
    preview.rows[1].action = 'skip';
    preview.rows[2].action = 'new';
    await db.words.update('water', { notes: 'edited', updatedAt: new Date().toISOString() });
    const before = await snapshot();
    await expect(commitImport(preview)).rejects.toThrow(ImportChangedError);
    expect(await snapshot()).toEqual(before);
    const refreshed = await refreshPreview(preview);
    expect(refreshed.rows.map((r) => [r.action, !!r.changed])).toEqual([
      ['update', true],
      ['skip', false],
      ['new', false],
    ]);
  });
});
