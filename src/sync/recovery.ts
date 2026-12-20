import { db } from '../db/database';
import type { Backup } from '../backup/snapshot';
import { content } from './snapshot';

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
  /**
   * 2 (v0.16.5): `hash` identifies the library content as synchronization compares it (row
   * order, export time, format number and device-only preferences ignored). Copies measured
   * earlier by their raw bytes are measured again once, so equal libraries share one copy.
   */
  hashVersion?: 2;
};
export type RecoveryCopy = Required<Omit<StoredCopy, 'hashVersion'>> & {
  key: string;
  label: string;
};
export class RecoveryCapacityError extends Error {
  constructor() {
    super(
      `Recovery copies on this device are full (${MAX_RECOVERY_COPIES} copies or 256 MiB). Download recovery copies, then remove older ones in Settings → Account. Local data is unchanged.`,
    );
  }
}

const labelOf = (key: string) =>
  key.slice(RECOVERY_PREFIX.length).replace(/-[0-9a-f-]{36}$/, '') || 'migration';
export async function sha256(text: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
async function measure(snapshot: Backup) {
  const text = content(snapshot);
  return {
    hash: await sha256(text),
    bytes: new TextEncoder().encode(text).length,
    hashVersion: 2 as const,
  };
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
    if (value.hashVersion !== 2 || value.bytes === undefined || value.savedAt === undefined) {
      const measured = await measure(value.snapshot);
      Object.assign(value, {
        hash: measured.hash,
        hashVersion: measured.hashVersion,
        // The recorded size of a stored copy stays its size.
        bytes: value.bytes ?? measured.bytes,
        savedAt: value.savedAt ?? value.snapshot.exportedAt ?? '',
      });
      // Only the description changes; a removed or replaced row is left alone.
      await db.transaction('rw', db.deviceState, async () => {
        if ((await db.deviceState.get(row.key))?.value) await db.deviceState.put(row);
      });
    }
    const { hashVersion: _version, ...described } = value as Required<StoredCopy>;
    copies.push({ ...described, key: row.key, label: labelOf(row.key) });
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
    const pinned = await pinnedRecovery(owner);
    // Pinned copies first, so a duplicate never removes a copy a pin or conflict refers to.
    const rows = (await ownRows(owner)).sort(
      (a, b) => Number(pinned.has(b.key)) - Number(pinned.has(a.key)),
    );
    const byHash = new Map<string, string>();
    for (const row of rows) {
      const { hash } = row.value as StoredCopy;
      // Duplicates of the same library are the only copies removed without the learner's
      // decision, and never a pinned one.
      if (hash && byHash.has(hash) && !pinned.has(row.key)) await db.deviceState.delete(row.key);
      else if (hash && !byHash.has(hash)) byHash.set(hash, row.key);
    }
    const stored = rows.filter((row) => {
      const { hash } = row.value as StoredCopy;
      return !hash || byHash.get(hash) === row.key || pinned.has(row.key);
    });
    let count = stored.length;
    let bytes = stored.reduce((sum, row) => sum + ((row.value as StoredCopy).bytes ?? 0), 0);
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
          hashVersion: 2,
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
  const pinned = await pinnedRecovery(owner);
  return (await db.deviceState.where('key').startsWith(RECOVERY_PREFIX).primaryKeys()).some(
    (key) => !pinned.has(key),
  );
}
/** Whether copies of `owner` fill the recovery storage, so the next copy group cannot fit. */
export async function recoveryUsage(owner: string) {
  const copies = await recoveryCopies(owner);
  return {
    count: copies.length,
    bytes: copies.reduce((sum, copy) => sum + copy.bytes, 0),
  };
}

/**
 * The copies for the guided cleanup (v0.16.5), newest first. `kept` copies are the latest pair
 * and any copy an open conflict needs; they are never offered. A copy is `synchronized` when it
 * equals both this device's current library and the library the account last acknowledged, so
 * its content exists on the device and in the cloud. Nothing is removed here.
 */
export async function recoveryReview(owner: string, localContent: string, base?: string) {
  const [copies, pinned] = await Promise.all([recoveryCopies(owner), pinnedRecovery(owner)]);
  const current = localContent === base ? await sha256(localContent) : undefined;
  return copies.reverse().map((copy) => ({
    ...copy,
    kept: pinned.has(copy.key),
    synchronized: copy.hash === current,
  }));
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
