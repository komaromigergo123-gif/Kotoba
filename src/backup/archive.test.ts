import { gunzipSync, gzipSync } from 'node:zlib';
import { beforeEach, expect, it, vi } from 'vitest';
import { db, initialize } from '../db/database';
import { defaultConfig } from '../domain/models';
import { starterWords } from '../domain/starter';
import { advance, startSession, submitAnswer } from '../practice/engine';
import { content } from '../sync/snapshot';
import { withoutGeneration } from '../test-fixtures';
import {
  BackupCapacityError,
  MAX_BACKUP_BYTES,
  packLibrary,
  packObject,
  readBackup,
} from './archive';
import { restoreWithRollback } from './rollback';
import { discardAbandoned, restoreBackup, stageFile } from './restore';
import { createBackup, type Backup } from './snapshot';
import { MAX_ACCOUNT_BYTES } from '../sync/rowEngine';

// Compressed, streamed backups (v0.18.0, issue #27 phase 2).
const tricky = '引用 "quote" \\ back\\\\slash [ ] { } , : \n 😀 \u2028';
beforeEach(async () => {
  vi.restoreAllMocks();
  await db.delete();
  await db.open();
  await initialize();
  await db.words.bulkPut(
    starterWords()
      .slice(0, 6)
      .map((word, i) => ({ ...word, packIds: [], notes: i ? word.notes : tricky })),
  );
  const s = await startSession({
    ...defaultConfig,
    adaptive: false,
    exercises: ['ja-en-type'],
    count: 4,
  });
  const answer = async (q: number) =>
    (await submitAnswer(s.id, s.questions[q].targets[0].id, 'wrong', {
      hint: false,
      durationMs: 1,
    }))!;
  await answer(0);
  await advance(s.id);
  await answer(1);
});
const bytes = async (file: Blob) => Buffer.from(await file.arrayBuffer());
const text = async (file: Blob) => gunzipSync(await bytes(file)).toString('utf8');
const gz = (value: string) => new Blob([gzipSync(value)]);
const library = async () => content(await createBackup(), false);

it('holds everything an account can, and more', () => {
  expect(MAX_BACKUP_BYTES).toBeGreaterThan(MAX_ACCOUNT_BYTES * 1.5);
});
it('writes one consistent, ordinary JSON backup that restores the whole library', async () => {
  const before = await createBackup();
  expect(before.undoCheckpoints).toHaveLength(1);
  const packed = await packLibrary();
  const json = JSON.parse(await text(packed.file)) as Backup;
  expect(content(json)).toBe(content(before));
  expect(packed.expanded).toBe(Buffer.byteLength(await text(packed.file)));
  expect(packed.file.size).toBeLessThan(packed.expanded / 3);
  await db.delete();
  await db.open();
  await initialize();
  await restoreWithRollback(packed.file);
  const after = await createBackup();
  const comparable = (b: Backup) => ({ ...withoutGeneration(b), exportedAt: '' });
  expect(comparable(after)).toEqual(comparable(before));
  expect(await db.staging.count()).toBe(0);
});
it('reads compact, indented and compressed files alike, however they arrive', async () => {
  const backup = await createBackup();
  const { digest } = await packObject(backup);
  const indented = JSON.stringify(backup, null, 2);
  for (const file of [new Blob([JSON.stringify(backup)]), new Blob([indented]), gz(indented)])
    expect((await readBackup(file)).digest).toBe(digest);
  // Every possible place to cut the stream, including inside escapes and characters.
  const raw = Buffer.from(
    JSON.stringify({ ...backup, sessions: [], attempts: [], undoCheckpoints: [] }),
  );
  const expected = (await readBackup(new Blob([raw]))).digest;
  for (const size of [1, 2, 3, 7, 64]) {
    const file = new Blob([raw]);
    file.stream = () =>
      new ReadableStream({
        start(controller) {
          for (let at = 0; at < raw.length; at += size)
            controller.enqueue(new Uint8Array(raw.subarray(at, at + size)));
          controller.close();
        },
      }) as never;
    expect((await readBackup(file)).digest).toBe(expected);
  }
});
it('converts a file of an earlier format', async () => {
  const old = { ...(await createBackup()), version: 4, undoCheckpoints: [], studyTime: [] };
  old.metadata = old.metadata.filter((row) => row.key === 'created');
  for (const file of [new Blob([JSON.stringify(old)]), gz(JSON.stringify(old))])
    expect((await readBackup(file)).counts.words).toBe(6);
});
it('refuses damaged, incomplete, foreign and oversized files and changes nothing', async () => {
  const before = await library();
  const packed = await packLibrary();
  const whole = await bytes(packed.file);
  const flipped = Buffer.from(whole);
  flipped[Math.floor(whole.length / 2)] ^= 0xff;
  const json = await text(packed.file);
  const cases: [Blob, RegExp][] = [
    [new Blob([whole.subarray(0, whole.length - 20)]), /damaged or incomplete/],
    [new Blob([whole.subarray(0, whole.length >> 1)]), /damaged|not a readable/],
    [new Blob([flipped]), /damaged|not a readable/],
    [new Blob([json.slice(0, json.length >> 1)]), /damaged/],
    [new Blob([json + '{}']), /not a readable/],
    [new Blob(['{"format":"other"}']), /./],
    [new Blob([]), /not a readable|damaged/],
    [gz(json.replace('"version":16', '"version":17')), /newer version/],
    [gz(json.replace(/"attempts":\[[^]*?\],\n"settings"/, '"settings"')), /not a readable/],
  ];
  for (const [file, message] of cases) {
    await expect(restoreWithRollback(file)).rejects.toThrow(message);
    expect(await db.staging.count()).toBe(0);
  }
  // A small file that expands far beyond the limit stops while it expands.
  await expect(readBackup(packed.file, undefined, packed.expanded - 1)).rejects.toThrow(
    BackupCapacityError,
  );
  await expect(packLibrary(packed.expanded - 1)).rejects.toThrow(BackupCapacityError);
  expect(await library()).toBe(before);
});
it('applies every reference check of the whole library to a streamed file', async () => {
  const good = await createBackup();
  const broken: [string, (b: Backup) => void][] = [
    ['Duplicate IDs in words', (b) => b.words.push(b.words[0])],
    ['Invalid attempt reference', (b) => void (b.attempts[0].questionId = 'none')],
    ['Unknown pack reference', (b) => void (b.words[0].packIds = ['none'])],
    ['Session feedback does not match', (b) => void (b.sessions[0].feedback!.answer = 'other')],
    ['Invalid session question reference', (b) => void (b.sessions[0].index = 99)],
    ['Invalid undo reference', (b) => void (b.undoCheckpoints[0].attemptId = 'none')],
  ];
  for (const [message, change] of broken) {
    const copy = structuredClone(good);
    change(copy);
    await expect(readBackup(gz(JSON.stringify(copy)))).rejects.toThrow(message);
  }
});
it('notices a change made while the library is read', async () => {
  const words = db.words.orderBy.bind(db.words);
  vi.spyOn(db.words, 'orderBy').mockImplementationOnce(((key: string) => {
    void db.words.update(starterWords()[3].id, { notes: 'Changed during the backup' });
    return words(key);
  }) as never);
  const packed = await packLibrary();
  expect(content(JSON.parse(await text(packed.file)) as Backup)).toBe(
    content(await createBackup()),
  );
});
it('keeps the library when the replacement is interrupted, and clears what was staged', async () => {
  const { file } = await packLibrary();
  await db.words.update(starterWords()[0].id, { notes: 'Later' });
  const before = await library();
  vi.spyOn(db.staging, 'delete').mockRejectedValueOnce(new Error('Interrupted'));
  await expect(restoreWithRollback(file)).rejects.toThrow('Interrupted');
  expect(await library()).toBe(before);
  expect(await db.staging.count()).toBe(0);
  // A closed tab leaves its rows; the next restore a day later removes them.
  await stageFile(file);
  await db.staging.toCollection().modify({ at: Date.now() - 48 * 3_600_000 });
  await discardAbandoned();
  expect(await db.staging.count()).toBe(0);
  await restoreBackup(await createBackup());
});
