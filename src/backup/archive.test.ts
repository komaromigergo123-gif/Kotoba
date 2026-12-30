import { gunzipSync, gzipSync } from 'node:zlib';
import { randomBytes } from 'node:crypto';
import Dexie from 'dexie';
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
import { backupTables, createBackup, type Backup } from './snapshot';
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
/** A file that arrives in small pieces, as a large one does. */
function inPieces(file: Blob, size: number) {
  const stream = file.stream.bind(file);
  file.stream = () =>
    stream().pipeThrough(
      new TransformStream({
        transform(chunk: Uint8Array, controller) {
          for (let at = 0; at < chunk.length; at += size)
            controller.enqueue(chunk.subarray(at, at + size) as never);
        },
      }),
    ) as never;
  return file;
}
/** The same library with its properties in another order, as another program may write them. */
const reordered = (backup: Backup, first: (keyof Backup)[]) =>
  Object.fromEntries([
    ...first.map((name) => [name, backup[name]]),
    ...Object.entries(backup).filter(([name]) => !first.includes(name as keyof Backup)),
  ]);
it('restores a valid backup whatever the order of its properties', async () => {
  // Large and not compressible: some words are staged before the order shows.
  await db.words
    .toCollection()
    .modify((word) => void (word.notes = randomBytes(256 * 1024).toString('base64')));
  const backup = await createBackup();
  const before = content(withoutGeneration(backup), false);
  const { digest } = await packObject(backup);
  const orders: (keyof Backup)[][] = [
    // Answers before sessions: words and packs were already staged when this shows.
    ['format', 'version', 'words', 'packs', 'examples', 'attempts', 'sessions'],
    // The version only after the content, or at the very end.
    ['words', 'packs', 'format', 'version'],
    ['format', 'words', 'packs', 'examples', 'sessions', 'attempts', 'settings', 'metadata'],
  ];
  for (const order of orders)
    for (const pack of [(value: string) => new Blob([value]), gz]) {
      const file = inPieces(pack(JSON.stringify(reordered(backup, order))), 4096);
      const staged = await stageFile(file);
      expect(staged.digest).toBe(digest);
      // Every row is staged exactly once, whatever the first reading had already handed over.
      const rows = await db.staging.where('id').equals(staged.id).toArray();
      for (const [table, count] of Object.entries(staged.counts))
        expect(
          rows.filter((row) => row.table === table).reduce((sum, row) => sum + row.rows.length, 0),
          `${order} ${table}`,
        ).toBe(count);
      await db.staging.clear();
      await restoreWithRollback(file);
      expect(content(withoutGeneration(await createBackup()), false)).toBe(before);
    }
});
it('starts again from nothing when a file has to be read a second time', async () => {
  const backup = await createBackup();
  const calls: string[] = [];
  let staged = 0;
  const order: (keyof Backup)[] = ['format', 'version', 'words', 'settings', 'attempts'];
  const file = inPieces(new Blob([JSON.stringify(reordered(backup, order))]), 1);
  await readBackup(file, {
    save: async (table, rows) => {
      calls.push(table);
      staged += rows.length;
    },
    reset: async () => {
      expect(staged).toBeGreaterThan(0);
      calls.push('reset');
      staged = 0;
    },
  });
  expect(calls.filter((call) => call === 'reset')).toHaveLength(1);
  expect(calls.indexOf('reset')).toBeGreaterThan(calls.indexOf('words'));
  expect(staged).toBe(backupTables.reduce((sum, name) => sum + (backup[name]?.length ?? 0), 0));
});
/** Counts what a compressed file was expanded to before reading stopped. */
function countingExpansion() {
  const Original = DecompressionStream;
  const seen = { bytes: 0 };
  vi.stubGlobal(
    'DecompressionStream',
    class {
      readable: ReadableStream;
      writable: WritableStream;
      constructor(format: 'gzip') {
        const inner = new Original(format);
        this.writable = inner.writable;
        this.readable = inner.readable.pipeThrough(
          new TransformStream({
            transform(chunk: Uint8Array, controller) {
              seen.bytes += chunk.byteLength;
              controller.enqueue(chunk as never);
            },
          }),
        );
      }
    },
  );
  return seen;
}
it('stops expanding an oversized file at the limit in every way it can be read', async () => {
  const before = await library();
  const backup = await createBackup();
  const huge = ' '.repeat(40 * 1024 * 1024);
  const limit = 1024 * 1024;
  const files = {
    current: `{"format":"kotoba","version":16,"words":[${huge}]}`,
    legacy: `{"format":"kotoba","version":4,"exportedAt":"","words":[],${huge}"packs":[]}`,
    reordered: `{"format":"kotoba","version":16,"attempts":[],${huge}"sessions":[]}`,
    'one long value': `{"format":"kotoba","note":"${huge}"}`,
    'hidden behind real rows': JSON.stringify(backup).slice(0, -1) + huge + '}',
  };
  try {
    for (const [name, value] of Object.entries(files)) {
      const file = gz(value);
      expect(file.size, name).toBeLessThan(limit);
      const seen = countingExpansion();
      await expect(stageFile(file, limit), name).rejects.toThrow(BackupCapacityError);
      // A legacy file is read twice, and streams hand over one or two pieces more than were used.
      expect(seen.bytes, name).toBeLessThan(limit * 4);
      vi.unstubAllGlobals();
      expect(await db.staging.count()).toBe(0);
    }
  } finally {
    vi.unstubAllGlobals();
  }
  expect(await library()).toBe(before);
});
it('refuses damaged and interrupted legacy files like current ones', async () => {
  const before = await library();
  const old = { ...(await createBackup()), version: 4, undoCheckpoints: [], studyTime: [] };
  old.metadata = old.metadata.filter((row) => row.key === 'created');
  const whole = gzipSync(JSON.stringify(old));
  const flipped = Buffer.from(whole);
  flipped[Math.floor(whole.length / 2)] ^= 0xff;
  const checksum = Buffer.from(whole);
  checksum[whole.length - 6] ^= 0xff;
  for (const bytes of [
    whole.subarray(0, whole.length - 20),
    whole.subarray(0, whole.length >> 1),
    flipped,
    checksum,
  ]) {
    await expect(restoreWithRollback(new Blob([bytes]))).rejects.toThrow(
      /damaged or incomplete|not a readable/,
    );
    expect(await db.staging.count()).toBe(0);
  }
  // The file disappears while it is read, such as a removed memory card.
  const vanishing = new Blob([whole]);
  let reads = 0;
  vanishing.stream = () =>
    new ReadableStream({
      pull(controller) {
        reads++;
        if (reads % 2) controller.enqueue(new Uint8Array(whole.subarray(0, whole.length >> 1)));
        else controller.error(new Error('The file could not be read.'));
      },
    }) as never;
  await expect(restoreWithRollback(vanishing)).rejects.toThrow(/damaged or incomplete/);
  expect(await db.staging.count()).toBe(0);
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
  const table = db.table('words');
  const words = table.orderBy.bind(table);
  const reading = vi.spyOn(table, 'orderBy').mockImplementationOnce(((key: string) => {
    void db.words.update(starterWords()[3].id, { notes: 'Changed during the backup' });
    return words(key);
  }) as never);
  const packed = await packLibrary();
  expect(reading).toHaveBeenCalledTimes(2);
  expect(content(JSON.parse(await text(packed.file)) as Backup)).toBe(
    content(await createBackup()),
  );
});
it('saves a library that never stops changing without holding it whole', async () => {
  // Every piece read outside the final reading is followed by a change in another tab.
  let changes = 0;
  const table = db.table('words');
  const words = table.orderBy.bind(table);
  vi.spyOn(table, 'orderBy').mockImplementation(((key: string) => {
    if (!Dexie.currentTransaction)
      void db.words.update(starterWords()[3].id, { notes: `Change ${++changes}` });
    return words(key);
  }) as never);
  const whole = vi.spyOn(db.sessions, 'toArray');
  const packed = await packLibrary();
  expect(changes).toBe(2);
  expect(whole).not.toHaveBeenCalled();
  const saved = JSON.parse(await text(packed.file)) as Backup;
  expect(saved.words.find(({ id }) => id === starterWords()[3].id)!.notes).toBe('Change 2');
  expect(content(saved)).toBe(content(await createBackup()));
  // A write made during that reading waits for it, is kept, and is not in the file.
  expect(packed.seq).toBe(
    await db.changeLog
      .orderBy('seq')
      .last()
      .then((row) => row!.seq),
  );
});
it('reports a failure of that last reading and stays usable', async () => {
  const table = db.table('words');
  const words = table.orderBy.bind(table);
  vi.spyOn(table, 'orderBy').mockImplementation(((key: string) => {
    if (!Dexie.currentTransaction)
      void db.words.update(starterWords()[3].id, { notes: `${Math.random()}` });
    return words(key);
  }) as never);
  const { expanded } = await packLibrary();
  await expect(packLibrary(expanded - 200)).rejects.toThrow(BackupCapacityError);
  vi.spyOn(db.table('attempts'), 'orderBy').mockImplementation((() => {
    throw new Error('Unreadable');
  }) as never);
  await expect(packLibrary()).rejects.toThrow('Unreadable');
  vi.restoreAllMocks();
  await db.words.update(starterWords()[3].id, { notes: 'Still writable' });
  expect((await packLibrary()).counts.words).toBe(6);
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
