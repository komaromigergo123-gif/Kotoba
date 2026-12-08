import { ignoreLegacyWordFields } from '../domain/legacyVocabulary';
import { validateBackup, type Backup } from '../backup/snapshot';
import { timed } from '../app/startup';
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
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object')
    return `{${Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => compare(a, b))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`)
      .join(',')}}`;
  return JSON.stringify(value);
}
export function upgradeSyncBase(base: string) {
  if (!base.includes('"partOfSpeech":') && !base.includes('"jlpt":')) return base;
  return canonical(JSON.parse(base, (_key, value: unknown) => ignoreLegacyWordFields(value)));
}
export const content = (b: Backup, includeStudyTime = true) =>
  timed('snapshot-serialization', () => {
    const value = normalized(b);
    // Protocol v6 adds an optional word field, not a new content representation.
    // Retain byte equality with v0.5.3's durable format-5 acknowledgement so an
    // application upgrade alone cannot invent pending edits or an offline conflict.
    if (value.version >= 6) value.version = 5;
    const { folders, studyTime, ...snapshot } = value;
    return canonical({
      ...snapshot,
      ...(folders.length ? { folders } : {}),
      ...(includeStudyTime && studyTime.length ? { studyTime } : {}),
    });
  });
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
  if (new TextEncoder().encode(JSON.stringify(b)).length > MAX_SYNC_BYTES)
    throw new Error(
      'Synchronization snapshot exceeds 48 MiB. Local data and backups remain available.',
    );
  checked.add(b);
  return b;
}
/** Validates a received snapshot unless this module already checked that exact object. */
export function assertSnapshot(input: Backup) {
  if (!checked.has(input)) checkedSnapshot(input);
}
