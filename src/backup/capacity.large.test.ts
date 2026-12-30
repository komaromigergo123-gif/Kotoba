import { expect, it } from 'vitest';
import { db } from '../db/database';
import { defaultConfig, defaultSettings } from '../domain/models';
import { starterWords } from '../domain/starter';
import { startSession, submitAnswer } from '../practice/engine';
import { attempt } from '../test-fixtures';
import { createBackup, type Backup } from './snapshot';
import { restoreBackup } from './restore';
import { withoutGeneration } from '../test-fixtures';
import { packLibrary } from './archive';
import { lastChange } from '../db/changeLog';
import { restoreWithRollback } from './rollback';
import { writeLocalBackup, type BackupDevice } from './localBackups';

/**
 * A32 opt-in verification with a labeled synthetic collection kept in fake IndexedDB:
 * 5,000 words, 50,000 attempts in 500 completed 100-question sessions, plus one
 * interrupted session with saved feedback. Run with KOTOBA_BENCHMARK=1.
 */
it.skipIf(!process.env.KOTOBA_BENCHMARK)(
  'writes, verifies and restores a 5,000-word / 50,000-attempt backup through compressed files',
  { timeout: 300_000 },
  async () => {
    await db.delete();
    await db.open();
    await db.settings.put(defaultSettings);
    const [word, ...others] = starterWords()
      .slice(0, 3)
      .map((w) => ({ ...w, packIds: [] }));
    await db.words.bulkPut([word, ...others]);
    const interrupted = await startSession({
      ...defaultConfig,
      adaptive: false,
      exercises: ['ja-en-type'],
      count: 3,
    });
    const saved = await submitAnswer(
      interrupted.id,
      interrupted.questions[0].targets[0].id,
      'wrong',
      { hint: false, durationMs: 1 },
    );
    expect(saved).toBeDefined();
    expect((await db.sessions.get(interrupted.id))?.feedback?.id).toBe(saved!.id);
    const base: Backup = await createBackup();
    const template = base.sessions[0];
    const synthetic = Array.from({ length: 5000 }, (_, i) => ({
      ...word,
      id: `synthetic-${i}`,
      notes: `合成 ${i}`,
    }));
    base.words.push(...synthetic);
    const sessions = Array.from({ length: 500 }, (_, i) => ({
      ...template,
      feedback: undefined,
      resolved: [],
      id: `synthetic-session-${i}`,
      status: 'completed' as const,
      index: 99,
      planned: 100,
      questions: Array.from({ length: 100 }, (_, j) => {
        const target = synthetic[(i * 100 + j) % 5000];
        return {
          ...template.questions[0],
          id: `synthetic-question-${i * 100 + j}`,
          targets: [structuredClone(target)],
          prompt: target.japanese,
          expected: [...target.meanings],
        };
      }),
    }));
    base.sessions.push(...sessions);
    base.attempts.push(
      ...sessions.flatMap((s, i) =>
        s.questions.map((q, j) =>
          attempt(1_000_000 + i * 100 + j, {
            id: `synthetic-attempt-${i * 100 + j}`,
            sessionId: s.id,
            questionId: q.id,
            vocabularyId: q.targets[0].id,
            prompt: q.prompt,
            expected: q.expected,
            answer: q.expected[0],
          }),
        ),
      ),
    );
    await restoreBackup(base);

    const before = await createBackup();
    const download = await packLibrary();
    console.info(
      JSON.stringify({
        fixture: 'synthetic 5,000/50,000/500+1 sessions',
        expanded: download.expanded,
        file: download.file.size,
      }),
    );
    expect(download.counts.attempts).toBe(50_001);
    expect(download.file.size).toBeLessThan(download.expanded / 5);

    let state: BackupDevice = { files: [] };
    const files = new Map<string, Blob>();
    state.directory = {
      name: 'isolated mock folder',
      queryPermission: async () => 'granted',
      requestPermission: async () => 'granted',
      getFileHandle: async (name, options) => {
        if (!files.has(name) && !options?.create)
          throw new DOMException('Not found', 'NotFoundError');
        return {
          getFile: async () => files.get(name) ?? new Blob([]),
          createWritable: async () => {
            let contents = new Blob([]);
            return {
              write: async (data: Blob) => void (contents = data),
              close: async () => void files.set(name, contents),
            };
          },
        };
      },
      removeEntry: async (name) => void files.delete(name),
    };
    const status = await writeLocalBackup({ frequencyHours: 24, retain: 2 }, true, {
      getDevice: async () => state,
      saveDevice: async (value) => void (state = value),
      create: () => packLibrary(),
      position: async () => ({ words: 0, seq: await lastChange(db.changeLog) }),
      clock: () => new Date('2026-12-08T00:00:00.000Z'),
    });
    expect(status).toBe('Backup saved.');
    const folder = [...files.values()][0];

    const comparable = (b: Backup) => ({ ...withoutGeneration(b), exportedAt: '' });
    for (const file of [download.file, folder]) {
      await db.delete();
      await db.open();
      await restoreWithRollback(file);
      const after = await createBackup();
      expect(comparable(after)).toEqual(comparable(before));
      const paused = after.sessions.find((s) => s.id === interrupted.id)!;
      expect(paused.status).toBe('active');
      expect(paused.feedback).toBeDefined();
      expect(after.attempts.find((a) => a.id === paused.feedback!.id)).toEqual(paused.feedback);
    }
  },
);
