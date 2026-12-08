import { createBackup, validateBackup, type Backup } from '../transfer/files';

/**
 * One capacity policy for every local full backup producer and for restore (A32).
 * Cloud limits (48 MiB compact client snapshot, 64 MiB expanded server JSON) are separate.
 */
export const MAX_LOCAL_BACKUP_BYTES = 128 * 1024 * 1024;

export class BackupCapacityError extends Error {
  constructor(
    readonly bytes: number,
    readonly limit: number,
  ) {
    super(
      `Backup is ${mib(bytes)} MiB, above the ${mib(limit)} MiB limit for full backups. Nothing was written or replaced.`,
    );
    this.name = 'BackupCapacityError';
  }
}

const mib = (bytes: number) => {
  const value = bytes / (1024 * 1024);
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
};

/** UTF-8 byte length without allocating an encoded copy of a large backup. */
export function utf8Length(text: string) {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i++;
      } else bytes += 3; // Lone surrogates encode as U+FFFD.
    } else bytes += 3;
  }
  return bytes;
}

/** Compact JSON, checked against the shared limit before any file is offered or written. */
export function serializeBackup(backup: unknown, limit = MAX_LOCAL_BACKUP_BYTES) {
  const text = JSON.stringify(backup);
  const bytes = utf8Length(text);
  if (bytes > limit) throw new BackupCapacityError(bytes, limit);
  return text;
}

/** Validates the current library and returns the compact text that download and folder backup write. */
export async function prepareFullBackup(
  create: () => Promise<Backup> = createBackup,
  limit = MAX_LOCAL_BACKUP_BYTES,
) {
  const backup = validateBackup(await create());
  return { backup, text: serializeBackup(backup, limit) };
}

/**
 * Reads a backup chosen for restore. Earlier indented files are accepted under the same limit.
 * The size is checked before the file is read or parsed.
 */
export async function readBackupFile(
  file: Pick<Blob, 'size' | 'text'>,
  limit = MAX_LOCAL_BACKUP_BYTES,
) {
  if (file.size > limit) throw new BackupCapacityError(file.size, limit);
  const text = await file.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('This file is not a readable Kotoba backup. Nothing was replaced.');
  }
  return validateBackup(parsed);
}
