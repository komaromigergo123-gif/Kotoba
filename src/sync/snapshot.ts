import { ignoreLegacyWordFields } from '../domain/legacyVocabulary';
import { validateBackup, type Backup } from '../backup/snapshot';
import { timed } from '../app/startup';
import { utf8Length } from '../domain/utf8';
import type { Settings } from '../domain/models';
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export const portableTables = [
  'words',
  'packs',
  'folders',
  'examples',
  'sessions',
  'attempts',
  'settings',
  'metadata',
  'packLearning',
  'undoCheckpoints',
  'corrections',
  'studyTime',
] as const;
/**
 * Theme and shortcuts belong to the device (v0.17.0, issue #22 decision 40), but the settings row
 * needs a theme for every client, and earlier versions still synchronize both. The account
 * therefore keeps the values it last held: this device sends those instead of its own, so
 * changing them here is never a pending change, a conflict or a change on another device.
 */
export const devicePreferences = ['theme', 'shortcuts'] as const;
/** The settings row of a canonical content string, read without parsing the whole library. */
export function settingsOfContent(base: string): Settings | undefined {
  const start = base.indexOf('"settings":[');
  if (start < 0) return undefined;
  const from = start + '"settings":'.length;
  // Canonical keys are sorted, and a quote inside a string value is escaped, so only a real
  // following table can match.
  const ends = ['],"studyTime":', '],"undoCheckpoints":']
    .map((next) => base.indexOf(next, from))
    .filter((at) => at >= 0);
  if (!ends.length) return undefined;
  return (JSON.parse(base.slice(from, Math.min(...ends) + 1)) as Settings[])[0];
}
/** `b` as this device sends it: device preferences replaced by the account's own values. */
export function withAccountPreferences(b: Backup, base?: string): Backup {
  const account = base ? settingsOfContent(base) : undefined;
  if (!account) return b;
  return {
    ...b,
    settings: b.settings.map((row) => {
      const settings = { ...row, theme: account.theme, shortcuts: account.shortcuts };
      if (!settings.shortcuts) delete settings.shortcuts;
      return settings;
    }),
  };
}
/** Device voice and directory preferences never cross devices. */
export function portable(input: Backup): Backup {
  return normalized(structuredClone(input));
}
/** Canonicalization reads nested records; only sorting/preferences need copies. */
function normalized(input: Backup): Backup {
  const b = { ...input, folders: input.folders ?? [] };
  b.exportedAt = '';
  for (const name of portableTables)
    Object.assign(b, {
      [name]: [...(input[name] ?? [])].sort((a, b) => compare(rowId(a), rowId(b))),
    });
  b.settings = b.settings.map((setting) => {
    const s = {
      ...setting,
      pronunciation: setting.pronunciation ? { ...setting.pronunciation } : undefined,
    };
    delete s.automaticBackups;
    if (s.pronunciation) s.pronunciation.voiceURI = '';
    return s;
  });
  return b;
}
export function rowId(row: unknown): string {
  const r = row as Record<string, unknown>;
  return String(r.id ?? r.key ?? r.packId ?? r.scope);
}
export function snapshotDelta(before: Backup, after: Backup) {
  const tables: Record<string, { upsert: unknown[]; remove: string[] }> = {};
  for (const name of portableTables) {
    const previous = new Map((before[name] ?? []).map((r) => [rowId(r), canonical(r)]));
    const next = new Set((after[name] ?? []).map(rowId));
    const upsert = (after[name] ?? []).filter((r) => previous.get(rowId(r)) !== canonical(r));
    const remove = [...previous.keys()].filter((id) => !next.has(id));
    if (upsert.length || remove.length) tables[name] = { upsert, remove };
  }
  return { format: 'kotoba-delta', tables };
}
// A snapshot repeats the same field names thousands of times. Keep quoted keys bounded
// (some dictionary keys are user data), and sort keys directly without entry tuples.
const quotedKeys = new Map<string, string>();
function field(key: string) {
  const cached = quotedKeys.get(key);
  if (cached) return cached;
  const text = JSON.stringify(key) + ':';
  if (quotedKeys.size < 512 && key.length <= 64) quotedKeys.set(key, text);
  return text;
}
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (!value || typeof value !== 'object') return JSON.stringify(value);
  const object = value as Record<string, unknown>;
  const fields: string[] = [];
  for (const key of Object.keys(object).sort()) {
    const item = object[key];
    if (item !== undefined) fields.push(field(key) + canonical(item));
  }
  return `{${fields.join(',')}}`;
}
export function upgradeSyncBase(base: string) {
  if (!base.includes('"partOfSpeech":') && !base.includes('"jlpt":')) return base;
  return canonical(JSON.parse(base, (_key, value: unknown) => ignoreLegacyWordFields(value)));
}
function contentShape(b: Backup, includeStudyTime: boolean): Record<string, unknown> {
  const value = normalized(b);
  // Protocol v6 adds an optional word field, not a new content representation.
  // Retain byte equality with v0.5.3's durable format-5 acknowledgement so an
  // application upgrade alone cannot invent pending edits or an offline conflict.
  if (value.version >= 6) value.version = 5;
  const { folders, studyTime, ...snapshot } = value;
  return {
    ...snapshot,
    ...(folders.length ? { folders } : {}),
    ...(includeStudyTime && studyTime.length ? { studyTime } : {}),
  };
}
export const content = (b: Backup, includeStudyTime = true) =>
  timed('snapshot-serialization', () => canonical(contentShape(b, includeStudyTime)));

/** The sync engine owns this detached snapshot. Let foreground input run between batches
 * of rows, after the read transaction and before comparing or acknowledging any bytes. */
export function backgroundContent(b: Backup) {
  return timed('snapshot-serialization', async () => {
    const snapshot = contentShape(b, true);
    const fields: string[] = [];
    let start = performance.now();
    for (const key of Object.keys(snapshot).sort()) {
      const table = snapshot[key];
      if (!Array.isArray(table)) {
        if (table !== undefined) fields.push(field(key) + canonical(table));
        continue;
      }
      const rows: string[] = [];
      for (const row of table) {
        rows.push(canonical(row));
        if (
          performance.now() - start >= 12 &&
          typeof document !== 'undefined' &&
          !document.hidden
        ) {
          const { scheduler } = globalThis as { scheduler?: { yield?: () => Promise<void> } };
          if (scheduler?.yield) await scheduler.yield();
          else await new Promise((resolve) => setTimeout(resolve, 0));
          start = performance.now();
        }
      }
      fields.push(field(key) + '[' + rows.join(',') + ']');
    }
    return '{' + fields.join(',') + '}';
  });
}
export const isEmpty = (b: Backup) =>
  !b.words.length &&
  !b.packs.length &&
  !b.folders?.length &&
  !b.examples.length &&
  !b.sessions.length &&
  !b.attempts.length &&
  !b.corrections.length &&
  !b.studyTime?.length &&
  !b.packLearning.length &&
  !b.settings.some((setting) => setting.vocabularyTags?.length);
export const MAX_SYNC_BYTES = 48 * 1024 * 1024;
/** The limit of the transport in use: one whole snapshot unless rows are synchronized. */
let limit = MAX_SYNC_BYTES;
export const syncLimit = () => limit;
export const setSyncLimit = (bytes: number) => {
  limit = bytes;
};
/** Three quarters of the limit: from here the learner is told that it approaches (v0.17.0). */
export const nearSyncLimit = (bytes: number) => bytes > limit * 0.75;
let measuredBytes: number | undefined;
/** The size of the last snapshot validated for the account; undefined before the first one. */
export const lastSnapshotBytes = () => measuredBytes;
/** Snapshots this module produced; validation and the size check ran on them once (A15). */
const checked = new WeakSet<object>();
/**
 * A validated, portable copy. A snapshot this function returned earlier (such as the transport's
 * cached download or a sent upload) is copied without validating it again.
 */
export function checkedSnapshot(input: unknown) {
  if (input && typeof input === 'object' && checked.has(input)) {
    const copy = portable(input as Backup);
    checked.add(copy);
    return copy;
  }
  const b = timed('snapshot-validation', () => portable(validateBackup(input)));
  measuredBytes = utf8Length(JSON.stringify(b));
  if (measuredBytes > limit)
    throw new Error(
      `Synchronization snapshot exceeds ${limit / 2 ** 20} MiB. Local data and backups remain available.`,
    );
  checked.add(b);
  return b;
}
/** Validates a received snapshot unless this module already checked that exact object. */
export function assertSnapshot(input: Backup) {
  if (!checked.has(input)) checkedSnapshot(input);
}
