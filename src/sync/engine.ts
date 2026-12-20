import { retainGroupUnlocks } from '../guided/models';
import { db } from '../db/database';
import { createBackup, validateBackup, type Backup } from '../backup/snapshot';
import {
  assertSnapshot,
  canonical,
  checkedSnapshot,
  content,
  isEmpty,
  portableTables,
} from './snapshot';
import { localChangeMarker } from '../db/changes';
import { mergeStudyTime } from '../study/ledger';
import { RetryableSyncError } from './errors';
import { saveRecovery, type RecoveryLabel } from './recovery';
import {
  generationOf,
  generationOfContent,
  withFreshGeneration,
  type Generation,
} from '../study/generation';

export type Remote = { revision: number; snapshot: Backup | null };
export interface Transport {
  pull(fresh?: boolean, knownRevision?: number): Promise<Remote>;
  /**
   * `generation` is the study-time generation of the acknowledged revision being replaced; a
   * snapshot carrying another one is sent as an explicit, full replacement (A37).
   */
  push(
    revision: number,
    snapshot: Backup,
    generation: Generation,
    operation?: Operation,
    acknowledged?: AcknowledgedBase,
  ): Promise<number>;
  /** The server's receipt for a committed operation, or null if unknown or expired (A39). */
  receipt?(operationId: string): Promise<{ revision: number; hash: string } | null>;
  /** Rechecks the authenticated owner before local apply, acknowledgement or recovery (A39). */
  verify?(): Promise<void>;
}
/**
 * The server content this device acknowledged at `revision`, persisted across reloads, with the
 * format version the server row holds. A transport without a cached download builds its delta
 * against it (AUD-02); without a known version it sends a full snapshot.
 */
export type AcknowledgedBase = { revision: number; content: string; version?: number };
export interface SyncState {
  owner: string;
  revision: number;
  base: string;
  /**
   * The format version of the server row whose content is `base` (v0.14.5). Set wherever `base`
   * is set; absent in earlier states, where the next upload is a full snapshot.
   */
  baseVersion?: number;
  lastSuccess?: string;
  /** Since v0.14.0 the remote library is held once, in the recovery copy `copy` (A16). */
  conflict?: Remote & { copy?: string };
}
const stateKey = 'sync-state';
/**
 * Upload identity (A39). The transport computes the SHA-256 of the exact payload it sends and
 * calls `record` with it before dispatch; the server verifies that hash and binds its receipt for
 * `id` to it, so a matching receipt proves that this payload committed.
 */
export type Operation = { id: string; record(hash: string): Promise<void> };
/** An upload that may have committed without its acknowledgement arriving. */
type PendingWrite = {
  id: string;
  hash: string;
  owner: string;
  revision: number;
  content: string;
  /** The format version the server row holds once this write commits (v0.14.5). */
  version?: number;
};
const pendingKey = 'sync-pending-write';
const readPending = async (owner: string) => {
  const pending = (await db.deviceState.get(pendingKey))?.value as PendingWrite | undefined;
  return pending?.owner === owner ? pending : undefined;
};
/** Records an acknowledgement and retires the pending write in one transaction. */
const acknowledge = (state: SyncState) =>
  db.transaction('rw', db.deviceState, async () => {
    await writeState(state);
    await db.deviceState.delete(pendingKey);
  });
export const readSyncState = async () =>
  (await db.deviceState.get(stateKey))?.value as SyncState | undefined;
/** Local content read while the change marker held `marker` (A15). */
let observed: { marker: number; content: string; at: number } | undefined;
/** Bounds the effect of a change notification that never arrived. */
const OBSERVATION_MS = 5 * 60_000;
async function readLocal() {
  const marker = localChangeMarker();
  const local = await createBackup();
  const value = content(local);
  if (localChangeMarker() === marker) observed = { marker, content: value, at: Date.now() };
  return { local, content: value };
}
/** No portable write was requested since the local content was recently read as `base`. */
const unchangedSince = (base: string) =>
  observed?.marker === localChangeMarker() &&
  Date.now() - observed.at < OBSERVATION_MS &&
  observed.content === base;
/** Whether this device holds local changes that the acknowledged revision does not contain. */
export const hasPendingChanges = async (state: SyncState) =>
  !unchangedSince(state.base) && (await readLocal()).content !== state.base;
const writeState = async (state: SyncState) => {
  await db.deviceState.put({ key: stateKey, value: state });
};
/**
 * Recheck library edits under the write lock and retain newer time checkpoints. Study-time rows
 * merge by greatest checkpoint only within the generation `snapshot` carries (A37): the generation
 * row is library content, so the three-way check against the acknowledged base has already chosen
 * the authoritative ledger, and rows of a replaced generation are never merged back into it.
 */
async function apply(snapshot: Backup, expectedLibrary: string, state: SyncState, remote?: Backup) {
  const b = checkedSnapshot(snapshot);
  const generation = generationOf(b);
  const sameLedger = (other: Backup) => generationOf(other) === generation;
  const remoteStudyTime = remote && sameLedger(remote) ? remote.studyTime : [];
  const remoteProgress = remote?.packLearning ?? [];
  await db.transaction('rw', db.tables, async () => {
    const local = await createBackup();
    if (content(local, false) !== expectedLibrary)
      throw new RetryableSyncError(
        'Local data changed during synchronization. Retrying safely.',
        'local-edit',
      );
    const localProgress = new Map(
      local.packLearning.map((learning) => [learning.packId, learning]),
    );
    const otherProgress = new Map(remoteProgress.map((learning) => [learning.packId, learning]));
    b.packLearning = b.packLearning.map((learning) =>
      retainGroupUnlocks(
        retainGroupUnlocks(learning, localProgress.get(learning.packId)),
        otherProgress.get(learning.packId),
      ),
    );
    const localStudyTime = sameLedger(local) ? local.studyTime : [];
    b.studyTime = mergeStudyTime(mergeStudyTime(b.studyTime, localStudyTime), remoteStudyTime);
    if (content(b, false) === expectedLibrary) {
      const previous = new Map(local.studyTime.map((row) => [row.id, row.durationMs]));
      await db.studyTime.bulkPut(
        b.studyTime.filter((row) => row.durationMs > (previous.get(row.id) ?? 0)),
      );
      await writeState(state);
      return;
    }
    const settings = await db.settings.get('user');
    for (const name of portableTables) await db.table(name).clear();
    for (const name of portableTables) await db.table(name).bulkPut(b[name]);
    const incoming = await db.settings.get('user');
    if (incoming && settings)
      await db.settings.update('user', {
        automaticBackups: settings.automaticBackups,
        pronunciation: incoming.pronunciation
          ? { ...incoming.pronunciation, voiceURI: settings.pronunciation?.voiceURI ?? '' }
          : undefined,
      });
    await writeState(state);
  });
}

function libraryBase(base: string) {
  if (!base.includes('"studyTime":')) return base;
  const { studyTime: _studyTime, ...library } = JSON.parse(base) as Record<string, unknown>;
  return canonical(library);
}
export class SyncEngine {
  constructor(
    private transport: Transport,
    private owner: string,
    private stage: (stage: string) => void = () => {},
  ) {}
  /**
   * Uploads `content` as one identified operation: the pending write is persisted before
   * dispatch, so a lost acknowledgement can be recovered from the server's receipt (A39).
   */
  private async upload(
    revision: number,
    snapshot: Backup,
    content: string,
    generation: Generation,
    acknowledged?: AcknowledgedBase,
  ) {
    const id = crypto.randomUUID();
    const version = snapshot.version;
    const committed = await this.transport.push(
      revision,
      snapshot,
      generation,
      {
        id,
        record: async (hash) => {
          await db.deviceState.put({
            key: pendingKey,
            value: {
              id,
              hash,
              owner: this.owner,
              revision,
              content,
              version,
            } satisfies PendingWrite,
          });
        },
      },
      acknowledged,
    );
    await this.verified();
    return committed;
  }
  /**
   * Resolves a pending write before reconciling. A matching receipt acknowledges exactly the sent
   * content, even if newer local or remote edits followed. Without a receipt (never committed or
   * expired) the decision waits for the remote read: an unchanged revision means it never
   * committed; otherwise only exact readback equality acknowledges it, and any other state is
   * left to the ordinary three-way comparison, which preserves both versions if they diverge.
   */
  private async recoverPending(state: SyncState) {
    const pending = await readPending(this.owner);
    if (!pending || pending.revision !== state.revision) {
      if (pending) await db.deviceState.delete(pendingKey);
      return { state };
    }
    this.stage('Checking an unacknowledged upload');
    const receipt = (await this.transport.receipt?.(pending.id)) ?? null;
    await this.verified();
    // The receipt carries the server's hash of the committed payload, based on the pending revision.
    if (receipt?.hash === pending.hash && receipt.revision === pending.revision + 1) {
      const acknowledged = {
        ...state,
        revision: receipt.revision,
        base: pending.content,
        baseVersion: pending.version,
      };
      await acknowledge(acknowledged);
      return { state: acknowledged };
    }
    return { state, pending };
  }
  /** Records a conflict that references its stored remote copy, atomically with the copies. */
  private preserveConflict(
    state: SyncState,
    revision: number,
    copies: { label: RecoveryLabel; snapshot: Backup }[],
  ) {
    return saveRecovery(this.owner, copies, (keys) =>
      writeState({ ...state, conflict: { revision, snapshot: null, copy: keys.at(-1) } }),
    );
  }
  /** Identity is rechecked after every remote operation and before local writes (A39). */
  private async verified() {
    await this.transport.verify?.();
  }
  private async state() {
    const state = await readSyncState();
    if (state && state.owner !== this.owner)
      throw new Error('This device belongs to another account. Sign out safely first.');
    return state;
  }
  /** Explicit first connection; never uploads a populated desktop implicitly. */
  async connect(confirmUpload = false, expectedLibrary?: string) {
    this.stage('Checking account binding');
    if (await this.state()) {
      if (confirmUpload)
        throw new Error('This device is already connected. Review the synchronization status.');
      return this.sync();
    }
    this.stage('Creating local recovery snapshot');
    const local = await createBackup();
    this.stage('Reading remote library');
    const remote = await this.transport.pull();
    if (confirmUpload && (remote.revision !== 0 || remote.snapshot))
      throw new Error('A remote library already exists. Review the connection options.');
    if (expectedLibrary !== undefined && content(local, false) !== expectedLibrary)
      throw new Error('The local library changed. Review the upload again.');
    if (remote.snapshot) assertSnapshot(remote.snapshot);
    await this.verified();
    this.stage('Saving local recovery copy');
    const migration = { label: 'migration' as const, snapshot: local };
    // An empty device, or one already holding the same library, adopts the account's library;
    // only different libraries need a decision (v0.16.5: no conflict for an identical library).
    if (remote.snapshot && (isEmpty(local) || content(local) === content(remote.snapshot))) {
      await saveRecovery(this.owner, [migration]);
      await apply(remote.snapshot, content(local, false), {
        owner: this.owner,
        revision: remote.revision,
        base: content(remote.snapshot),
        baseVersion: remote.snapshot.version,
        lastSuccess: new Date().toISOString(),
      });
    } else if (remote.snapshot) {
      await saveRecovery(
        this.owner,
        [migration, { label: 'remote-conflict', snapshot: remote.snapshot }],
        ([, copy]) =>
          writeState({
            owner: this.owner,
            revision: remote.revision,
            base: '',
            conflict: { revision: remote.revision, snapshot: null, copy },
          }),
      );
    } else {
      // Nothing changes before the upload is confirmed, so only a confirmed upload saves its
      // recovery copy (v0.16.5: repeated attempts no longer add copies).
      if (!confirmUpload)
        throw new Error('Confirm the initial upload to connect this library.');
      await saveRecovery(this.owner, [migration]);
      this.stage('Validating local backup');
      const snapshot = checkedSnapshot(local);
      this.stage('Uploading initial library');
      const revision = await this.transport.push(remote.revision, snapshot, null);
      this.stage('Verifying remote readback');
      const verified = await this.transport.pull(true);
      if (
        verified.revision !== revision ||
        !verified.snapshot ||
        content(verified.snapshot) !== content(snapshot)
      )
        throw new Error(
          'Remote verification failed. Local data is preserved; reconnect to recover.',
        );
      await this.verified();
      await writeState({
        owner: this.owner,
        revision,
        base: content(snapshot),
        baseVersion: snapshot.version,
        lastSuccess: new Date().toISOString(),
      });
    }
  }
  /** `thorough` (an explicit Sync now) always reads the complete local library. */
  async sync(thorough = false): Promise<void> {
    this.stage('Checking account binding');
    const current = await this.state();
    if (!current) return;
    if (current.conflict)
      throw new Error('Conflicting changes are preserved. Resolve them in Settings.');
    const { state, pending } = await this.recoverPending(current);
    // An idle device skips reading and serializing its library (A15).
    const idle = !thorough && !pending && unchangedSince(state.base);
    this.stage('Reading local library');
    const read = idle ? undefined : await readLocal();
    this.stage('Reading remote library');
    const remote = await this.transport.pull(false, state.revision);
    if (remote.snapshot) assertSnapshot(remote.snapshot);
    await this.verified();
    if (idle && remote.revision === state.revision) {
      await writeState({ ...state, lastSuccess: new Date().toISOString() });
      return;
    }
    const { local, content: localContent } = read ?? (await readLocal());
    // Serialized once per cycle (A15).
    const remoteContent = remote.snapshot && content(remote.snapshot);
    if (pending) {
      if (remoteContent === pending.content) {
        // The receipt expired, but the server holds exactly what was sent.
        await acknowledge({
          ...state,
          revision: remote.revision,
          base: pending.content,
          baseVersion: remote.snapshot!.version,
        });
        return this.sync();
      }
      await db.deviceState.delete(pendingKey);
    }
    if (
      remote.revision < state.revision ||
      (remote.revision !== state.revision && remote.revision > 0 && !remote.snapshot)
    )
      throw new Error('Unexpected server revision. Local data preserved.');
    if (remote.revision !== state.revision) {
      if (remote.snapshot && remoteContent === localContent) {
        await writeState({
          ...state,
          revision: remote.revision,
          base: localContent,
          baseVersion: remote.snapshot.version,
          lastSuccess: new Date().toISOString(),
        });
      } else if (remote.snapshot) {
        const base = libraryBase(state.base);
        const localLibrary = content(local, false);
        const remoteLibrary = content(remote.snapshot, false);
        if (localLibrary === base || remoteLibrary === base || localLibrary === remoteLibrary) {
          await apply(
            localLibrary === base ? remote.snapshot : local,
            localLibrary,
            {
              ...state,
              revision: remote.revision,
              base: remoteContent!,
              baseVersion: remote.snapshot.version,
              lastSuccess: new Date().toISOString(),
            },
            remote.snapshot,
          );
          return;
        }
        await this.preserveConflict(state, remote.revision, [
          { label: 'local-conflict', snapshot: local },
          { label: 'remote-conflict', snapshot: remote.snapshot },
        ]);
        throw new Error('Conflicting offline changes. Both versions are preserved in Settings.');
      }
      return;
    }
    if (localContent !== state.base) {
      this.stage('Validating and uploading changes');
      const snapshot = checkedSnapshot(local);
      const revision = await this.upload(
        state.revision,
        snapshot,
        localContent,
        generationOfContent(state.base),
        { revision: state.revision, content: state.base, version: state.baseVersion },
      );
      // Acknowledges exactly the sent snapshot. Later edits remain pending across restarts.
      await acknowledge({
        ...state,
        revision,
        base: localContent,
        baseVersion: snapshot.version,
        lastSuccess: new Date().toISOString(),
      });
    } else await writeState({ ...state, lastSuccess: new Date().toISOString() });
  }
  /**
   * Both library versions remain downloadable. Within one study-time generation, row identities
   * are unioned. Across generations the chosen side's ledger is kept whole; keeping this device's
   * ledger publishes it behind a fresh generation so every device adopts it explicitly (A37).
   */
  async resolve(choice: 'local' | 'remote', expectedRevision?: number, expectedLibrary?: string) {
    this.stage('Resolving preserved conflict');
    const state = await this.state();
    if (expectedRevision !== undefined && state?.conflict?.revision !== expectedRevision)
      throw new Error('The synchronization conflict changed. Review the conflict again.');
    if (!state?.conflict) return;
    const remote = await this.transport.pull();
    await this.verified();
    if (remote.revision !== state.conflict.revision) {
      if (remote.snapshot && remote.revision > state.conflict.revision) {
        validateBackup(remote.snapshot);
        await this.preserveConflict(state, remote.revision, [
          { label: 'remote-conflict', snapshot: remote.snapshot },
        ]);
      }
      throw new Error('The remote library changed. Review the conflict again.');
    }
    const local = await createBackup();
    if (expectedLibrary !== undefined && content(local, false) !== expectedLibrary)
      throw new Error('The local library changed. Review the conflict again.');
    if (remote.snapshot) validateBackup(remote.snapshot);
    // The pair is stored (or found already stored) before the destructive apply (A16).
    await saveRecovery(this.owner, [
      { label: 'local-conflict', snapshot: local },
      ...(remote.snapshot
        ? [{ label: 'remote-conflict' as const, snapshot: remote.snapshot }]
        : []),
    ]);
    if (remote.snapshot) {
      const crossLedger = generationOf(local) !== generationOf(remote.snapshot);
      await apply(
        choice === 'remote' ? remote.snapshot : crossLedger ? withFreshGeneration(local) : local,
        content(local, false),
        {
          owner: this.owner,
          revision: remote.revision,
          base: content(remote.snapshot),
          baseVersion: remote.snapshot.version,
          lastSuccess: new Date().toISOString(),
        },
        remote.snapshot,
      );
      if (choice === 'local') await this.sync();
    } else if (choice === 'local') {
      const snapshot = checkedSnapshot(local);
      const revision = await this.upload(remote.revision, snapshot, content(local), null);
      await acknowledge({
        owner: this.owner,
        revision,
        base: content(local),
        baseVersion: snapshot.version,
        lastSuccess: new Date().toISOString(),
      });
    }
  }
}
