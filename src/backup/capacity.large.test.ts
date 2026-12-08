import { expect, it } from 'vitest';
import { db } from '../db/database';
import { defaultConfig, defaultSettings } from '../domain/models';
import { starterWords } from '../domain/starter';
import { startSession, submitAnswer } from '../practice/engine';
import { attempt } from '../test-fixtures';
import { createBackup, restoreBackup, type Backup } from '../transfer/files';
import { withoutGeneration } from '../test-fixtures';
import { MAX_LOCAL_BACKUP_BYTES, prepareFullBackup, readBackupFile, utf8Length } from './capacity';
import { writeLocalBackup, type BackupDevice } from './localBackups';

/**
 * A32 opt-in verification with a labeled synthetic collection kept in fake IndexedDB:
 * 5,000 words, 50,000 attempts in 500 completed 100-question sessions, plus one
 * interrupted session with saved feedback. Run with KOTOBA_BENCHMARK=1.
 */
it.skipIf(!process.env.KOTOBA_BENCHMARK)(
  'writes, verifies and restores a 5,000-word / 50,000-attempt backup under the shared limit',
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

    const download = await prepareFullBackup();
    const bytes = utf8Length(download.text);
    const indented = utf8Length(JSON.stringify(download.backup, null, 2));
    console.info(
      JSON.stringify({ fixture: 'synthetic 5,000/50,000/500+1 sessions', bytes, indented }),
    );
    expect(download.backup.attempts.length).toBe(50_001);
    expect(bytes).toBeLessThanOrEqual(MAX_LOCAL_BACKUP_BYTES);
    expect(indented).toBeGreaterThan(50 * 1024 * 1024); // The former restore limit.

    let state: BackupDevice = { files: [] };
    const files = new Map<string, string>();
    state.directory = {
      name: 'isolated mock folder',
      queryPermission: async () => 'granted',
      requestPermission: async () => 'granted',
      getFileHandle: async (name, options) => {
        if (!files.has(name) && !options?.create)
          throw new DOMException('Not found', 'NotFoundError');
        return {
          getFile: async () => ({ text: async () => files.get(name) ?? '' }),
          createWritable: async () => {
            let contents = '';
            return {
              write: async (text: string) => void (contents = text),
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
      create: createBackup,
      clock: () => new Date('2026-12-08T00:00:00.000Z'),
    });
    expect(status).toBe('Backup saved.');
    const folderText = [...files.values()][0];

    const comparable = (b: Backup) => ({ ...withoutGeneration(b), exportedAt: '' });
    for (const text of [download.text, folderText]) {
      await db.delete();
      await db.open();
      const restored = await readBackupFile(new Blob([text]));
      await restoreBackup(restored);
      const after = await createBackup();
      expect(comparable(after)).toEqual(comparable(download.backup));
      const paused = after.sessions.find((s) => s.id === interrupted.id)!;
      expect(paused.status).toBe('active');
      expect(paused.feedback).toBeDefined();
      expect(after.attempts.find((a) => a.id === paused.feedback!.id)).toEqual(paused.feedback);
    }
  },
);
