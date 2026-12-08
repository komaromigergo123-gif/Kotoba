import { db } from '../db/database';
import type { Backup } from '../backup/snapshot';
import { canonical } from './snapshot';

/**
 * Recovery copies (A16). Each distinct library is stored once per owner under its exact-content
 * hash; a conflict references its stored copy instead of holding a second one. The latest pair an
 * operation saved, and the copy an open conflict needs, are pinned. Only exact duplicates are ever
 * removed automatically; other copies are removed by the learner after reviewing them.
 */
export const RECOVERY_PREFIX = 'sync-recovery-';
const pinsKey = 'sync-pinned-recovery';
export const MAX_RECOVERY_COPIES = 8;
export const MAX_RECOVERY_BYTES = 256 * 1024 * 1024;

export type RecoveryLabel = 'migration' | 'local-conflict' | 'remote-conflict';
type StoredCopy = {
  owner: string;
  snapshot: Backup;
  /** Absent on copies saved before v0.14.0; filled in on first use. */
  hash?: string;
  bytes?: number;
  savedAt?: string;
};
export type RecoveryCopy = Required<StoredCopy> & { key: string; label: string };
export class RecoveryCapacityError extends Error {
  constructor() {
    super(
      `Recovery copies on this device are full (${MAX_RECOVERY_COPIES} copies or 256 MiB). Download recovery copies, then remove older ones in Account & synchronization. Local data is unchanged.`,
    );
  }
}

const labelOf = (key: string) =>
  key.slice(RECOVERY_PREFIX.length).replace(/-[0-9a-f-]{36}$/, '') || 'migration';
const exact = (snapshot: Backup) => canonical({ ...snapshot, exportedAt: '' });
async function sha256(text: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
async function measure(snapshot: Backup) {
  const text = exact(snapshot);
  return { hash: await sha256(text), bytes: new TextEncoder().encode(text).length };
}
const ownRows = async (owner: string) =>
  (await db.deviceState.where('key').startsWith(RECOVERY_PREFIX).toArray()).filter(
    (row) => (row.value as StoredCopy).owner === owner,
  );

/** Every copy of `owner`, oldest first; older copies gain their hash and size once. */
export async function recoveryCopies(owner: string): Promise<RecoveryCopy[]> {
  const copies: RecoveryCopy[] = [];
  for (const row of await ownRows(owner)) {
    const value = row.value as StoredCopy;
    if (value.hash === undefined || value.bytes === undefined || value.savedAt === undefined) {
      Object.assign(value, await measure(value.snapshot), {
        savedAt: value.savedAt ?? value.snapshot.exportedAt ?? '',
      });
      // Only the description changes; a removed or replaced row is left alone.
      await db.transaction('rw', db.deviceState, async () => {
        if ((await db.deviceState.get(row.key))?.value) await db.deviceState.put(row);
      });
    }
    copies.push({ ...(value as Required<StoredCopy>), key: row.key, label: labelOf(row.key) });
  }
  return copies.sort((a, b) => a.savedAt.localeCompare(b.savedAt) || a.key.localeCompare(b.key));
}

/** The latest copy of this device's library and of the remote library, per owner. */
type Pins = { owner: string; local?: string; remote?: string };
const side = (label: RecoveryLabel) => (label === 'remote-conflict' ? 'remote' : 'local');
const readPins = async (owner: string) => {
  const pins = (await db.deviceState.get(pinsKey))?.value as Pins | undefined;
  return pins?.owner === owner ? pins : { owner };
};
/** Keys pinned for `owner`: the latest saved pair and any copy an open conflict references. */
export async function pinnedRecovery(owner: string) {
  const pins = await readPins(owner);
  const state = (await db.deviceState.get('sync-state'))?.value as
    { owner: string; conflict?: { copy?: string } } | undefined;
  return new Set([
    ...[pins.local, pins.remote].filter((key): key is string => !!key),
    ...(state?.owner === owner && state.conflict?.copy ? [state.conflict.copy] : []),
  ]);
}

/**
 * Saves `entries` as one atomic group before a destructive or conflict-recording step and pins it
 * as the latest pair. An equal existing copy is reused. `then` runs inside the same transaction
 * with the resulting keys, in entry order. Needing more than the ceiling throws before anything
 * is written; a storage quota failure aborts the transaction and leaves every copy in place.
 */
export async function saveRecovery<T>(
  owner: string,
  entries: { label: RecoveryLabel; snapshot: Backup }[],
  then?: (keys: string[]) => Promise<T>,
): Promise<T | undefined> {
  await recoveryCopies(owner); // describes older copies first
  const measured = await Promise.all(
    entries.map(async (entry) => ({ ...entry, ...(await measure(entry.snapshot)) })),
  );
  return db.transaction('rw', db.deviceState, async () => {
    const rows = await ownRows(owner);
    const byHash = new Map<string, string>();
    for (const row of rows) {
      const { hash } = row.value as StoredCopy;
      // Exact duplicates are the only copies removed without the learner's decision.
      if (hash && byHash.has(hash)) await db.deviceState.delete(row.key);
      else if (hash) byHash.set(hash, row.key);
    }
    let count = byHash.size;
    let bytes = rows
      .filter((row) => byHash.get((row.value as StoredCopy).hash ?? '') === row.key)
      .reduce((sum, row) => sum + ((row.value as StoredCopy).bytes ?? 0), 0);
    const keys: string[] = [];
    const pins = await readPins(owner);
    const savedAt = new Date().toISOString();
    for (const entry of measured) {
      const existing = byHash.get(entry.hash);
      if (existing) {
        pins[side(entry.label)] = existing;
        keys.push(existing);
        continue;
      }
      count++;
      bytes += entry.bytes;
      if (count > MAX_RECOVERY_COPIES || bytes > MAX_RECOVERY_BYTES)
        throw new RecoveryCapacityError();
      const key = `${RECOVERY_PREFIX}${entry.label}-${crypto.randomUUID()}`;
      await db.deviceState.put({
        key,
        value: {
          owner,
          snapshot: entry.snapshot,
          hash: entry.hash,
          bytes: entry.bytes,
          savedAt,
        } satisfies StoredCopy,
      });
      byHash.set(entry.hash, key);
      pins[side(entry.label)] = key;
      keys.push(key);
    }
    await db.deviceState.put({ key: pinsKey, value: pins });
    return then?.(keys);
  });
}

/** Cheap check for showing the removal action: reads keys and pins, never the copies. */
export async function hasUnpinnedRecovery(owner: string) {
  const pins = await readPins(owner);
  return (await db.deviceState.where('key').startsWith(RECOVERY_PREFIX).primaryKeys()).some(
    (key) => key !== pins.local && key !== pins.remote,
  );
}
/** Copies the learner may remove: everything that is neither pinned nor needed by a conflict. */
export async function removableRecovery(owner: string) {
  const pinned = await pinnedRecovery(owner);
  return (await recoveryCopies(owner)).filter((copy) => !pinned.has(copy.key));
}

/** Removes exactly the reviewed copies that are still removable. */
export async function removeRecovery(owner: string, keys: string[]) {
  await db.transaction('rw', db.deviceState, async () => {
    const pinned = await pinnedRecovery(owner);
    for (const key of keys) {
      const row = await db.deviceState.get(key);
      if (row && (row.value as StoredCopy).owner === owner && !pinned.has(key))
        await db.deviceState.delete(key);
    }
  });
}

/** The library a conflict preserved: held inline by older builds, otherwise a stored copy. */
export async function conflictSnapshot(conflict: { snapshot: Backup | null; copy?: string }) {
  if (conflict.snapshot || !conflict.copy) return conflict.snapshot;
  return (
    ((await db.deviceState.get(conflict.copy))?.value as StoredCopy | undefined)?.snapshot ?? null
  );
}
