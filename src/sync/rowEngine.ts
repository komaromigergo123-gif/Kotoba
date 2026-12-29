import { ZodError } from 'zod';
import { release } from '../app/release';
import { createBackup, rowSchemas, type Backup } from '../backup/snapshot';
import { db } from '../db/database';
import { changesAfter, lastChange } from '../db/changeLog';
import type { Attempt, Settings } from '../domain/models';
import { retainGroupUnlocks, type PackLearning } from '../guided/models';
import { recordPackUnlocks } from '../guided/progression';
import { refreshFutureQuestions } from '../practice/editing';
import { canUndo } from '../practice/undo';
import { GENERATION_KEY } from '../study/generation';
import type { StudyTime } from '../study/ledger';
import {
  readSyncState,
  writeState,
  UNSAFE_COMBINATION,
  type ConflictReview,
  type RowBase,
  type SyncState,
} from './engine';
import { RetryableSyncError } from './errors';
import { mergeLibraries, needsRefresh, type Choices, type MergeResult } from './merge';
import { markResolved, saveRecovery } from './recovery';
import {
  contentRows,
  describeRows,
  describeUpdates,
  localChanges,
  localTexts,
  rowKey,
  uncompared,
  updateBase,
  type BaseUpdate,
  type LocalChanges,
  type PortableName,
} from './rowBase';
import { rowHash } from './rowHash';
import {
  IncompleteDownloadError,
  isPortable,
  type OutgoingRow,
  type RemoteChanges,
  type RowRemote,
} from './rowRemote';
import {
  canonical,
  content,
  devicePreferences,
  isEmpty,
  MAX_SYNC_BYTES,
  portableTables,
  rowId,
  setSyncLimit,
} from './snapshot';

export { localChanges } from './rowBase';

/**
 * Row-level synchronization (v0.17.7, D53). The account and this device exchange only the rows
 * that changed, so neither the size of the history nor its age matters to an ordinary exchange.
 * The rules are those of the whole-snapshot engine: revision-checked atomic commits, an upload
 * recorded before it is sent and recognized by its receipt, a three-way combination when both
 * sides changed, a decision when they cannot be combined, and separate study-time generations.
 */
/** What one account may hold; the service refuses more. */
export const MAX_ACCOUNT_BYTES = 192 * 1024 * 1024;
const pendingKey = 'sync-pending-rows';
/** The remote rows an open conflict is about, on top of `syncRows`. */
const conflictKey = 'sync-conflict-rows';
type Pending = {
  owner: string;
  id: string;
  hash: string;
  revision: number;
  seq: number;
  /** The whole library was compared for this upload. */
  whole: boolean;
  updates: BaseUpdate[];
};
const now = () => new Date().toISOString();
const generationKey = rowKey('metadata', GENERATION_KEY);
const splitKey = (key: string) => {
  const at = key.indexOf('/');
  return { table: key.slice(0, at) as PortableName, id: key.slice(at + 1) };
};
const isStudyTime = ({ table }: { table: string }) => table === 'studyTime';

/** A row Kotoba itself could restore; otherwise names the table and field, never the content. */
function checkRow(table: string, row: unknown) {
  const { error } = rowSchemas[table].safeParse(row);
  if (error)
    throw new ZodError(error.issues.map((issue) => ({ ...issue, path: [table, ...issue.path] })));
}
/** Rows from the account as base updates. A row this version cannot read stops the exchange. */
async function remoteUpdates({ changes, complete }: RemoteChanges) {
  const updates = new Map<string, string | null>();
  for (const { t, id, d } of changes) {
    if (!isPortable(t))
      throw new Error('Update Kotoba before synchronizing. Local data is preserved.');
    if (d) {
      checkRow(t, d);
      if (rowId(d) !== id) throw new IncompleteDownloadError();
    }
    updates.set(rowKey(t, id), d && canonical(d));
  }
  const held = complete
    ? await db.syncRows.toCollection().primaryKeys()
    : await db.syncRows
        .bulkGet([...updates.keys()])
        .then((rows) => rows.flatMap((r) => (r ? [r.key] : [])));
  if (complete) for (const key of held) if (!updates.has(key)) updates.set(key, null);
  const present = new Set(held);
  return [...updates].flatMap(([key, text]) =>
    text === null && !present.has(key) ? [] : [{ key, text }],
  );
}

const parse = <T>(text: string) => JSON.parse(text) as T;
type Texts = Map<string, string>;

/**
 * The three versions around a change on both sides, without the history neither side touched:
 * every word, pack, sentence, setting and journey, and the sessions that changed, are open or
 * are mentioned by an answer that can be undone, with all their answers. Combining needs nothing
 * else, so it costs the same after a week and after ten years.
 */
async function projections(state: SyncState, updates: readonly BaseUpdate[]) {
  return db.transaction('r', [...db.library, db.syncRows], async () => {
    const remoteOf = new Map(updates.map(({ key, text }) => [key, text]));
    const sides = {
      base: new Map() as Texts,
      local: new Map() as Texts,
      remote: new Map() as Texts,
    };
    const add = (key: string, before: string | undefined, local: string | undefined) => {
      if (before !== undefined) sides.base.set(key, before);
      if (local !== undefined) sides.local.set(key, local);
      const after = remoteOf.has(key) ? remoteOf.get(key) : before;
      if (after != null) sides.remote.set(key, after);
    };
    const whole: PortableName[] = portableTables.filter(
      (name) => !['sessions', 'attempts', 'corrections', 'studyTime'].includes(name),
    );
    for (const name of whole) {
      const prefix = rowKey(name, '');
      const base = new Map(
        (await db.syncRows.where('key').startsWith(prefix).toArray()).map((r) => [r.key, r.text]),
      );
      const local = await localTexts(name);
      const keys = new Set([
        ...base.keys(),
        ...[...local.keys()].map((id) => prefix + id),
        ...[...remoteOf.keys()].filter((key) => key.startsWith(prefix)),
      ]);
      for (const key of keys) add(key, base.get(key), local.get(key.slice(prefix.length)));
    }
    const log = await changesAfter(db.changeLog, state.rows!.seq);
    const changed = (name: PortableName) => {
      const ids = new Set<string>(localIds.get(name));
      log?.tables.get(name)?.forEach((id) => ids.add(id));
      for (const { key } of updates)
        if (key.startsWith(rowKey(name, ''))) ids.add(key.slice(name.length + 1));
      return ids;
    };
    const localIds = new Map<PortableName, string[]>();
    if (!log || [...log.tables.values()].includes(null) || state.rows!.release !== release)
      // The log does not name every change, so the ones the last comparison found are read again.
      for (const { table, id } of (await localChanges(state)).changes) {
        const ids = localIds.get(table);
        if (ids) ids.push(id);
        else localIds.set(table, [id]);
      }
    const load = async (name: PortableName, ids: string[]) => {
      const base = await db.syncRows.bulkGet(ids.map((id) => rowKey(name, id)));
      const local = await localTexts(name, ids);
      ids.forEach((id, i) => add(rowKey(name, id), base[i]?.text, local.get(id)));
    };
    const attemptIds = changed('attempts');
    const correctionIds = changed('corrections');
    await load('studyTime', [...changed('studyTime')]);
    await load('attempts', [...attemptIds]);
    await load('corrections', [...correctionIds]);
    const sessions = changed('sessions');
    for (const id of await db.sessions.where('status').equals('active').primaryKeys())
      sessions.add(id);
    for (const texts of Object.values(sides))
      for (const [key, text] of texts) {
        const { table } = splitKey(key);
        if (table === 'attempts') sessions.add(parse<Attempt>(text).sessionId);
        else if (table === 'corrections')
          sessions.add(parse<Backup['corrections'][number]>(text).attempt.sessionId);
        else if (table === 'undoCheckpoints') {
          const c = parse<Backup['undoCheckpoints'][number]>(text);
          if (c.session) sessions.add(c.session.id);
          c.createdSessions.forEach((s) => sessions.add(s.id));
        }
      }
    // A journey both sides advanced is described by how much was answered in it.
    for (const [key, text] of sides.base) {
      if (!key.startsWith('packLearning/')) continue;
      const [l, r] = [sides.local.get(key), sides.remote.get(key)];
      if (l === text || r === text || l === r) continue;
      for (const side of [l, r])
        if (side)
          parse<PackLearning>(side).groups.forEach((g) =>
            g.sessionIds.forEach((id) => sessions.add(id)),
          );
    }
    const answers = new Set(
      (
        await db.attempts
          .where('sessionId')
          .anyOf([...sessions])
          .primaryKeys()
      ).filter((id) => !attemptIds.has(id)),
    );
    const corrections = (await db.corrections.toArray())
      .filter((c) => sessions.has(c.attempt.sessionId) && !correctionIds.has(c.id))
      .map((c) => c.id);
    await load('sessions', [...sessions]);
    await load('attempts', [...answers]);
    await load('corrections', corrections);
    return sides;
  });
}
function library(texts: Texts): Backup {
  const tables = Object.fromEntries(portableTables.map((name) => [name, [] as unknown[]]));
  for (const [key, text] of texts) tables[splitKey(key).table].push(parse(text));
  return { ...tables, format: 'kotoba', version: 16, exportedAt: '' } as unknown as Backup;
}
type Sides = Awaited<ReturnType<typeof projections>>;
function combine(sides: Sides, state: SyncState, choices?: Choices): MergeResult {
  if (state.rows!.unbased)
    return {
      status: 'unsupported',
      reason: 'This device has no earlier synchronized version to compare with.',
    };
  const result = mergeLibraries(
    library(sides.base),
    library(sides.local),
    library(sides.remote),
    choices,
  );
  if (result.status !== 'merged') return result;
  // Never apply a combination the application itself could not read.
  for (const name of portableTables)
    for (const row of result.merged[name])
      if (!rowSchemas[name].safeParse(row).success)
        return { status: 'unsupported', reason: UNSAFE_COMBINATION };
  return result;
}

/** What an open conflict needs, from the stored rows alone. */
export async function reviewRowConflict(state: SyncState): Promise<ConflictReview> {
  const review = { revision: state.conflict!.revision, library: await libraryToken() };
  const updates = (await db.deviceState.get(conflictKey))?.value as BaseUpdate[] | undefined;
  if (!updates) return { ...review, whole: 'The account version is not saved on this device.' };
  const result = combine(await projections(state, updates), state);
  return result.status === 'unsupported'
    ? { ...review, whole: result.reason }
    : { ...review, conflicts: result.status === 'conflicts' ? result.conflicts : [] };
}
/** Names this device's library at one moment, for an action confirmed a moment later. */
export const libraryToken = async () => `log:${await lastChange(db.changeLog)}`;
const tokenHolds = async (token: string) => {
  const seq = Number(/^log:(\d+)$/.exec(token)?.[1] ?? NaN);
  const log = Number.isNaN(seq) ? undefined : await changesAfter(db.changeLog, seq);
  return !!log && [...log.tables.keys()].every((name) => name === 'studyTime');
};

const localEdit = () =>
  new RetryableSyncError(
    'Local data changed during synchronization. Retrying safely.',
    'local-edit',
  );

type Write = { key: string; text: string | null };
/**
 * Writes `writes` to the library and `updates` to the acknowledged rows, atomically, provided
 * the learner changed nothing since `seq`. The acknowledged position in the change log stays
 * where it was, so whatever differs from the account afterwards is found by the next comparison.
 */
async function store(
  state: SyncState,
  seq: number,
  updates: readonly BaseUpdate[],
  writes: readonly Write[],
  next: (rows: RowBase) => SyncState,
  options: {
    finish?: () => Promise<void>;
    expected?: { live: number | null; digest: string };
  } = {},
) {
  await db.transaction('rw', db.tables, async () => {
    const log = await changesAfter(db.changeLog, seq);
    if (!log || [...log.tables.keys()].some((name) => name !== 'studyTime')) throw localEdit();
    const rows = await describeUpdates(state.rows!, updates);
    if (
      options.expected &&
      (rows.live !== options.expected.live || rows.digest !== options.expected.digest)
    )
      throw new IncompleteDownloadError();
    await updateBase(updates);
    // Study time: the generation the library ends up with owns the ledger.
    const generationBefore = (await db.metadata.get(GENERATION_KEY))?.value ?? null;
    const grouped = new Map<PortableName, Write[]>();
    for (const write of writes) {
      const { table } = splitKey(write.key);
      const group = grouped.get(table);
      if (group) group.push(write);
      else grouped.set(table, [write]);
    }
    for (const [name, group] of grouped) {
      if (name === 'studyTime') continue;
      const removed = group.filter((w) => w.text === null).map((w) => splitKey(w.key).id);
      let put = group.flatMap((w) => (w.text === null ? [] : [parse<unknown>(w.text)]));
      if (name === 'packLearning') {
        const own = await db.packLearning.bulkGet((put as PackLearning[]).map((l) => l.packId));
        put = (put as PackLearning[]).map((learning, i) => retainGroupUnlocks(learning, own[i]));
      } else if (name === 'settings') {
        const own = await db.settings.get('user');
        put = (put as Settings[]).map((row) => (own ? withDevicePreferences(row, own) : row));
      }
      if (removed.length) await db.table(name).bulkDelete(removed);
      if (put.length) await db.table(name).bulkPut(put);
    }
    const generation = (await db.metadata.get(GENERATION_KEY))?.value ?? null;
    const time = grouped.get('studyTime') ?? [];
    if (generation !== generationBefore) {
      // Rows of a replaced ledger never mix with the new one's.
      await db.studyTime.clear();
      const ledger = await db.syncRows.where('key').startsWith('studyTime/').toArray();
      await db.studyTime.bulkPut(ledger.map(({ text }) => parse<StudyTime>(text)));
    } else if (time.length) {
      const rowsNow = await db.studyTime.bulkGet(time.map((w) => splitKey(w.key).id));
      await db.studyTime.bulkPut(
        time.flatMap(({ text }, i) => {
          const row = text === null ? undefined : parse<StudyTime>(text);
          return row && row.durationMs > (rowsNow[i]?.durationMs ?? 0) ? [row] : [];
        }),
      );
    }
    await options.finish?.();
    await db.deviceState.bulkDelete([conflictKey, pendingKey]);
    await writeState(next(rows));
  });
}
function withDevicePreferences(row: Settings, own: Settings): Settings {
  return {
    ...row,
    automaticBackups: own.automaticBackups,
    ...Object.fromEntries(devicePreferences.map((name) => [name, own[name]])),
    pronunciation: row.pronunciation
      ? { ...row.pronunciation, voiceURI: own.pronunciation?.voiceURI ?? '' }
      : undefined,
  } as Settings;
}

export class RowEngine {
  constructor(
    private remote: RowRemote,
    private owner: string,
    private stage: (stage: string) => void = () => {},
    private current: () => void = () => {},
  ) {}

  private async upload(
    revision: number,
    rows: readonly OutgoingRow[],
    result: { live: number; digest: string },
    record: (id: string, hash: string) => Promise<string>,
    options: { complete?: boolean; replaces?: { generation: string | null } } = {},
  ) {
    const payload = await this.remote.prepare(rows);
    const id = await record(crypto.randomUUID(), payload.hash);
    const committed = await this.remote.commit(id, payload, {
      revision,
      rows,
      ...result,
      ...options,
    });
    await this.remote.verify();
    return committed;
  }

  /**
   * An account's first commit in rows: the library both sides already agree on, as it stands. The
   * operation keeps its ID until it commits, so an interrupted one continues with what is missing.
   */
  private async uploadWhole(revision: number, base: { key: string; text: string }[]) {
    const described = describeRows(base);
    const key = 'sync-adoption';
    const committed = await this.upload(
      revision,
      base.map((row) => ({
        ...splitKey(row.key),
        text: row.text,
        hash: rowHash(row.key, row.text),
      })),
      described,
      async (fresh, hash) => {
        const saved = (await db.deviceState.get(key))?.value as
          { owner: string; id: string; hash: string; revision: number } | undefined;
        const id =
          saved?.owner === this.owner && saved.hash === hash && saved.revision === revision
            ? saved.id
            : fresh;
        await db.deviceState.put({ key, value: { owner: this.owner, id, hash, revision } });
        return id;
      },
      { complete: true },
    );
    await db.deviceState.delete(key);
    return { committed, described };
  }
  /** Moves the acknowledged library of the whole-snapshot engine into `syncRows`. */
  private async storeBase(
    state: SyncState,
    rows: { key: string; text: string }[],
    expected: SyncState | undefined,
  ) {
    await db.transaction('rw', [db.deviceState, db.syncRows], async () => {
      const stored = await readSyncState();
      if (stored?.revision !== expected?.revision || stored?.base !== expected?.base)
        throw localEdit();
      await db.syncRows.clear();
      await db.syncRows.bulkPut(rows);
      await db.deviceState.bulkDelete(['sync-pending-write', pendingKey, conflictKey]);
      await writeState(state);
    });
  }

  /** The account's library becomes rows; both sides were just found equal at `state.revision`. */
  async adopt(state: SyncState) {
    this.stage('Preparing the account for faster synchronization');
    const rows = contentRows(state.base);
    const { committed, described } = await this.uploadWhole(state.revision, rows);
    const { baseVersion: _version, ...rest } = state;
    await this.storeBase(
      { ...rest, revision: committed, base: '', rows: { ...uncompared, ...described } },
      rows,
      state,
    );
  }
  /** Another device moved the account to rows: this one follows from what it last acknowledged. */
  async follow(state: SyncState) {
    const rows = state.base ? contentRows(state.base) : [];
    const { baseVersion: _version, conflict: _conflict, ...rest } = state;
    await this.storeBase(
      {
        ...rest,
        // Without a shared version the account is read from the beginning.
        revision: state.base ? state.revision : 0,
        base: '',
        rows: { ...uncompared, ...describeRows(rows), ...(state.base ? {} : { unbased: true }) },
      },
      rows,
      state,
    );
  }

  private async state() {
    const state = await readSyncState();
    if (state && state.owner !== this.owner)
      throw new Error('This device belongs to another account. Sign out safely first.');
    return state;
  }

  /** Explicit first connection of a device to an account that keeps rows, or to an empty one. */
  async connect(remote: RemoteChanges, confirmUpload: boolean, expectedLibrary?: string) {
    if (confirmUpload && remote.head.revision)
      throw new Error('A remote library already exists. Review the connection options.');
    this.stage('Creating local recovery snapshot');
    const own = await createBackup();
    if (expectedLibrary !== undefined && content(own, false) !== expectedLibrary)
      throw new Error('The local library changed. Review the upload again.');
    if (!remote.head.revision) {
      if (!confirmUpload) throw new Error('Confirm the initial upload to connect this library.');
      await saveRecovery(this.owner, [{ label: 'migration', snapshot: own }]);
      this.stage('Uploading initial library');
      const rows = contentRows(content(own));
      for (const { key, text } of rows) checkRow(splitKey(key).table, parse(text));
      const { committed, described } = await this.uploadWhole(0, rows);
      await this.storeBase(
        {
          owner: this.owner,
          revision: committed,
          base: '',
          rows: { ...uncompared, ...described },
          lastSuccess: now(),
        },
        rows,
        undefined,
      );
      return;
    }
    const state: SyncState = {
      owner: this.owner,
      revision: 0,
      base: '',
      rows: { ...uncompared, ...describeRows([]), unbased: true },
    };
    this.stage('Saving local recovery copy');
    await saveRecovery(this.owner, [{ label: 'migration', snapshot: own }]);
    await this.storeBase(state, [], undefined);
    try {
      const updates = await remoteUpdates(remote);
      if (isEmpty(own)) {
        const seq = await lastChange(db.changeLog);
        if (!isEmpty(await createBackup())) throw localEdit();
        const local = await localChanges(state, true);
        await this.adoptRemote(state, remote, updates, { ...local, seq });
      } else await this.exchange(state, remote, updates, true);
    } catch (error) {
      // An unfinished connection leaves the device as unconnected as it was.
      const stored = await readSyncState();
      // Two different libraries: the account status shows the decision they need.
      if (stored?.conflict) return;
      if (stored && !stored.revision)
        await db.transaction('rw', [db.deviceState, db.syncRows], async () => {
          await db.syncRows.clear();
          await db.deviceState.bulkDelete(['sync-state', 'sync-binding']);
        });
      throw error;
    }
  }

  /** Whole copies while the library fits one; a larger one saves the part that is at stake. */
  private async versions(sides: Sides, updates: readonly BaseUpdate[], bytes: number) {
    if (bytes > MAX_SYNC_BYTES)
      return { partial: true, local: library(sides.local), remote: library(sides.remote) };
    const texts: Texts = new Map(
      (await db.syncRows.toArray()).map(({ key, text }) => [key, text] as const),
    );
    for (const { key, text } of updates)
      if (text === null) texts.delete(key);
      else texts.set(key, text);
    return { partial: false, local: await createBackup(), remote: library(texts) };
  }

  private next(state: SyncState, remote: RemoteChanges) {
    return (rows: RowBase): SyncState => {
      const { conflict: _conflict, ...rest } = state;
      const { unbased: _unbased, ...known } = rows;
      return {
        ...rest,
        revision: remote.head.revision,
        rows: known,
        bytes: remote.head.bytes,
        lastSuccess: now(),
      };
    };
  }
  /** As `next`, where rows the change log does not name may differ from the account. */
  private nextWhole(state: SyncState, remote: RemoteChanges) {
    return (rows: RowBase): SyncState => {
      const next = this.next(state, remote)(rows);
      return { ...next, rows: { ...next.rows!, ...uncompared } };
    };
  }
  private expected = (remote: RemoteChanges) => ({
    live: remote.head.rows,
    digest: remote.head.digest,
  });
  /** This device takes over the account's rows, for `local`'s own changes too. */
  private async adoptRemote(
    state: SyncState,
    remote: RemoteChanges,
    updates: readonly BaseUpdate[],
    local: LocalChanges,
  ) {
    const incoming = new Map(updates.map(({ key, text }) => [key, text]));
    for (const change of local.changes) {
      const key = rowKey(change.table, change.id);
      if (!incoming.has(key) && !isStudyTime(change)) incoming.set(key, change.base);
    }
    await store(
      state,
      local.seq,
      updates,
      [...incoming].map(([key, text]) => ({ key, text })),
      this.next(state, remote),
      { expected: this.expected(remote) },
    );
    await this.remote.settled();
  }

  /** Brings the account's changes in. Returns whether this device still has something to send. */
  private async exchange(
    state: SyncState,
    remote: RemoteChanges,
    updates: BaseUpdate[],
    thorough = false,
  ) {
    this.stage('Reading local library');
    const local = await localChanges(state, thorough);
    const incoming = new Map(updates.map(({ key, text }) => [key, text]));
    // What both sides changed alike, such as an upload whose receipt expired, is no difference.
    const own = local.changes.filter(({ table, id, text }) => {
      const theirs = incoming.get(rowKey(table, id));
      if (theirs === undefined) return true;
      // Theme and shortcuts are this device's own and never a difference (decision 40).
      return table === 'settings' && theirs && text
        ? canonical(withDevicePreferences(parse(theirs), {} as Settings)) !==
            canonical(withDevicePreferences(parse(text), {} as Settings))
        : theirs !== text;
    });
    const library = own.filter((change) => !isStudyTime(change));
    if (!library.length || !updates.some(({ key }) => !key.startsWith('studyTime/'))) {
      const mine = new Set(library.map((c) => rowKey(c.table, c.id)));
      await store(
        state,
        local.seq,
        updates,
        updates.filter(({ key }) => !mine.has(key)),
        this.next(state, remote),
        { expected: this.expected(remote) },
      );
      await this.remote.settled();
      return own.length > 0;
    }
    this.stage('Combining changes from both devices');
    const sides = await projections(state, updates);
    const result = combine(sides, state);
    const copies = await this.versions(sides, updates, remote.head.bytes);
    if (result.status === 'merged') {
      await saveRecovery(this.owner, [
        { label: 'local-merge', snapshot: copies.local, partial: copies.partial },
        { label: 'remote-merge', snapshot: copies.remote, partial: copies.partial },
      ]);
      await this.applyMerged(state, remote, updates, local.seq, sides, result.merged);
      return true;
    }
    await this.preserve(state, remote, updates, [
      { label: 'local-conflict', snapshot: copies.local, partial: copies.partial },
      { label: 'remote-conflict', snapshot: copies.remote, partial: copies.partial },
    ]);
    throw new Error('Conflicting offline changes. Both versions are preserved in Settings.');
  }

  private async applyMerged(
    state: SyncState,
    remote: RemoteChanges,
    updates: readonly BaseUpdate[],
    seq: number,
    sides: Sides,
    merged: Backup,
  ) {
    const writes: Write[] = [];
    const left = new Set(sides.local.keys());
    for (const name of portableTables)
      for (const row of merged[name] as unknown[]) {
        const key = rowKey(name, rowId(row));
        const text = canonical(row);
        left.delete(key);
        if (sides.local.get(key) !== text) writes.push({ key, text });
      }
    for (const key of left) writes.push({ key, text: null });
    const refresh = needsRefresh(merged, [library(sides.local), library(sides.remote)]);
    await store(state, seq, updates, writes, this.nextWhole(state, remote), {
      expected: this.expected(remote),
      finish: async () => {
        // Answers from both devices can complete a threshold neither reached alone, and pending
        // questions must show the combined words (decision 33).
        await recordPackUnlocks(merged.packLearning.map((learning) => learning.packId));
        if (refresh) await refreshFutureQuestions();
        for (const checkpoint of await db.undoCheckpoints.toArray())
          if (!(await canUndo(checkpoint))) await db.undoCheckpoints.delete(checkpoint.scope);
      },
    });
    await this.remote.settled();
  }

  /** An upload whose acknowledgement never arrived is recognized by the account's receipt (A39). */
  private async recoverPending(state: SyncState) {
    const pending = (await db.deviceState.get(pendingKey))?.value as Pending | undefined;
    if (!pending) return { state };
    if (pending.owner !== this.owner || pending.revision !== state.revision) {
      await db.deviceState.delete(pendingKey);
      return { state };
    }
    this.stage('Checking an unacknowledged upload');
    const receipt = await this.remote.receipt(pending.id);
    await this.remote.verify();
    if (receipt?.hash !== pending.hash || receipt.revision !== pending.revision + 1)
      return { state, pending };
    return { state: await this.acknowledge(state, pending, receipt.revision) };
  }
  private acknowledge(state: SyncState, sent: Pending, revision: number) {
    return db.transaction('rw', [db.deviceState, db.syncRows], async () => {
      const rows = await describeUpdates(state.rows!, sent.updates);
      const next: SyncState = {
        ...state,
        revision,
        lastSuccess: now(),
        rows: { ...rows, ...compared(rows, sent) },
      };
      await updateBase(sent.updates);
      await db.deviceState.delete(pendingKey);
      await writeState(next);
      return next;
    });
  }

  async sync(first: RemoteChanges, thorough = false): Promise<void> {
    let remote: RemoteChanges | undefined = first;
    // Each further round follows an exchange that left something to send.
    for (let round = 0; ; round++) {
      const stored = await this.state();
      if (!stored?.rows) return;
      if (stored.conflict)
        throw new Error('Conflicting changes are preserved. Resolve them in Settings.');
      const { state, pending } = await this.recoverPending(stored);
      if (!remote || state.revision !== stored.revision)
        remote = (await this.remote.pull(state.revision))!;
      await this.remote.verify();
      setSyncLimit(MAX_ACCOUNT_BYTES);
      if (remote.head.revision < state.revision)
        throw new Error('Unexpected server revision. Local data preserved.');
      if (remote.head.revision !== state.revision) {
        if (await this.receive(state, remote, thorough && !round)) {
          remote = undefined;
          if (round > 3) throw localEdit();
          continue;
        }
        return;
      }
      this.current();
      if (state.rows!.digest !== remote.head.digest || state.rows!.live !== remote.head.rows) {
        // The acknowledged rows are not the account's: they are read again, completely.
        await this.repair(state);
        remote = undefined;
        if (round > 3) throw new IncompleteDownloadError();
        continue;
      }
      try {
        await this.send({ ...state, bytes: remote.head.bytes }, pending, thorough && !round);
        return;
      } catch (error) {
        // The account would not hold what this device expects, so its record of it is wrong.
        if ((error as { code?: string }).code !== 'P0409' || round > 3) throw error;
        await this.repair(state);
        remote = undefined;
      }
    }
  }
  /** Applies the account's changes, reading everything once more if they do not add up. */
  private async receive(state: SyncState, remote: RemoteChanges, thorough: boolean) {
    try {
      return await this.exchange(state, remote, await remoteUpdates(remote), thorough);
    } catch (error) {
      if (!(error instanceof IncompleteDownloadError)) throw error;
      await this.repair(state);
      return true;
    }
  }
  /**
   * Replaces the acknowledged rows with the account's own list at the same or a later revision.
   * The device's library is untouched: what differs is then compared like any other change.
   */
  private async repair(state: SyncState) {
    await this.remote.settled();
    const whole = await this.remote.pull(0);
    if (!whole || whole.head.rows === null) throw new IncompleteDownloadError();
    const listed = whole.changes.filter((c) => c.d);
    const updates = await remoteUpdates({ ...whole, complete: true });
    await this.remote.verify();
    await db.transaction('rw', [db.deviceState, db.syncRows], async () => {
      const rows = await describeUpdates(
        // Measured again, in case the stored description was what went wrong.
        { ...state.rows!, ...describeRows(await db.syncRows.toArray()) },
        updates,
      );
      if (rows.digest !== whole.head.digest || rows.live !== whole.head.rows || !listed.length)
        throw new IncompleteDownloadError();
      if (whole.head.revision === state.revision) {
        await updateBase(updates);
        await writeState({ ...state, rows: { ...rows, ...uncompared } });
      }
    });
    if (whole.head.revision !== state.revision)
      await this.exchange(
        await this.rebase(state),
        whole,
        await remoteUpdates({ ...whole, complete: true }),
        true,
      );
    await this.remote.settled();
  }
  /** The stored description of `syncRows`, measured from the rows themselves. */
  private async rebase(state: SyncState) {
    const next = {
      ...state,
      rows: { ...state.rows!, ...describeRows(await db.syncRows.toArray()) },
    };
    await writeState(next);
    return next;
  }

  private async send(state: SyncState, pending: Pending | undefined, thorough: boolean) {
    this.stage('Reading local library');
    const local = await localChanges(state, thorough);
    if (!local.changes.length) {
      await db.transaction('rw', db.deviceState, async () => {
        await db.deviceState.delete(pendingKey);
        await writeState({
          ...state,
          lastSuccess: now(),
          rows: { ...state.rows!, ...compared(state.rows!, local) },
        });
      });
      await this.settleCopies();
      return;
    }
    this.stage('Validating and uploading changes');
    for (const { table, text } of local.changes) if (text !== null) checkRow(table, parse(text));
    const updates = local.changes.map(({ table, id, text }) => ({ key: rowKey(table, id), text }));
    const result = await describeUpdates(state.rows!, updates);
    const generation = local.changes.find((c) => rowKey(c.table, c.id) === generationKey);
    const value = (text: string | null) => (text ? parse<{ value: string }>(text).value : null);
    let sent: Pending | undefined;
    const revision = await this.upload(
      state.revision,
      local.changes.map(({ table, id, text }) => ({
        table,
        id,
        text,
        hash: text === null ? '' : rowHash(rowKey(table, id), text),
      })),
      { live: result.live, digest: result.digest },
      async (fresh, hash) => {
        sent = {
          owner: this.owner,
          // The same changes at the same revision continue the interrupted operation.
          id: pending?.hash === hash ? pending.id : fresh,
          hash,
          revision: state.revision,
          seq: local.seq,
          whole: local.whole,
          updates,
        };
        await db.deviceState.put({ key: pendingKey, value: sent });
        return sent.id;
      },
      generation ? { replaces: { generation: value(generation.base) } } : {},
    );
    // Acknowledges exactly the sent rows. Later edits are later entries of the change log.
    await this.acknowledge(state, sent!, revision);
    await this.settleCopies();
  }
  private async settleCopies() {
    // Copies of settled decisions may be rotated when space is needed (decision 42).
    await markResolved(this.owner);
  }

  async resolve(
    remote: RemoteChanges,
    choice: 'local' | 'remote' | 'combine',
    expectedRevision?: number,
    expectedLibrary?: string,
    choices?: Choices,
  ) {
    this.stage('Resolving preserved conflict');
    const state = await this.state();
    if (expectedRevision !== undefined && state?.conflict?.revision !== expectedRevision)
      throw new Error('The synchronization conflict changed. Review the conflict again.');
    if (!state?.conflict || !state.rows) return;
    await this.remote.verify();
    setSyncLimit(MAX_ACCOUNT_BYTES);
    const updates = await remoteUpdates(remote);
    const { conflict: _conflict, ...open } = state;
    if (remote.head.revision !== state.conflict.revision) {
      // The account moved on, so its new state is preserved and reviewed instead.
      const copies = await this.versions(
        await projections(open, updates),
        updates,
        remote.head.bytes,
      );
      await this.preserve(open, remote, updates, [
        { label: 'remote-conflict', snapshot: copies.remote, partial: copies.partial },
      ]);
      throw new Error('The remote library changed. Review the conflict again.');
    }
    if (expectedLibrary !== undefined && !(await tokenHolds(expectedLibrary)))
      throw new Error('The local library changed. Review the conflict again.');
    const local = await localChanges(open);
    const sides = await projections(open, updates);
    const copies = await this.versions(sides, updates, remote.head.bytes);
    const result = choice === 'combine' ? combine(sides, state, choices) : undefined;
    if (result?.status === 'conflicts')
      throw new Error('Choose a version for every difference before combining.');
    if (result?.status === 'unsupported')
      throw new Error('These versions can’t be combined. Choose one version to continue with.');
    // The pair is stored (or found already stored) before anything is replaced (A16).
    const kind = result ? 'merge' : 'conflict';
    await saveRecovery(this.owner, [
      { label: `local-${kind}`, snapshot: copies.local, partial: copies.partial },
      { label: `remote-${kind}`, snapshot: copies.remote, partial: copies.partial },
    ]);
    if (result) await this.applyMerged(open, remote, updates, local.seq, sides, result.merged);
    else if (choice === 'remote') await this.adoptRemote(open, remote, updates, local);
    else await this.keepLocal(open, remote, updates, local);
    if (choice !== 'remote') await this.sync((await this.remote.pull(remote.head.revision))!);
  }
  /** Records a conflict with the account's rows and copies of the versions, atomically. */
  private preserve(
    state: SyncState,
    remote: RemoteChanges,
    updates: readonly BaseUpdate[],
    copies: Parameters<typeof saveRecovery>[1],
  ) {
    return saveRecovery(this.owner, copies, async (keys) => {
      await db.deviceState.put({ key: conflictKey, value: updates });
      await writeState({
        ...state,
        conflict: { revision: remote.head.revision, snapshot: null, copy: keys.at(-1) },
      });
    });
  }
  /** The account's rows are acknowledged and this device's stay, so the difference is sent next. */
  private async keepLocal(
    state: SyncState,
    remote: RemoteChanges,
    updates: readonly BaseUpdate[],
    local: LocalChanges,
  ) {
    const incoming = new Map(updates.map(({ key, text }) => [key, text]));
    const generation = (await db.metadata.get(GENERATION_KEY))?.value ?? null;
    const other = incoming.has(generationKey)
      ? incoming.get(generationKey)
      : ((await db.syncRows.get(generationKey))?.text ?? null);
    const crossLedger = (other ? parse<{ value: string }>(other).value : null) !== generation;
    await store(
      state,
      local.seq,
      updates,
      // Within one ledger the greatest checkpoint of both sides counts.
      crossLedger ? [] : updates.filter(({ key }) => key.startsWith('studyTime/')),
      this.nextWhole(state, remote),
      {
        expected: this.expected(remote),
        finish: async () => {
          const theirs = updates.filter(({ key, text }) => text && key.startsWith('packLearning/'));
          for (const { text } of theirs) {
            const learning = parse<PackLearning>(text!);
            const own = await db.packLearning.get(learning.packId);
            const kept = own && retainGroupUnlocks(own, learning);
            if (kept && kept !== own) await db.packLearning.put(kept);
          }
          // This device's ledger is published behind a fresh generation, so every device adopts
          // it explicitly instead of mixing two (A37).
          if (crossLedger)
            await db.metadata.put({ key: GENERATION_KEY, value: crypto.randomUUID() });
        },
      },
    );
    await this.remote.settled();
  }

  /** The service went back to whole snapshots: this device's acknowledged rows become one. */
  async returnToSnapshots(state: SyncState) {
    const rows = await db.syncRows.toArray();
    const base = content(library(new Map(rows.map(({ key, text }) => [key, text]))));
    const { rows: _rows, conflict: _conflict, ...rest } = state;
    setSyncLimit(MAX_SYNC_BYTES);
    await db.transaction('rw', [db.deviceState, db.syncRows], async () => {
      await db.syncRows.clear();
      await db.deviceState.bulkDelete([pendingKey, conflictKey, 'sync-adoption']);
      await writeState({ ...rest, base, baseVersion: 16 });
    });
  }
}
/** The comparison `sent` rests on is where the next one starts. */
const compared = (rows: RowBase, sent: { seq: number; whole: boolean }) => ({
  seq: sent.seq,
  ...(sent.whole ? { release, comparedAt: Date.now() } : { comparedAt: rows.comparedAt }),
});
