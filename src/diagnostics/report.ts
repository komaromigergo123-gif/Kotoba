import { version } from '../../package.json';
import { BACKUP_VERSION, createBackup } from '../backup/snapshot';
import { getBackupDevice } from '../backup/localBackups';
import { db } from '../db/database';
import { cloud } from '../sync/client';
import { readSyncState } from '../sync/engine';
import { recoveryUsage } from '../sync/recovery';
import { syncSnapshot } from '../sync/service';
import { recentProblems } from './problems';
import { speedReport } from './speed';

/**
 * The report behind Report a problem (v0.17.0, issue #22 decision 82). It is built only when the
 * learner asks, shown before it is saved, and never sent anywhere. Every field is chosen here and
 * is a number, a yes/no, a time or one of a few fixed words; no text from the library, an answer,
 * a note, a file, an account or an error message is ever copied into it.
 */
const word = <T extends string>(value: unknown, allowed: readonly T[]) =>
  allowed.includes(value as T) ? (value as T) : 'other';

export function browserName(agent: string) {
  // Order matters: Edge and Samsung Internet also call themselves Chrome, and Chrome Safari.
  for (const [name, pattern] of [
    ['Edge', /Edg(?:A|iOS)?\/(\d+)/],
    ['Samsung Internet', /SamsungBrowser\/(\d+)/],
    ['Firefox', /(?:Firefox|FxiOS)\/(\d+)/],
    ['Chrome', /(?:Chrome|CriOS)\/(\d+)/],
    ['Safari', /Version\/(\d+)[\d.]* (?:Mobile\/\w+ )?Safari/],
  ] as const) {
    const match = pattern.exec(agent);
    if (match) return { browser: name, major: Number(match[1]) };
  }
  return { browser: 'other', major: 0 };
}
export const systemName = (agent: string) =>
  /Android/.test(agent)
    ? 'Android'
    : /iPhone|iPad|iPod/.test(agent)
      ? 'iOS'
      : /Windows/.test(agent)
        ? 'Windows'
        : /Mac OS X/.test(agent)
          ? 'macOS'
          : /Linux/.test(agent)
            ? 'Linux'
            : 'other';
const megabytes = (bytes?: number) =>
  bytes === undefined ? null : Math.round((bytes / 2 ** 20) * 10) / 10;
const time = (value?: string) =>
  value && !Number.isNaN(Date.parse(value)) ? new Date(value).toISOString() : null;

/** Where the learner was, as a fixed page name; an address can contain a pack's ID. */
const pageOf = (path: string) =>
  word(path.split('/').filter(Boolean)[0] ?? 'home', [
    'home',
    'practice',
    'vocabulary',
    'packs',
    'statistics',
    'settings',
  ]);

export async function diagnosticReport() {
  const [b, state, folder, estimate, persisted] = await Promise.all([
    createBackup(),
    readSyncState(),
    getBackupDevice(),
    navigator.storage?.estimate?.().catch(() => undefined),
    navigator.storage?.persisted?.().catch(() => undefined),
  ]);
  const sync = syncSnapshot();
  const settings = b.settings[0];
  const usage = state ? await recoveryUsage(state.owner) : { count: 0, bytes: 0 };
  const media = (query: string) => typeof matchMedia === 'function' && matchMedia(query).matches;
  return {
    report: 'kotoba-diagnostics-1',
    createdAt: new Date().toISOString(),
    app: {
      version,
      libraryFormat: BACKUP_VERSION,
      databaseVersion: db.verno,
      openedDatabaseVersion: (db.backendDB()?.version ?? 0) / 10,
      installed: media('(display-mode: standalone)'),
      update: word(window.kotobaUpdates?.getStatus(), [
        'idle',
        'checking',
        'current',
        'available',
        'offline',
        'unavailable',
        'error',
        'applying',
        'reload',
      ]),
      page: pageOf(location.hash.startsWith('#/') ? location.hash.slice(1) : location.pathname),
    },
    device: {
      ...browserName(navigator.userAgent),
      system: systemName(navigator.userAgent),
      width: window.innerWidth,
      height: window.innerHeight,
      pixelRatio: Math.round(window.devicePixelRatio * 100) / 100,
      touch: media('(pointer: coarse)'),
      reducedMotion: media('(prefers-reduced-motion: reduce)'),
      online: navigator.onLine,
      webLocks: !!navigator.locks,
      serviceWorker: 'serviceWorker' in navigator,
      cacheStorage: typeof caches !== 'undefined',
      folderBackups: 'showDirectoryPicker' in window,
      storageUsedMB: megabytes(estimate?.usage),
      storageLimitMB: megabytes(estimate?.quota),
      storagePersistent: persisted ?? null,
    },
    library: {
      words: b.words.length,
      packs: b.packs.length,
      folders: b.folders.length,
      sentences: b.examples.length,
      sessions: b.sessions.length,
      activeSessions: b.sessions.filter((s) => s.status === 'active').length,
      answers: b.attempts.length,
      studyTimeRows: b.studyTime.length,
    },
    settings: {
      theme: word(settings?.theme, ['dark', 'light', 'system']),
      animations: !!settings?.animations,
      audio: settings?.pronunciation?.enabled ?? true,
      voiceSource: word(settings?.pronunciation?.provider ?? 'neural', ['neural', 'local']),
      automaticBackups: !!settings?.automaticBackups?.enabled,
      backupFolder: !!folder.directory,
      lastFolderBackup: time(folder.lastSuccess),
    },
    synchronization: {
      available: !!cloud,
      connected: !!state,
      status: word(sync.phase, [
        'disconnected',
        'syncing',
        'synced',
        'pending',
        'offline',
        'migration',
        'conflict',
        'failed',
      ]),
      retrying: sync.retryable,
      needsAttention: sync.attention,
      storageFull: sync.storageFull,
      openConflict: !!state?.conflict,
      revision: state?.revision ?? null,
      lastSuccess: time(state?.lastSuccess),
      lastSizeMB: megabytes(state?.bytes),
      savedCopies: usage.count,
      savedCopiesMB: megabytes(usage.bytes),
    },
    speed: speedReport(),
    problems: recentProblems(),
  };
}
export type DiagnosticReport = Awaited<ReturnType<typeof diagnosticReport>>;
