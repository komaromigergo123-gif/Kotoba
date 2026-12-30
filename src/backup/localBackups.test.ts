import { beforeEach, expect, it, vi } from 'vitest';
import { db, initialize } from '../db/database';
import { defaultSettings } from '../domain/models';
import { createBackup } from './snapshot';
import { packLibrary, readBackup } from './archive';
import { lastChange } from '../db/changeLog';
import { restoreBackup } from './restore';
import {
  STANDARD_BACKUPS,
  adoptBackupFolder,
  writeLocalBackup,
  type BackupDevice,
  type BackupDirectory,
} from './localBackups';

beforeEach(async () => {
  await db.delete();
  await db.open();
  await db.settings.put(defaultSettings);
});
async function setup() {
  let state: BackupDevice = { files: [] };
  const files = new Map<string, Blob>([['personal-notes.json', new Blob(['never remove'])]]);
  let permission: PermissionState = 'granted';
  let fail = false;
  let clock = new Date('2026-11-28T12:00:00.000Z');
  const directory: BackupDirectory = {
    name: 'isolated mock folder',
    queryPermission: async () => permission,
    requestPermission: async () => permission,
    getFileHandle: async (name, options) => {
      if (!files.has(name) && !options?.create)
        throw new DOMException('Not found', 'NotFoundError');
      return {
        getFile: async () => files.get(name) ?? new Blob([]),
        createWritable: async () => {
          let contents = new Blob([]);
          return {
            write: async (data) => {
              if (fail) throw new Error('Disk full');
              contents = data;
            },
            close: async () => {
              files.set(name, contents);
            },
            abort: async () => {},
          };
        },
      };
    },
    removeEntry: async (name) => {
      files.delete(name);
    },
  };
  state.directory = directory;
  const env = {
    getDevice: async () => state,
    saveDevice: async (value: BackupDevice) => {
      state = value;
    },
    create: () => packLibrary(),
    position: async () => ({
      words: await db.words.count(),
      seq: await db.transaction('r', db.changeLog, () => lastChange(db.changeLog)),
    }),
    clock: () => clock,
  };
  return {
    env,
    files,
    state: () => state,
    permission: (p: PermissionState) => {
      permission = p;
    },
    fail: () => {
      fail = true;
    },
    advance: (hours: number) => {
      clock = new Date(clock.getTime() + hours * 3600000);
    },
  };
}
const preferences = { frequencyHours: 24, retain: 2 };
it('requires folder permission, writes restorable files and skips unchanged data', async () => {
  const f = await setup();
  f.permission('prompt');
  expect(await writeLocalBackup(preferences, false, f.env)).toContain('permission required');
  expect(f.state().lastSuccess).toBeUndefined();
  f.permission('granted');
  expect(await writeLocalBackup(preferences, false, f.env)).toBe('Backup saved.');
  const file = f.state().files[0];
  expect(file.name).toMatch(/\.json\.gz$/);
  expect((await readBackup(f.files.get(file.name)!)).counts.settings).toBe(1);
  f.advance(48);
  expect(await writeLocalBackup(preferences, false, f.env)).toContain('No changed data');
  expect(f.state().files).toHaveLength(1);
});
it('obeys frequency, allows manual backups and only deletes owned unchanged files after success', async () => {
  const f = await setup();
  await writeLocalBackup(preferences, false, f.env);
  const first = f.state().files[0];
  f.files.set(first.name, new Blob(['a user replaced this file']));
  await db.settings.update('user', { theme: 'light' });
  expect(await writeLocalBackup(preferences, false, f.env)).toContain('next interval');
  await writeLocalBackup(preferences, true, f.env);
  const second = f.state().files[1];
  await writeLocalBackup({ ...preferences, retain: 1 }, true, f.env);
  expect(f.files.has(first.name)).toBe(true);
  expect(f.files.has(second.name)).toBe(false);
  expect(await f.files.get('personal-notes.json')!.text()).toBe('never remove');
});
it('decides whether a backup is due without reading the library (v0.18.0)', async () => {
  const f = await setup();
  await writeLocalBackup(preferences, false, f.env);
  const create = vi.fn(f.env.create);
  const env = { ...f.env, create };
  expect(await writeLocalBackup(preferences, false, env)).toContain('No changed data');
  await db.settings.update('user', { theme: 'light' });
  expect(await writeLocalBackup(preferences, false, env)).toContain('next interval');
  expect(create).not.toHaveBeenCalled();
  f.advance(25);
  expect(await writeLocalBackup(preferences, false, env)).toBe('Backup saved.');
  expect(create).toHaveBeenCalledOnce();
});
it('retains the last successful backup and timestamp after a failed write', async () => {
  const f = await setup();
  await writeLocalBackup(preferences, true, f.env);
  const saved = f.state().lastSuccess;
  const name = f.state().files[0].name;
  f.advance(25);
  f.fail();
  expect(await writeLocalBackup({ ...preferences, retain: 1 }, true, f.env)).toContain(
    'Backup failed: Disk full',
  );
  expect(f.state().lastSuccess).toBe(saved);
  expect(f.state().files).toHaveLength(1);
  expect(f.files.has(name)).toBe(true);
});
it('never exports device handles, and a restore keeps this device’s own folder and schedule', async () => {
  await initialize();
  const backup = await createBackup();
  const schedule = { enabled: true, frequencyHours: 24 as const, retain: 14 };
  // A file from another device never turns on backups that have no folder here (v0.17.0).
  backup.settings[0].automaticBackups = { ...schedule, frequencyHours: 1 };
  await restoreBackup(backup);
  expect((await db.settings.get('user'))!.automaticBackups).toBeUndefined();
  await db.deviceState.put({
    key: 'backups',
    value: { directory: { name: 'private directory' }, files: [] },
  });
  await db.settings.update('user', { automaticBackups: schedule });
  expect(JSON.stringify(await createBackup())).not.toContain('private directory');
  await restoreBackup(backup);
  expect((await db.deviceState.get('backups'))?.value).toMatchObject({
    directory: { name: 'private directory' },
  });
  expect((await db.settings.get('user'))!.automaticBackups).toEqual(schedule);
});
it('recovers an interrupted retention manifest when an owned older file is already absent', async () => {
  const f = await setup();
  await writeLocalBackup(preferences, true, f.env);
  const missing = f.state().files[0].name;
  f.files.delete(missing);
  expect(await writeLocalBackup({ ...preferences, retain: 1 }, true, f.env)).toBe('Backup saved.');
  expect(f.state().files).toHaveLength(1);
  expect(f.state().files[0].name).not.toBe(missing);
  expect(await f.files.get('personal-notes.json')!.text()).toBe('never remove');
});

it('adopts a new folder only after a verified first backup; refusal or failure changes nothing (v0.16.6)', async () => {
  const previous = await setup();
  await writeLocalBackup(preferences, true, previous.env);
  const before = structuredClone({ ...previous.state(), directory: undefined });
  const candidate = await setup();
  // The earlier folder's device state; each candidate brings its own folder I/O.
  const env = previous.env;
  candidate.permission('denied');
  const refused = await adoptBackupFolder(candidate.state().directory!, STANDARD_BACKUPS, env);
  expect(refused.saved).toBe(false);
  expect(refused.status).toContain('permission required');
  expect({ ...previous.state(), directory: undefined }).toEqual(before);
  candidate.permission('granted');
  candidate.fail();
  const failed = await adoptBackupFolder(candidate.state().directory!, STANDARD_BACKUPS, env);
  expect(failed.saved).toBe(false);
  expect(failed.status).toMatch(/^Backup failed/);
  expect({ ...previous.state(), directory: undefined }).toEqual(before);
  const fresh = await setup();
  const adopted = await adoptBackupFolder(fresh.state().directory!, STANDARD_BACKUPS, env);
  expect(adopted).toEqual({ saved: true, status: 'Backup saved.' });
  // The new folder starts its own list: earlier files are never removed by its retention.
  expect(previous.state().directory).toBe(fresh.state().directory);
  expect(previous.state().files).toHaveLength(1);
  expect([...fresh.files.keys()]).toContain(previous.state().files[0].name);
  expect(await fresh.files.get('personal-notes.json')!.text()).toBe('never remove');
});
