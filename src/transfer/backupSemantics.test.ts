import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db/database';
import { defaultConfig, defaultSettings, type Example, type Word } from '../domain/models';
import { starterWords } from '../domain/starter';
import { unresolvedSense } from '../domain/meanings';
import { acceptManually, startSession, submitAnswer } from '../practice/engine';
import { registry } from '../practice/exercises';
import { commitImport, previewRows } from './files';
import { createBackup, validateBackup, type Backup } from '../backup/snapshot';
import { restoreBackup } from '../backup/restore';

const config = { ...defaultConfig, adaptive: false, maxRetries: 0 };

beforeEach(async () => {
  await db.delete();
  await db.open();
  await db.settings.put(defaultSettings);
  await db.words.bulkPut(
    starterWords()
      .slice(0, 3)
      .map((w) => ({ ...w, packIds: [] })),
  );
});

async function pausedWithFeedback() {
  const session = await startSession({ ...config, exercises: ['ja-en-type'], count: 3 });
  const saved = await submitAnswer(session.id, session.questions[0].targets[0].id, 'wrong', {
    hint: false,
    durationMs: 1,
  });
  return { session, saved: saved! };
}

describe('A33 active feedback consistency', () => {
  it('accepts a legitimate paused session and a manually accepted answer', async () => {
    const { session } = await pausedWithFeedback();
    const backup = await createBackup();
    expect(() => validateBackup(structuredClone(backup))).not.toThrow();
    await acceptManually(session.id);
    const accepted = await createBackup();
    expect(accepted.sessions[0].feedback?.automaticResult).toBe('incorrect');
    expect(() => validateBackup(structuredClone(accepted))).not.toThrow();
  });

  const tamper: [string, (b: Backup) => void][] = [
    [
      'another session',
      (b) => {
        const other = {
          ...structuredClone(b.sessions[0]),
          id: 'other',
          status: 'completed' as const,
          feedback: undefined,
        };
        b.sessions.push(other);
        const foreign = { ...b.attempts[0], id: 'foreign', sessionId: 'other' };
        b.attempts.push(foreign);
        b.sessions[0].feedback = foreign;
      },
    ],
    [
      'another question',
      (b) => {
        const s = b.sessions[0];
        const later = { ...b.attempts[0], id: 'later', questionId: s.questions[1].id };
        later.vocabularyId = s.questions[1].targets[0].id;
        b.attempts.push(later);
        s.feedback = later;
      },
    ],
    [
      'changed content',
      (b) => {
        b.sessions[0].feedback = { ...b.sessions[0].feedback!, answer: 'water' };
      },
    ],
  ];
  it.each(tamper)('rejects feedback attached from %s before replacing data', async (_, change) => {
    await pausedWithFeedback();
    const backup = await createBackup();
    const before = await createBackup();
    change(backup);
    expect(() => validateBackup(backup)).toThrow(
      'Session feedback does not match its saved attempt.',
    );
    await expect(restoreBackup(backup)).rejects.toThrow();
    expect({ ...(await createBackup()), exportedAt: '' }).toEqual({
      ...before,
      exportedAt: '',
    });
  });

  it('accepts field-order differences between feedback and its attempt', async () => {
    await pausedWithFeedback();
    const backup = await createBackup();
    const feedback = backup.sessions[0].feedback!;
    backup.sessions[0].feedback = Object.fromEntries(
      Object.entries(feedback).reverse(),
    ) as typeof feedback;
    expect(() => validateBackup(backup)).not.toThrow();
  });
});

describe('A33 unresolved sense links', () => {
  const sensed = (word: Word): Word => ({
    ...word,
    meaningDetails: [{ id: 'sense-1', meaning: word.meanings[0], acceptedAnswers: [] }],
  });
  const linked = (word: Word, meaningId: string): Example => ({
    id: 'example-1',
    japanese: `これは${word.japanese}です。`,
    translation: 'Example.',
    vocabularyIds: [word.id],
    segments: [],
    targetVocabularyId: word.id,
    targetSurface: word.japanese,
    meaningId,
    contextMeanings: [],
  });

  it('keeps a legacy dangling link restorable but excludes it from contextual questions', async () => {
    const word = sensed((await db.words.toArray())[0]);
    await db.words.put(word);
    const dangling = linked(word, 'removed-sense');
    await db.examples.put(dangling);
    expect(unresolvedSense(word, dangling)).toBe(true);
    expect(registry['context-meaning'].eligible(word, [word], [dangling])).toBe(false);
    expect(registry['context-meaning'].eligible(word, [word], [linked(word, 'sense-1')])).toBe(
      true,
    );
    const backup = await createBackup();
    await restoreBackup(backup);
    expect(await db.examples.get('example-1')).toEqual(dangling);
  });

  it('rejects a spreadsheet sentence that would create a new dangling link', async () => {
    const word = sensed((await db.words.toArray())[0]);
    await db.words.put(word);
    const preview = await previewRows([], [linked(word, 'missing-sense')]);
    await expect(commitImport(preview)).rejects.toThrow('links to a meaning its target');
    expect(await db.examples.count()).toBe(0);
    await commitImport(await previewRows([], [linked(word, 'sense-1')]));
    expect(await db.examples.count()).toBe(1);
  });

  it('lets an existing unresolved sentence round-trip through spreadsheet import unchanged', async () => {
    const word = sensed((await db.words.toArray())[0]);
    await db.words.put(word);
    const dangling = linked(word, 'removed-sense');
    await db.examples.put(dangling);
    await commitImport(await previewRows([], [dangling]));
    expect(await db.examples.get(dangling.id)).toEqual(dangling);
  });
});
