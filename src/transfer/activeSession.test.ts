import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db/database';
import { defaultConfig, defaultSettings, wordSchema, type Example } from '../domain/models';
import { finalExamConfig } from '../progression/policy';
import { advance, startSession, submitAnswer } from '../practice/engine';
import { commitImport, previewRows, previewSpreadsheet, readImport } from './files';
import { undoImport } from './rollback';

// v0.17.1 (issue #23, 10): a committed import corrects the unanswered questions of a running
// session as a direct edit does. Synthetic data only.
const t = '2026-01-01T00:00:00.000Z';
const make = (id: string, japanese: string, reading: string, meaning: string) =>
  wordSchema.parse({
    id,
    japanese,
    reading,
    meanings: [meaning],
    packIds: ['pack'],
    createdAt: t,
    updatedAt: t,
  });
const words = [
  make('water', '水', 'みず', 'watr'),
  make('book', '本', 'ほん', 'book'),
  make('dog', '犬', 'いぬ', 'dog'),
];
const sentence: Example = {
  id: 'sentence',
  japanese: '水を飲む。',
  translation: 'I drink watr.',
  vocabularyIds: ['water'],
  targetVocabularyId: 'water',
  targetSurface: '水',
  segments: [
    { text: '水', blank: true, acceptedAnswers: ['水'] },
    { text: 'を飲む。', blank: false, acceptedAnswers: [] },
  ],
};
const config = {
  ...defaultConfig,
  adaptive: false,
  exercises: ['ja-en-choice' as const],
  count: 3,
  maxRetries: 0,
};
const options = { hint: false, durationMs: 1 };
const session = async (id: string) => (await db.sessions.get(id))!;
const corrected = () =>
  readImport(new File(['id,meanings\nwater,"[""water""]"'], 'words.csv')).then(commitImport);
const label = (choices: { id: string; label: string }[]) =>
  choices.find((c) => c.id === 'water')?.label;

beforeEach(async () => {
  await db.delete();
  await db.open();
  await db.settings.put(defaultSettings);
  await db.packs.put({ id: 'pack', name: 'Basics', description: '', starter: false });
  await db.words.bulkPut(words);
  await db.examples.put(sentence);
});
afterEach(() => db.close());

describe('imports and a running session', () => {
  it('corrects current and future questions, keeps answers and order, and undoes both', async () => {
    const { id } = await startSession(config);
    const before = await session(id);
    // Answer the first question; its snapshot must not change.
    const [first] = before.questions;
    await submitAnswer(id, first.targets[0].id, first.targets[0].id, options);
    await corrected();
    const after = await session(id);
    expect(after.questions[0]).toEqual(before.questions[0]);
    expect(after.feedback).toBeDefined();
    for (let i = 1; i < 3; i++) {
      expect(after.questions[i].id).toBe(before.questions[i].id);
      expect(after.questions[i].choices.map((c) => c.id)).toEqual(
        before.questions[i].choices.map((c) => c.id),
      );
      expect(label(after.questions[i].choices)).toBe('water');
    }
    await undoImport();
    const undone = await session(id);
    expect(undone.questions).toEqual(before.questions);
    expect(undone.feedback).toEqual(after.feedback);
    await advance(id);
    expect((await session(id)).index).toBe(1);
  });

  it('corrects a sentence from a workbook and keeps assistance already used', async () => {
    const { id } = await startSession({
      ...config,
      exercises: ['sentence-completion'],
      count: 1,
    });
    const question = (await session(id)).questions[0];
    await db.sessions.update(id, { hintedQuestionIds: [question.id] });
    await commitImport(
      await previewSpreadsheet({
        rows: [],
        sentences: [
          {
            id: 'sentence',
            japanese: sentence.japanese,
            translation: 'I drink water.',
            vocabulary_ids: '["water"]',
            target_vocabulary_id: 'water',
            target_surface: '水',
            segments: JSON.stringify(sentence.segments),
          },
        ],
      }),
    );
    const next = await session(id);
    expect(next.questions[0].id).toBe(question.id);
    expect(next.questions[0].example?.translation).toBe('I drink water.');
    expect(next.hintedQuestionIds).toEqual([question.id]);
  });

  it('changes nothing when cancelled, when stale, or in an exam', async () => {
    const { id } = await startSession(config);
    const before = await session(id);
    const preview = await previewRows([{ id: 'water', meanings: '["water"]' }]);
    expect(await session(id)).toEqual(before);
    await db.words.update('water', { notes: 'changed meanwhile' });
    await expect(commitImport(preview)).rejects.toThrow();
    expect(await session(id)).toEqual(before);
    await db.sessions.update(id, {
      config: finalExamConfig(before.config, 'pack', words),
      officialExam: { packId: 'pack', contents: 'x' },
    });
    const exam = await session(id);
    await corrected();
    expect(await session(id)).toEqual(exam);
  });
});
