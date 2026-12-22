import { createBackup, validateBackup, type Backup } from './snapshot';
import { utf8Length } from '../domain/utf8';

export { utf8Length };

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

/** Compact JSON, checked against the shared limit before any file is offered or written. */
export function serializeBackup(backup: unknown, limit = MAX_LOCAL_BACKUP_BYTES) {
  const text = JSON.stringify(backup);
  const bytes = utf8Length(text);
  if (bytes > limit) throw new BackupCapacityError(bytes, limit);
  return text;
}

const breathe = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** Validates the current library and returns the compact text that download and folder backup write. */
export async function prepareFullBackup(
  create: () => Promise<Backup> = createBackup,
  limit = MAX_LOCAL_BACKUP_BYTES,
) {
  // Each step is long for a large library; the page can paint and react between them (v0.17.0).
  const created = await create();
  await breathe();
  const backup = validateBackup(created);
  await breathe();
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
