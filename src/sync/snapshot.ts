import { validateBackup, type Backup } from '../transfer/files';
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export const portableTables = [
  'words',
  'packs',
  'examples',
  'sessions',
  'attempts',
  'settings',
  'metadata',
  'packLearning',
  'undoCheckpoints',
  'corrections',
] as const;
/** Device voice and directory preferences never cross devices. */
export function portable(input: Backup): Backup {
  const b = structuredClone(input);
  b.exportedAt = '';
  for (const name of portableTables) b[name].sort((a, b) => compare(rowId(a), rowId(b)));
  b.settings = b.settings.map((s) => {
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
    const previous = new Map(before[name].map((r) => [rowId(r), canonical(r)]));
    const next = new Set(after[name].map(rowId));
    const upsert = after[name].filter((r) => previous.get(rowId(r)) !== canonical(r));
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
export const content = (b: Backup) => canonical(portable(b));
export const isEmpty = (b: Backup) =>
  !b.words.length &&
  !b.packs.length &&
  !b.examples.length &&
  !b.sessions.length &&
  !b.attempts.length &&
  !b.corrections.length &&
  !b.packLearning.length;
export const MAX_SYNC_BYTES = 48 * 1024 * 1024;
export function checkedSnapshot(input: unknown) {
  const b = portable(validateBackup(input));
  if (new TextEncoder().encode(JSON.stringify(b)).length > MAX_SYNC_BYTES)
    throw new Error(
      'Synchronization snapshot exceeds 48 MiB. Local data and backups remain available.',
    );
  return b;
}
