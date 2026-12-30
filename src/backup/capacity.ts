import { validateBackup } from './snapshot';
import { utf8Length } from '../domain/utf8';
import {
  BackupCapacityError,
  MAX_PLAIN_BACKUP_BYTES,
  textOf,
  UnreadableBackupError,
} from './archive';

export { utf8Length };

/**
 * Backups handled as one text: files of earlier formats, and single records saved for review.
 * Everything else is written and read row by row (`archive.ts`).
 */
export function serializeBackup(backup: unknown, limit = MAX_PLAIN_BACKUP_BYTES) {
  const text = JSON.stringify(backup);
  const bytes = utf8Length(text);
  if (bytes > limit) throw new BackupCapacityError(bytes, limit);
  return text;
}

/** Reads a file whole. Its size, and what a compressed one expands to, never exceeds `limit`. */
export async function readBackupText(file: Blob, limit = MAX_PLAIN_BACKUP_BYTES, gzip = false) {
  if (file.size > limit) throw new BackupCapacityError(file.size, limit);
  const parts: string[] = [];
  for await (const part of textOf(file, gzip, limit)) parts.push(part);
  const text = parts.join('');
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new UnreadableBackupError();
  }
  return validateBackup(parsed);
}
