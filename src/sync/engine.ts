import { retainGroupUnlocks } from '../guided/models';
import { db } from '../db/database';
import { createBackup, validateBackup, type Backup } from '../transfer/files';
import { canonical, checkedSnapshot, content, isEmpty, portableTables } from './snapshot';
import { mergeStudyTime } from '../study/ledger';
import { RetryableSyncError } from './errors';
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
  ): Promise<number>;
  /** The server's receipt for a committed operation, or null if unknown or expired (A39). */
  receipt?(operationId: string): Promise<{ revision: number; hash: string } | null>;
  /** Rechecks the authenticated owner before local apply, acknowledgement or recovery (A39). */
  verify?(): Promise<void>;
}
export interface SyncState {
  owner: string;
  revision: number;
  base: string;
  lastSuccess?: string;
  conflict?: Remote;
}
const stateKey = 'sync-state';
/** Upload identity: the server records a receipt bound to owner, ID and content hash (A39). */
export type Operation = { id: string; hash: string };
/** An upload that may have committed without its acknowledgement arriving. */
type PendingWrite = Operation & { owner: string; revision: number; content: string };
const pendingKey = 'sync-pending-write';
const readPending = async (owner: string) => {
  const pending = (await db.deviceState.get(pendingKey))?.value as PendingWrite | undefined;
  return pending?.owner === owner ? pending : undefined;
};
async function sha256(text: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
/** Records an acknowledgement and retires the pending write in one transaction. */
const acknowledge = (state: SyncState) =>
  db.transaction('rw', db.deviceState, async () => {
    await writeState(state);
    await db.deviceState.delete(pendingKey);
  });
export const readSyncState = async () =>
  (await db.deviceState.get(stateKey))?.value as SyncState | undefined;
const writeState = async (state: SyncState) => {
  await db.deviceState.put({ key: stateKey, value: state });
};
export async function rememberRecovery(label: string, snapshot: Backup, owner: string) {
  await db.deviceState.put({
    key: `sync-recovery-${label}-${crypto.randomUUID()}`,
    value: { owner, snapshot },
  });
}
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
  ) {
    const operation = { id: crypto.randomUUID(), hash: await sha256(content) };
    await db.deviceState.put({
      key: pendingKey,
      value: { ...operation, owner: this.owner, revision, content } satisfies PendingWrite,
    });
    const committed = await this.transport.push(revision, snapshot, generation, operation);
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
    if (receipt?.hash === pending.hash) {
      const acknowledged = { ...state, revision: receipt.revision, base: pending.content };
      await acknowledge(acknowledged);
      return { state: acknowledged };
    }
    return { state, pending };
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
    if (remote.snapshot) checkedSnapshot(remote.snapshot);
    await this.verified();
    this.stage('Saving local recovery copy');
    await rememberRecovery('migration', local, this.owner);
    if (remote.snapshot && isEmpty(local)) {
      await apply(remote.snapshot, content(local, false), {
        owner: this.owner,
        revision: remote.revision,
        base: content(remote.snapshot),
        lastSuccess: new Date().toISOString(),
      });
    } else if (remote.snapshot) {
      await rememberRecovery('remote-conflict', remote.snapshot, this.owner);
      await writeState({
        owner: this.owner,
        revision: remote.revision,
        base: '',
        conflict: remote,
      });
    } else {
      if (!confirmUpload)
        throw new Error(
          'A recovery copy is saved on this device. Confirm initial upload to connect this library.',
        );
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
        lastSuccess: new Date().toISOString(),
      });
    }
  }
  async sync(): Promise<void> {
    this.stage('Checking account binding');
    const current = await this.state();
    if (!current) return;
    if (current.conflict)
      throw new Error('Conflicting changes are preserved. Resolve them in Settings.');
    const { state, pending } = await this.recoverPending(current);
    this.stage('Reading local library');
    const local = await createBackup();
    const localContent = content(local);
    this.stage('Reading remote library');
    const remote = await this.transport.pull(false, state.revision);
    if (remote.snapshot) checkedSnapshot(remote.snapshot);
    await this.verified();
    if (pending) {
      if (remote.snapshot && content(remote.snapshot) === pending.content) {
        // The receipt expired, but the server holds exactly what was sent.
        await acknowledge({ ...state, revision: remote.revision, base: pending.content });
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
      if (remote.snapshot && content(remote.snapshot) === localContent) {
        await writeState({
          ...state,
          revision: remote.revision,
          base: localContent,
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
              base: content(remote.snapshot),
              lastSuccess: new Date().toISOString(),
            },
            remote.snapshot,
          );
          return;
        }
        await rememberRecovery('local-conflict', local, this.owner);
        await rememberRecovery('remote-conflict', remote.snapshot, this.owner);
        await writeState({ ...state, conflict: remote });
        throw new Error('Conflicting offline changes. Both versions are preserved in Settings.');
      }
      return;
    }
    if (localContent !== state.base) {
      this.stage('Validating and uploading changes');
      const revision = await this.upload(
        state.revision,
        checkedSnapshot(local),
        localContent,
        generationOfContent(state.base),
      );
      // Acknowledges exactly the sent snapshot. Later edits remain pending across restarts.
      await acknowledge({
        ...state,
        revision,
        base: localContent,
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
        await rememberRecovery('remote-conflict', remote.snapshot, this.owner);
        await writeState({ ...state, conflict: remote });
      }
      throw new Error('The remote library changed. Review the conflict again.');
    }
    const local = await createBackup();
    if (expectedLibrary !== undefined && content(local, false) !== expectedLibrary)
      throw new Error('The local library changed. Review the conflict again.');
    await rememberRecovery('local-conflict', local, this.owner);
    if (remote.snapshot) {
      validateBackup(remote.snapshot);
      await rememberRecovery('remote-conflict', remote.snapshot, this.owner);
    }
    if (remote.snapshot) {
      const crossLedger = generationOf(local) !== generationOf(remote.snapshot);
      await apply(
        choice === 'remote' ? remote.snapshot : crossLedger ? withFreshGeneration(local) : local,
        content(local, false),
        {
          owner: this.owner,
          revision: remote.revision,
          base: content(remote.snapshot),
          lastSuccess: new Date().toISOString(),
        },
        remote.snapshot,
      );
      if (choice === 'local') await this.sync();
    } else if (choice === 'local') {
      const revision = await this.upload(
        remote.revision,
        checkedSnapshot(local),
        content(local),
        null,
      );
      await acknowledge({
        owner: this.owner,
        revision,
        base: content(local),
        lastSuccess: new Date().toISOString(),
      });
    }
  }
}
