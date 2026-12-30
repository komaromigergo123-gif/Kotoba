import { beforeEach, describe, expect, it } from 'vitest';
import { guidedFixture } from '../guided/fixture';
import { packLearningSchema } from '../guided/models';
import { db, deletePack } from '../db/database';
import { movePack, saveFolder } from '../db/folders';
import { defaultSettings, type Word } from '../domain/models';
import { createBackup } from '../backup/snapshot';
import { restoreBackup } from '../backup/restore';
import { makeNativePack } from './packFormat';
import {
  importPack,
  importPackWithReceipt,
  previewPackFile,
  reviewPack,
  type PackPreview,
} from './packImport';

// A35: linking existing vocabulary keeps the pack's authored content; exact repeats reuse a pack.
const sentence = (japanese: string, translation: string, extra: object = {}) => ({
  japanese,
  translation,
  ...extra,
});
const water = (examples: object[] = [], general: object[] = []) => ({
  japanese: '水',
  reading: 'みず',
  meanings: [{ meaning: 'water', examples }],
  examples: general,
});
const pack = (vocabulary: unknown[], name = 'Synthetic pack') => ({ name, vocabulary });
const preview = async (vocabulary: unknown[], name?: string): Promise<PackPreview> =>
  reviewPack(pack(vocabulary, name), await db.words.toArray(), await db.examples.toArray());
const linkAll = (p: PackPreview) => ({
  ...p,
  rows: p.rows.map((row) =>
    row.status === 'existing' ? { ...row, action: 'link' as const } : row,
  ),
});

beforeEach(async () => {
  await db.delete();
  await db.open();
  await db.settings.put(defaultSettings);
});

describe('existing-word merge', () => {
  it('enriches a learned pack in place without replacing edits, progress or exam history', async () => {
    const { words, packs, attempts, sessions } = guidedFixture(5);
    const word = words[2];
    const packId = packs[0].id;
    const meaning = word.meanings[0];
    const detail = { id: 'existing-sense', meaning, acceptedAnswers: [] };
    Object.assign(word, {
      notes: 'My note',
      meaningDetails: [detail],
      difficultyRecovery: { enabled: true, markedAt: word.createdAt },
    });
    const example = {
      id: 'my-example',
      segments: [],
      vocabularyIds: [word.id],
      targetVocabularyId: word.id,
      meaningId: detail.id,
      japanese: word.japanese + 'です。',
      translation: 'Original.',
    };
    const journey = packLearningSchema.parse({
      version: 1,
      packId,
      preferences: { includePrevious: true },
      groups: [
        {
          id: 'started',
          wordIds: words.map((w) => w.id),
          introduced: { [word.id]: { source: 'discovered' } },
          phase: 'discover',
          sessionIds: [],
        },
      ],
    });
    sessions[0].officialExam = { packId, contents: 'earlier syllabus' };
    await db.words.bulkPut(words);
    await db.packs.bulkPut(packs);
    await db.examples.put(example);
    await db.attempts.bulkPut(attempts);
    await db.sessions.bulkPut(sessions);
    await db.packLearning.put(journey);
    const update = {
      japanese: word.japanese,
      reading: word.reading,
      notes: 'Imported',
      meanings: [{ meaning, examples: [sentence(word.japanese + 'ですか。', 'Question.')] }],
    };
    for (let i = 0; i < 2; i++) {
      const review = linkAll(await preview([update]));
      await importPack({ ...review, destination: { packId } });
    }
    expect(await db.words.count()).toBe(words.length);
    expect(await db.words.get(word.id)).toMatchObject({ ...word, updatedAt: expect.any(String) });
    expect(await db.examples.count()).toBe(2);
    expect(await db.examples.get(example.id)).toEqual(example);
    expect((await db.examples.toArray()).find((e) => e.translation === 'Question.')).toMatchObject({
      meaningId: detail.id,
      targetVocabularyId: word.id,
    });
    expect(await db.packLearning.get(packId)).toEqual(journey);
    expect(await db.sessions.bulkGet(sessions.map((s) => s.id))).toEqual(sessions);
    expect(await db.attempts.bulkGet(attempts.map((a) => a.id))).toEqual(attempts);
  });

  it('links an exact match and saves its general and sense-linked examples once', async () => {
    await importPack(await preview([water()]));
    const [word] = await db.words.toArray();
    const incoming = water(
      [sentence('水を飲む。', 'I drink water.', { targetSurface: '水' })],
      [sentence('水がある。', 'There is water.')],
    );
    const first = await preview([incoming], 'Second pack');
    expect(first.rows[0].status).toBe('existing');
    await importPack(linkAll(first));
    const examples = await db.examples.toArray();
    expect(examples).toHaveLength(2);
    const linked = examples.find((e) => e.translation === 'I drink water.')!;
    const updated = (await db.words.get(word.id))!;
    expect(linked.meaningId).toBe(updated.meaningDetails?.[0].id);
    expect(examples.find((e) => e.translation === 'There is water.')?.meaningId).toBeUndefined();
    // Repeating the link into another pack adds nothing twice.
    await importPack(linkAll(await preview([incoming], 'Third pack')));
    expect(await db.examples.count()).toBe(2);
  });

  it('keeps distinct contextual authoring of the same sentence', async () => {
    await importPack(await preview([water()]));
    const blank = (answers: string[]) =>
      sentence('水を飲む。', 'I drink water.', {
        targetSurface: '水',
        segments: [
          { text: '水', blank: true, acceptedAnswers: answers },
          { text: 'を飲む。', blank: false, acceptedAnswers: [] },
        ],
      });
    await importPack(linkAll(await preview([water([blank(['水'])])], 'A')));
    await importPack(linkAll(await preview([water([blank(['水', 'みず'])])], 'B')));
    expect(await db.examples.count()).toBe(2);
  });

  it('materializes a stable sense ID for a legacy meaning and merges accepted answers', async () => {
    const t = new Date().toISOString();
    const legacy: Word = {
      id: 'legacy-water',
      japanese: '水',
      reading: 'みず',
      readings: [],
      meanings: ['water'],
      acceptedJapanese: [],
      notes: '',
      source: '',
      tags: [],
      packIds: [],
      createdAt: t,
      updatedAt: t,
      archived: true,
    };
    await db.words.put(legacy);
    const entry = {
      ...water([sentence('水です。', 'It is water.', { targetSurface: '水' })]),
      meanings: [
        {
          meaning: 'water',
          acceptedAnswers: ['cold water'],
          examples: [sentence('水です。', 'It is water.', { targetSurface: '水' })],
        },
      ],
    };
    const p = await preview([entry]);
    expect(p.rows[0].status).toBe('review'); // Archived entries are reviewed, never relinked silently.
    p.rows[0].action = 'link';
    await importPack(p);
    const word = (await db.words.get(legacy.id))!;
    expect(word.archived).toBe(true);
    expect(word.meaningDetails).toEqual([
      { id: expect.any(String), meaning: 'water', acceptedAnswers: ['cold water'] },
    ]);
    expect((await db.examples.toArray())[0].meaningId).toBe(word.meaningDetails![0].id);
  });

  it('requires an explicit choice when several existing meanings match', async () => {
    await importPack(
      await preview([
        {
          japanese: '掛ける',
          reading: 'かける',
          meanings: [
            { meaning: 'to hang', acceptedAnswers: ['put'] },
            { meaning: 'to place', acceptedAnswers: ['put'] },
          ],
        },
      ]),
    );
    const p = await preview([
      {
        japanese: '掛ける',
        reading: 'かける',
        meanings: [{ meaning: 'put', examples: [sentence('置く。', 'Put it.')] }],
      },
    ]);
    expect(p.rows[0].status).toBe('review');
    p.rows[0].action = 'link';
    await expect(importPack(p)).rejects.toThrow(/ambiguous imported meaning/);
    expect(await db.examples.count()).toBe(0);
    p.rows[0].senseMap = { 0: 1 };
    await importPack(p);
    const word = (await db.words.toArray())[0];
    expect((await db.examples.toArray())[0].meaningId).toBe(
      word.meaningDetails?.find((d) => d.meaning === 'to place')?.id,
    );
  });

  it('re-exported packs link back without duplicating authoring', async () => {
    const id = await importPack(
      await preview([
        water(
          [
            sentence('水を飲む。', 'I drink water.', {
              targetSurface: '水',
              segments: [
                { text: '水', blank: true, acceptedAnswers: ['水', 'みず'] },
                { text: 'を飲む。', blank: false, acceptedAnswers: [] },
              ],
            }),
          ],
          [sentence('水がある。', 'There is water.')],
        ),
      ]),
    );
    const exported = await makeNativePack(id);
    const before = await db.examples.toArray();
    await importPack(linkAll(await preview(exported.vocabulary, 'Re-import')));
    expect(await db.examples.toArray()).toEqual(before);
  });
});

describe('durable import receipts', () => {
  const source = () => [water([sentence('水を飲む。', 'I drink water.', { targetSurface: '水' })])];

  it('reuses the original pack for an exact repeat, including after reload and restore', async () => {
    await saveFolder('Study', 'study');
    const first = await importPackWithReceipt(await preview(source()), 'study');
    expect(first.reused).toBe(false);
    // A reload produces a fresh preview where the created word is now an existing match.
    const again = await importPackWithReceipt(await preview(source()), 'study');
    expect(again).toEqual({ packId: first.packId, reused: true });
    expect(await importPackWithReceipt(linkAll(await preview(source())), 'study')).toEqual({
      packId: first.packId,
      reused: true,
    });
    const backup = await createBackup();
    await db.delete();
    await db.open();
    await restoreBackup(backup);
    expect((await importPackWithReceipt(await preview(source()), 'study')).reused).toBe(true);
    expect(await db.packs.count()).toBe(1);
  });

  it('treats a different folder, an edited source or a separate-entry choice as a new import', async () => {
    await saveFolder('Study', 'study');
    const { packId } = await importPackWithReceipt(await preview(source()), 'study');
    expect((await importPackWithReceipt(await preview(source()))).reused).toBe(false);
    const edited = source();
    edited[0].meanings[0].examples.push(sentence('水だ。', 'It is water!'));
    expect((await importPackWithReceipt(await preview(edited), 'study')).reused).toBe(false);
    const separate = await preview(source());
    separate.rows[0].action = 'create';
    separate.rows[0].status = 'review';
    const created = await importPackWithReceipt(separate, 'study').catch((e: Error) => e);
    expect(created).not.toEqual({ packId, reused: true });
  });

  it('never lets an obsolete receipt block a legitimate import', async () => {
    await saveFolder('Study', 'study');
    await saveFolder('Other', 'other');
    const one = await importPackWithReceipt(await preview(source()), 'study');
    await movePack(one.packId, 'other');
    const two = await importPackWithReceipt(await preview(source()), 'study');
    expect(two.reused).toBe(false);
    await db.packs.update(two.packId, { name: 'Renamed' });
    const three = await importPackWithReceipt(await preview(source()), 'study');
    expect(three.reused).toBe(false);
    await deletePack(three.packId);
    const four = await importPackWithReceipt(linkAll(await preview(source())), 'study');
    expect(four.reused).toBe(false);
    expect((await importPackWithReceipt(await preview(source()), 'study')).reused).toBe(true);
    const [word] = await db.words.toArray();
    await db.words.update(word.id, {
      packIds: word.packIds.filter((id) => id !== four.packId),
    });
    expect((await importPackWithReceipt(await preview(source()), 'study')).reused).toBe(false);
  });

  it('applies receipts to spreadsheet pack sources', async () => {
    const csv = () => new File(['japanese,reading,meanings\n空,そら,"[""sky""]"'], 'sky.csv');
    const first = await importPackWithReceipt(await previewPackFile(csv()));
    const again = await importPackWithReceipt(await previewPackFile(csv()));
    expect(again).toEqual({ packId: first.packId, reused: true });
  });
});
