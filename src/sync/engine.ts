import { retainGroupUnlocks } from '../guided/models';
import { db } from '../db/database';
import { createBackup, validateBackup, type Backup } from '../backup/snapshot';
import {
  assertSnapshot,
  canonical,
  checkedSnapshot,
  content,
  devicePreferences,
  isEmpty,
  lastSnapshotBytes,
  portableTables,
  rowId,
  withAccountPreferences,
} from './snapshot';
import { mergeLibraries, needsRefresh, type Choices, type MergeConflict } from './merge';
import { libraryToken, localChanges, reviewRowConflict } from './rowEngine';
import { recordPackUnlocks } from '../guided/progression';
import { refreshFutureQuestions } from '../practice/editing';
import { canUndo } from '../practice/undo';
import { localChangeMarker } from '../db/changes';
import { wholeRead, type LocalReader } from './localReader';
import { mergeStudyTime } from '../study/ledger';
import { RetryableSyncError } from './errors';
import {
  conflictSnapshot,
  markResolved,
  saveRecovery,
  sha256,
  type RecoveryLabel,
} from './recovery';
import {
  generationOf,
  generationOfContent,
  withFreshGeneration,
  type Generation,
} from '../study/generation';

/** The questions of the longest session in progress among those practiced since the last upload,
 *  which decides how often it is uploaded. Paused ones are not sent, so they do not count. */
export async function activeQuestions(practiced: (id: string) => boolean) {
  const active = await db.sessions.where('status').equals('active').toArray();
  return Math.max(
    0,
    ...active.filter(({ id }) => practiced(id)).map((session) => session.questions.length),
  );
}

export type Remote = { revision: number; snapshot: Backup | null };
export interface Transport {
  /** `acknowledged` lets a transport read only what changed since that revision (v0.17.0). */
  pull(fresh?: boolean, knownRevision?: number, acknowledged?: AcknowledgedBase): Promise<Remote>;
  /** An unfinished upload continues under its operation ID instead of starting again. */
  resumesUploads?: boolean;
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
  /** Size of the last snapshot exchanged with the account (v0.17.0). */
  bytes?: number;
  /**
   * The account keeps rows (v0.17.7, D53): what it acknowledged is in `syncRows`, and `base` is
   * empty. See `rowEngine.ts`.
   */
  rows?: RowBase;
  /** Since v0.14.0 the remote library is held once, in the recovery copy `copy` (A16). */
  conflict?: Remote & { copy?: string };
}
export type RowBase = {
  /** Every library change up to this change-log entry is part of `syncRows`. */
  seq: number;
  /** The release that compared the whole library last; another one compares it again. */
  release: string;
  comparedAt: number;
  /** Rows in `syncRows` and the XOR of their hashes. */
  live: number;
  digest: string;
  /** This device was connected without ever sharing a version with the account. */
  unbased?: boolean;
};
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
const initialKey = 'sync-initial-upload';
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
/**
 * The account this device's library belongs to, without loading the acknowledged library that
 * `sync-state` carries (v0.17.6). The binding changes only by signing out or deleting the
 * account, which clears every device record, so a stored one is never out of date. Null when
 * the device is not connected.
 */
const bindingKey = 'sync-binding';
export async function readBinding(): Promise<string | null> {
  const [saved, bound] = await db.transaction('r', db.deviceState, () =>
    Promise.all([
      db.deviceState.get(bindingKey),
      db.deviceState.where('key').equals(stateKey).count(),
    ]),
  );
  if (!bound) return null;
  return (saved?.value as string | undefined) ?? (await readSyncState())?.owner ?? null;
}
/** This device's library as it synchronizes: with the account's device preferences (`base`). */
export const localLibrary = async (base?: string) =>
  withAccountPreferences(await createBackup(), base);
/** Local content read while the change marker held `marker` (A15). */
let observed: { marker: number; content: string; at: number } | undefined;
/** Bounds the effect of a change notification that never arrived. */
const OBSERVATION_MS = 5 * 60_000;
/** The background worker replaces this with a reader that keeps unchanged rows (v0.17.6). */
let reader: LocalReader = { read: (base) => wholeRead(base) };
export const useLocalReader = (next: LocalReader) => {
  reader = next;
};
async function readLocal(base: string, thorough = false) {
  const marker = localChangeMarker();
  const read = await reader.read(base, thorough);
  if (localChangeMarker() === marker) observed = { marker, content: read.content, at: Date.now() };
  return read;
}
/** No portable write was requested since the local content was recently read as `base`. */
const unchangedSince = (base: string) =>
  observed?.marker === localChangeMarker() &&
  Date.now() - observed.at < OBSERVATION_MS &&
  observed.content === base;
/** Whether this device holds local changes that the acknowledged revision does not contain. */
export const hasPendingChanges = async (state: SyncState) =>
  state.rows
    ? !!(await localChanges(state)).changes.length
    : !unchangedSince(state.base) && (await readLocal(state.base)).content !== state.base;
export const writeState = async (state: SyncState) => {
  const bytes = state.rows ? state.bytes : (lastSnapshotBytes() ?? state.bytes);
  if ((await db.deviceState.get(bindingKey))?.value !== state.owner)
    await db.deviceState.put({ key: bindingKey, value: state.owner });
  await db.deviceState.put({
    key: stateKey,
    value: { ...state, ...(bytes === undefined ? {} : { bytes }) },
  });
};
/**
 * Makes a table hold exactly `rows`, writing only what differs (v0.17.6): another device's few
 * answers no longer rewrite the library, and pages follow them row by row.
 */
async function replaceRows(name: (typeof portableTables)[number], rows: unknown[]) {
  const table = db.table(name);
  const stored = new Map<string, unknown>();
  for (const row of await table.toArray()) stored.set(rowId(row), row);
  const changed = rows.filter((row) => {
    const id = rowId(row);
    const same = stored.has(id) && canonical(stored.get(id)) === canonical(row);
    stored.delete(id);
    return !same;
  });
  if (stored.size) await table.bulkDelete([...stored.keys()]);
  if (changed.length) await table.bulkPut(changed);
}
/**
 * Recheck library edits under the write lock and retain newer time checkpoints. Study-time rows
 * merge by greatest checkpoint only within the generation `snapshot` carries (A37): the generation
 * row is library content, so the three-way check against the acknowledged base has already chosen
 * the authoritative ledger, and rows of a replaced generation are never merged back into it.
 */
async function apply(
  snapshot: Backup,
  expectedLibrary: string,
  state: SyncState,
  remote?: Backup,
  {
    /** The base whose account preferences `expectedLibrary` was read with. */
    previousBase,
    /** Set for a combination of both versions: derived records are brought up to date. */
    combined,
  }: { previousBase?: string; combined?: { refresh: boolean } } = {},
) {
  const b = checkedSnapshot(snapshot);
  const generation = generationOf(b);
  const sameLedger = (other: Backup) => generationOf(other) === generation;
  const remoteStudyTime = remote && sameLedger(remote) ? remote.studyTime : [];
  const remoteProgress = remote?.packLearning ?? [];
  await db.transaction('rw', db.tables, async () => {
    const local = await localLibrary(previousBase);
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
    for (const name of portableTables) await replaceRows(name, b[name]);
    const incoming = await db.settings.get('user');
    if (incoming && settings)
      await db.settings.update('user', {
        automaticBackups: settings.automaticBackups,
        ...Object.fromEntries(devicePreferences.map((name) => [name, settings[name]])),
        pronunciation: incoming.pronunciation
          ? { ...incoming.pronunciation, voiceURI: settings.pronunciation?.voiceURI ?? '' }
          : undefined,
      });
    if (combined) {
      // Answers from both devices can complete a threshold neither reached alone, and pending
      // questions must show the combined words (decision 33).
      await recordPackUnlocks(b.packLearning.map((learning) => learning.packId));
      if (combined.refresh) await refreshFutureQuestions();
      for (const checkpoint of await db.undoCheckpoints.toArray())
        if (!(await canUndo(checkpoint))) await db.undoCheckpoints.delete(checkpoint.scope);
    }
    await writeState(state);
  });
}
/** The acknowledged library as a snapshot, or undefined when this device never recorded one. */
function baseSnapshot(base: string): Backup | undefined {
  if (!base) return undefined;
  const parsed = JSON.parse(base) as Backup;
  return { ...parsed, folders: parsed.folders ?? [], studyTime: parsed.studyTime ?? [] };
}
/** `mergeLibraries` whose result is accepted only when it is a complete, valid library. */
export const UNSAFE_COMBINATION = 'The two versions could not be combined safely.';
function combine(base: string, local: Backup, remote: Backup, choices?: Choices) {
  const acknowledged = baseSnapshot(base);
  if (!acknowledged)
    return {
      status: 'unsupported' as const,
      reason: 'This device has no earlier synchronized version to compare with.',
    };
  // The reader keeps its rows for the next synchronization, so combining works on a copy.
  const result = mergeLibraries(acknowledged, structuredClone(local), remote, choices);
  if (result.status !== 'merged') return result;
  try {
    return { status: 'merged' as const, merged: checkedSnapshot(result.merged) };
  } catch {
    // Never apply a combination the application itself could not restore.
    return {
      status: 'unsupported' as const,
      reason: UNSAFE_COMBINATION,
    };
  }
}
export type ConflictReview = {
  revision: number;
  library: string;
  /** Collisions the learner decides; everything else combines by itself. */
  conflicts?: MergeConflict[];
  /** Why the versions can only be kept whole. */
  whole?: string;
};
/** What an open conflict needs, read from the two preserved versions without changing anything. */
export async function reviewConflict(owner: string): Promise<ConflictReview | undefined> {
  const state = await readSyncState();
  if (state?.owner !== owner || !state.conflict) return undefined;
  if (state.rows) return reviewRowConflict(state);
  const local = await localLibrary(state.base);
  const remote = await conflictSnapshot(state.conflict);
  const review = { revision: state.conflict.revision, library: content(local, false) };
  if (!remote) return { ...review, whole: 'The account version is not saved on this device.' };
  const result = combine(state.base, local, checkedSnapshot(remote));
  return result.status === 'unsupported'
    ? { ...review, whole: result.reason }
    : { ...review, conflicts: result.status === 'conflicts' ? result.conflicts : [] };
}

/** This device's library, named for an action the learner confirms a moment later. */
export const libraryIdentity = async (state: SyncState | undefined) =>
  state?.rows ? libraryToken() : content(await localLibrary(state?.base), false);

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
    /** Called once the account is known to hold nothing newer than this device acknowledged. */
    private current: () => void = () => {},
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
    /** The operation of an interrupted upload of exactly this content at this revision. */
    unfinished?: string,
  ) {
    const id = unfinished ?? crypto.randomUUID();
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
  /** Saves both versions, then replaces this device's library with their combination. */
  private async applyCombined(
    state: SyncState,
    local: Backup,
    remote: Remote & { snapshot: Backup },
    merged: Backup,
  ) {
    await saveRecovery(this.owner, [
      { label: 'local-merge', snapshot: local },
      { label: 'remote-merge', snapshot: remote.snapshot },
    ]);
    await apply(
      merged,
      content(local, false),
      {
        owner: this.owner,
        revision: remote.revision,
        base: content(remote.snapshot),
        baseVersion: remote.snapshot.version,
        lastSuccess: new Date().toISOString(),
      },
      remote.snapshot,
      {
        previousBase: state.base,
        combined: { refresh: needsRefresh(merged, [local, remote.snapshot]) },
      },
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
  /** A first upload in parts keeps its operation ID, so an interrupted one continues (v0.17.0). */
  private async initialOperation(library: string): Promise<Operation | undefined> {
    if (!this.transport.resumesUploads) return undefined;
    const hash = await sha256(library);
    const saved = (await db.deviceState.get(initialKey))?.value as
      { owner: string; id: string; hash: string } | undefined;
    const id = saved?.owner === this.owner && saved.hash === hash ? saved.id : crypto.randomUUID();
    await db.deviceState.put({ key: initialKey, value: { owner: this.owner, id, hash } });
    return { id, record: async () => {} };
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
    const own = await createBackup();
    this.stage('Reading remote library');
    const remote = await this.transport.pull();
    // The device's theme and shortcuts never make two equal libraries different (decision 40).
    const account = remote.snapshot ? content(remote.snapshot) : undefined;
    const local = withAccountPreferences(own, account);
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
      await apply(
        remote.snapshot,
        content(local, false),
        {
          owner: this.owner,
          revision: remote.revision,
          base: account!,
          baseVersion: remote.snapshot.version,
          lastSuccess: new Date().toISOString(),
        },
        undefined,
        { previousBase: account },
      );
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
      if (!confirmUpload) throw new Error('Confirm the initial upload to connect this library.');
      await saveRecovery(this.owner, [migration]);
      this.stage('Validating local backup');
      const snapshot = checkedSnapshot(local);
      this.stage('Uploading initial library');
      const revision = await this.transport.push(
        remote.revision,
        snapshot,
        null,
        await this.initialOperation(content(snapshot)),
      );
      await db.deviceState.delete(initialKey);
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
    // The account is asked first (v0.17.6): when nothing changed there, study may go on at once,
    // before this device's library is read.
    this.stage('Reading remote library');
    const remote = await this.transport.pull(false, state.revision, {
      revision: state.revision,
      content: state.base,
      version: state.baseVersion,
    });
    if (remote.snapshot) assertSnapshot(remote.snapshot);
    await this.verified();
    if (remote.revision === state.revision) this.current();
    // An idle device skips reading and serializing its library (A15).
    if (!thorough && !pending && remote.revision === state.revision && unchangedSince(state.base)) {
      await writeState({ ...state, lastSuccess: new Date().toISOString() });
      return;
    }
    this.stage('Reading local library');
    const { local, content: localContent } = await readLocal(state.base, thorough);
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
            { previousBase: state.base },
          );
          return;
        }
        this.stage('Combining changes from both devices');
        const result = combine(state.base, local, remote.snapshot);
        if (result.status === 'merged') {
          await this.applyCombined(
            state,
            local,
            remote as Remote & { snapshot: Backup },
            result.merged,
          );
          // Publishes the combination; interrupted here, it simply stays a pending local change.
          return this.sync();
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
        this.transport.resumesUploads && pending?.content === localContent ? pending.id : undefined,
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
    // The account holds this device's library, so earlier decisions are complete and their
    // copies may be rotated when space is needed (decision 42).
    await markResolved(this.owner, localContent);
  }
  /**
   * Both library versions remain downloadable. Within one study-time generation, row identities
   * are unioned. Across generations the chosen side's ledger is kept whole; keeping this device's
   * ledger publishes it behind a fresh generation so every device adopts it explicitly (A37).
   */
  async resolve(
    choice: 'local' | 'remote' | 'combine',
    expectedRevision?: number,
    expectedLibrary?: string,
    choices?: Choices,
  ) {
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
    const local = await localLibrary(state.base);
    if (expectedLibrary !== undefined && content(local, false) !== expectedLibrary)
      throw new Error('The local library changed. Review the conflict again.');
    if (remote.snapshot) validateBackup(remote.snapshot);
    if (choice === 'combine') {
      const result = remote.snapshot
        ? combine(state.base, local, checkedSnapshot(remote.snapshot), choices)
        : undefined;
      if (result?.status === 'conflicts')
        throw new Error('Choose a version for every difference before combining.');
      if (result?.status !== 'merged')
        throw new Error('These versions can’t be combined. Choose one version to continue with.');
      await this.applyCombined(
        state,
        local,
        remote as Remote & { snapshot: Backup },
        result.merged,
      );
      return this.sync();
    }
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
        { previousBase: state.base },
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
