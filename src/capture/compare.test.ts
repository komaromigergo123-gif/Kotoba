import { beforeEach, describe, expect, it } from 'vitest';
import { db, initialize } from '../db/database';
import { exampleSchema, wordSchema, type Word } from '../domain/models';
import { acceptedAnswersOf, meaningsOf } from '../domain/meanings';
import { additionsTo, defaultAdditions, mergeAdditions } from './compare';
import { captureCandidates, saveCapture } from './service';

// v0.17.0 (issue #22, 52A): Add word found an entry; nothing typed is lost silently, nothing saved
// is removed.
const t = '2024-01-01T00:00:00.000Z';
const word = (id: string, extra: Partial<Word>) =>
  wordSchema.parse({
    id,
    japanese: '救う',
    reading: 'すくう',
    meanings: ['save (someone)'],
    createdAt: t,
    updatedAt: t,
    ...extra,
  });
const existing = word('old', {
  meaningDetails: [
    { id: 'sense-save', meaning: 'save (someone)', acceptedAnswers: ['save'] },
    { id: 'word-answers', meaning: 'Other accepted answers', acceptedAnswers: ['help'] },
  ],
  notes: 'Saved note',
  tags: ['verb'],
  packIds: ['a'],
});
const typed = word('new', {
  meanings: ['Save (someone)', 'rescue'],
  meaningDetails: [
    { id: 'n1', meaning: 'Save (someone)', acceptedAnswers: [] },
    { id: 'n2', meaning: 'rescue', acceptedAnswers: [] },
    { id: 'word-answers', meaning: 'Other accepted answers', acceptedAnswers: ['save', 'aid'] },
  ],
  acceptedJapanese: ['すくう'],
  notes: 'Typed note',
  source: 'Book',
  tags: ['verb', 'story'],
  packIds: ['b'],
});
const sentence = exampleSchema.parse({
  id: 's1',
  japanese: '人を救う。',
  translation: 'Save people.',
  vocabularyIds: ['new'],
  segments: [],
});

describe('comparison', () => {
  it('lists only what the saved entry lacks and never preselects a replacement', () => {
    const additions = additionsTo(existing, typed, [sentence]);
    expect(additions.map(({ key }) => key)).toEqual([
      'meaning:rescue',
      'answer:aid',
      'variant:すくう',
      'tag:story',
      'note',
      'source',
      'sentence:s1',
    ]);
    expect(additions.find(({ field }) => field === 'note')?.replaces).toBe('Saved note');
    expect(defaultAdditions(additions)).not.toContain('note');
    expect(additionsTo(existing, existing)).toEqual([]);
  });
  it('merges the selected additions and keeps identity, senses, links and everything saved', () => {
    const additions = additionsTo(existing, typed);
    const merged = mergeAdditions(existing, typed, additions, defaultAdditions(additions));
    expect(merged.id).toBe('old');
    expect(merged.meanings).toEqual(['save (someone)', 'rescue']);
    expect(meaningsOf(merged)[0]).toMatchObject({ id: 'sense-save', acceptedAnswers: ['save'] });
    expect(acceptedAnswersOf(merged)).toEqual(['save', 'help', 'aid']);
    expect(merged).toMatchObject({ notes: 'Saved note', source: 'Book', tags: ['verb', 'story'] });
    expect(mergeAdditions(existing, typed, additions, [])).toEqual(existing);
    expect(mergeAdditions(existing, typed, additions, ['note']).notes).toBe('Typed note');
  });
});

describe('saving into the existing entry', () => {
  beforeEach(async () => {
    await db.delete();
    await db.open();
    await initialize();
    await db.packs.bulkAdd([
      { id: 'a', name: 'A', description: '', starter: false, wordOrder: ['old'] },
      { id: 'b', name: 'B', description: '', starter: false, wordOrder: [] },
    ]);
    await db.words.add(existing);
  });
  it('stores the merged entry in the chosen pack without adding a second one', async () => {
    const [compared] = await captureCandidates(typed);
    const additions = additionsTo(compared, typed);
    const merged = mergeAdditions(compared, typed, additions, ['meaning:rescue']);
    await saveCapture(typed, ['b'], '', 'old', { compared, merged });
    const words = await db.words.toArray();
    expect(words).toHaveLength(1);
    expect(words[0].meanings).toEqual(['save (someone)', 'rescue']);
    expect(words[0].packIds.sort()).toEqual(['a', 'b']);
    expect(words[0].notes).toBe('Saved note');
  });
  it('refuses a comparison made against an entry that changed since, writing nothing', async () => {
    const [compared] = await captureCandidates(typed);
    await db.words.update('old', { notes: 'Changed elsewhere' });
    await expect(
      saveCapture(typed, ['b'], '', 'old', { compared, merged: { ...compared, notes: 'x' } }),
    ).rejects.toThrow('changed');
    expect((await db.words.get('old'))?.notes).toBe('Changed elsewhere');
    expect((await db.packs.get('b'))?.wordOrder).toEqual([]);
  });
});
