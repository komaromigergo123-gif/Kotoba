import { db } from '../db/database';
import { lastChange } from '../db/changeLog';
import { packLibrary, readBackup } from './archive';

export interface BackupFile {
  getFile(): Promise<Blob>;
  createWritable(): Promise<{
    write(data: Blob): Promise<void>;
    close(): Promise<void>;
    abort?(): Promise<void>;
  }>;
}
export interface BackupDirectory {
  name: string;
  queryPermission(options: { mode: 'readwrite' }): Promise<PermissionState>;
  requestPermission(options: { mode: 'readwrite' }): Promise<PermissionState>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<BackupFile>;
  removeEntry(name: string): Promise<void>;
}
export interface BackupDevice {
  directory?: BackupDirectory;
  lastSuccess?: string;
  /** Identifies the saved library's content, and the change log entry it was read at. */
  fingerprint?: string;
  seq?: number;
  wordCount?: number;
  status?: string;
  files: { name: string; digest: string }[];
}
export const backupSupported = () =>
  typeof window !== 'undefined' && 'showDirectoryPicker' in window && !!navigator.locks;
export const getBackupDevice = async () =>
  ((await db.deviceState.get('backups'))?.value as BackupDevice | undefined) ?? { files: [] };
const saveDevice = (value: BackupDevice) => db.deviceState.put({ key: 'backups', value });
/** The automatic backup policy (v0.16.6): daily while Kotoba is open, the last 14 verified files. */
export const STANDARD_BACKUPS = { frequencyHours: 24 as const, retain: 14 };
/** Opens the browser's folder picker; cancelling rejects with an `AbortError`. */
export function pickBackupFolder() {
  return (
    window as unknown as {
      showDirectoryPicker(options: { mode: string; id: string }): Promise<BackupDirectory>;
    }
  ).showDirectoryPicker({ mode: 'readwrite', id: 'kotoba-backups' });
}
async function digest(file: Blob) {
  return Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer())),
    (b) => b.toString(16).padStart(2, '0'),
  ).join('');
}
export interface BackupEnvironment {
  getDevice: () => Promise<BackupDevice>;
  saveDevice: (device: BackupDevice) => Promise<unknown>;
  create: () => ReturnType<typeof packLibrary>;
  /** What decides whether a backup is due, without reading the library. */
  position: () => Promise<{ words: number; seq: number }>;
  clock: () => Date;
}
const environment: BackupEnvironment = {
  getDevice: getBackupDevice,
  saveDevice,
  create: () => packLibrary(),
  position: async () => ({
    words: await db.words.count(),
    seq: await db.transaction('r', db.changeLog, () => lastChange(db.changeLog)),
  }),
  clock: () => new Date(),
};
/** Serialized by Web Locks in the browser; injectable I/O permits honest deterministic failure tests. */
export async function writeLocalBackup(
  preferences: { frequencyHours: number; retain: number },
  manual: boolean,
  env = environment,
) {
  const state = await env.getDevice();
  const directory = state.directory;
  const status = async (message: string) => {
    state.status = message;
    await env.saveDevice(state);
    return message;
  };
  if (!directory) return status('Choose a backup folder.');
  try {
    if ((await directory.queryPermission({ mode: 'readwrite' })) !== 'granted')
      return status(
        'Folder permission required. Allow folder access in Settings → Data & backups.',
      );
    // Decided before the library is read (v0.18.0): this runs every minute while Kotoba is open.
    const now = await env.position();
    if (!manual && state.fingerprint) {
      if (now.seq === state.seq) return status('Up to date. No changed data to back up.');
      const significant = now.words >= (state.wordCount ?? now.words) + 100;
      if (
        !significant &&
        state.lastSuccess &&
        env.clock().getTime() - Date.parse(state.lastSuccess) < preferences.frequencyHours * 3600000
      )
        return status('Changes will be backed up at the next interval while Kotoba is open.');
    }
    // Validated and capacity-checked before anything is written (A32).
    const packed = await env.create();
    if (!manual && packed.digest === state.fingerprint) {
      state.seq = packed.seq;
      return status('Up to date. No changed data to back up.');
    }
    const timestamp = env.clock().toISOString();
    const name = `Kotoba-backup-${timestamp.replace(/[:.]/g, '-').replace('T', '_').replace('Z', '')}-${crypto.randomUUID()}.json${packed.compressed ? '.gz' : ''}`;
    try {
      await directory.getFileHandle(name);
      throw new Error('A file already exists at the new backup name. Nothing was overwritten.');
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'NotFoundError')) throw error;
    }
    const file = await directory.getFileHandle(name, { create: true });
    const stream = await file.createWritable();
    try {
      await stream.write(packed.file);
      await stream.close();
    } catch (error) {
      try {
        await stream.abort?.();
      } catch {
        /* Keep earlier good files. */
      }
      throw error;
    }
    const readback = await (await directory.getFileHandle(name)).getFile();
    const saved = await digest(readback);
    if (saved !== (await digest(packed.file)))
      throw new Error('Backup readback did not match. Earlier backups were retained.');
    if ((await readBackup(readback)).digest !== packed.digest)
      throw new Error('The saved backup could not be verified. Earlier backups were retained.');
    state.files.push({ name, digest: saved });
    state.lastSuccess = timestamp;
    state.fingerprint = packed.digest;
    state.seq = packed.seq;
    state.wordCount = packed.counts.words;
    await status('Backup saved.'); // Record success only after close and verified readback.
    const older = state.files.slice(0, Math.max(0, state.files.length - preferences.retain));
    for (const record of older) {
      // A filename alone is insufficient proof of ownership. Changed files are left alone.
      if (!/^Kotoba-backup-.*-[0-9a-f-]{36}\.json(\.gz)?$/.test(record.name)) continue;
      try {
        const contents = await (await directory.getFileHandle(record.name)).getFile();
        if ((await digest(contents)) !== record.digest) continue;
        await directory.removeEntry(record.name);
        state.files = state.files.filter((f) => f.name !== record.name);
        await env.saveDevice(state);
      } catch (error) {
        if (error instanceof DOMException && error.name === 'NotFoundError') {
          // Navigation can interrupt cleanup after deletion but before its manifest save.
          state.files = state.files.filter((file) => file.name !== record.name);
          await env.saveDevice(state);
          continue;
        }
        return status('Backup saved. Some older files could not be removed; they were retained.');
      }
    }
    return state.status!;
  } catch (error) {
    return status(
      `Backup failed: ${error instanceof Error ? error.message : 'folder unavailable or storage full'}. Earlier backups retained.`,
    );
  }
}
/**
 * Adopts `directory` for automatic backups only after a first verified backup was written there
 * (v0.16.6). Until then the earlier folder, its file list and the settings stay unchanged, so a
 * cancelled, refused or failed setup changes nothing. The new folder starts its own file list:
 * retention never touches files Kotoba did not write and verify there.
 */
export async function adoptBackupFolder(
  directory: BackupDirectory,
  preferences: { frequencyHours: number; retain: number },
  env = environment,
) {
  let candidate: BackupDevice = { directory, files: [] };
  const status = await writeLocalBackup(preferences, true, {
    ...env,
    getDevice: async () => candidate,
    saveDevice: async (value) => {
      candidate = value;
    },
  });
  const saved = !!candidate.lastSuccess;
  if (saved) await env.saveDevice(candidate);
  return { saved, status };
}
/** `adoptBackupFolder` under the backup lock, then automatic backups on with `preferences`. */
export async function setUpBackupFolder(
  directory: BackupDirectory,
  preferences: { frequencyHours: 1 | 24 | 168; retain: number },
) {
  const result = await navigator.locks.request('kotoba-backup', () =>
    adoptBackupFolder(directory, preferences),
  );
  if (result.saved)
    await db.settings.update('user', { automaticBackups: { enabled: true, ...preferences } });
  return result;
}
export async function runLocalBackup(manual = false) {
  if (!backupSupported()) return 'Folder backups are unavailable. Use Download full backup.';
  return navigator.locks.request('kotoba-backup', { ifAvailable: true }, async (lock) => {
    if (!lock) return 'Another Kotoba tab is backing up.';
    const settings = await db.settings.get('user');
    if (!manual && !settings?.automaticBackups?.enabled) return '';
    return writeLocalBackup(
      settings?.automaticBackups ?? { frequencyHours: 24, retain: 14 },
      manual,
    );
  });
}
