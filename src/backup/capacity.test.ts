import { beforeEach, expect, it } from 'vitest';
import { db } from '../db/database';
import { defaultSettings } from '../domain/models';
import { starterWords } from '../domain/starter';
import { createBackup } from '../transfer/files';
import {
  BackupCapacityError,
  MAX_LOCAL_BACKUP_BYTES,
  prepareFullBackup,
  readBackupFile,
  serializeBackup,
  utf8Length,
} from './capacity';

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

const blob = (text: string) => new Blob([text]);

it('uses one 128 MiB local limit', () => {
  expect(MAX_LOCAL_BACKUP_BYTES).toBe(128 * 1024 * 1024);
});

it.each(['ascii', 'é', '日本語', '😀', 'a\uD800b', '\uDC00', 'x😀y語'])(
  'counts UTF-8 bytes exactly for %s',
  (text) => {
    expect(utf8Length(text)).toBe(new TextEncoder().encode(text).length);
  },
);

it('writes compact JSON and rejects one byte above the limit at a multibyte boundary', async () => {
  const { backup, text } = await prepareFullBackup();
  expect(text).toBe(JSON.stringify(backup));
  expect(text).not.toContain('\n');
  const exact = utf8Length(text);
  expect(serializeBackup(backup, exact)).toBe(text);
  expect(() => serializeBackup(backup, exact - 1)).toThrow(BackupCapacityError);
  // One three-byte character must not be counted as one byte.
  const japanese = { note: '語' };
  expect(() => serializeBackup(japanese, utf8Length('{"note":"') + 1 + 2)).toThrow(
    BackupCapacityError,
  );
  expect(serializeBackup(japanese, utf8Length('{"note":"語"}'))).toBe('{"note":"語"}');
});

it('restores earlier indented backups and compact backups identically', async () => {
  const backup = await createBackup();
  const indented = await readBackupFile(blob(JSON.stringify(backup, null, 2)));
  const compact = await readBackupFile(blob(serializeBackup(backup)));
  expect(compact).toEqual(indented);
  expect(compact.words.map((w) => w.id)).toEqual(backup.words.map((w) => w.id));
});

it('rejects oversized files before reading them and malformed files without replacing data', async () => {
  let read = false;
  await expect(
    readBackupFile(
      {
        size: MAX_LOCAL_BACKUP_BYTES + 1,
        text: async () => {
          read = true;
          return '';
        },
      },
      MAX_LOCAL_BACKUP_BYTES,
    ),
  ).rejects.toThrow('above the 128 MiB limit');
  expect(read).toBe(false);
  await expect(readBackupFile(blob('{"format":"kotoba",'))).rejects.toThrow(
    'not a readable Kotoba backup',
  );
  await expect(readBackupFile(blob('{"format":"other"}'))).rejects.toThrow();
  expect(await db.words.count()).toBe(3);
});
