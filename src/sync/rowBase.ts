import type { Table } from 'dexie';
import { release } from '../app/release';
import { readCheckpoints } from '../backup/snapshot';
import { db } from '../db/database';
import { changesAfter, lastChange } from '../db/changeLog';
import { cleanCorrection, cleanSession } from '../domain/legacyVocabulary';
import type { Settings } from '../domain/models';
import type { RowBase, SyncState } from './engine';
import { EMPTY_DIGEST, rowHash, toggle } from './rowHash';
import { canonical, devicePreferences, portableTables, rowId } from './snapshot';

/**
 * What the account last acknowledged, row by row (v0.17.7, D53), and what this device changed
 * since. The change log names the rows written after the last complete comparison, so an answer
 * is found by reading a handful of rows, whatever the size of the library.
 */
export type PortableName = (typeof portableTables)[number];
export const rowKey = (table: string, id: string) => `${table}/${id}`;
export type RowChange = {
  table: PortableName;
  id: string;
  /** Canonical text now and as acknowledged; null where the row does not exist. */
  text: string | null;
  base: string | null;
};
/** `seq`: the library as of this change-log entry. */
export type LocalChanges = { seq: number; changes: RowChange[]; whole: boolean };

/** Whole comparisons are repeated this often even when the log names every change. */
const COMPARE_MS = 24 * 3600_000;
const CHUNK: Partial<Record<PortableName, number>> = { sessions: 40 };
const MAX_ROUNDS = 5;
const table = (name: PortableName) => db.table(name) as Table<unknown, string>;
/** Their portable form depends on other rows, so the few of them are always compared. */
const always: readonly PortableName[] = ['settings', 'undoCheckpoints'];

/** The settings row as it synchronizes: this device's own preferences stay out of it. */
function settingsText(row: Settings, account?: Settings) {
  const settings = {
    ...row,
    ...(row.pronunciation ? { pronunciation: { ...row.pronunciation, voiceURI: '' } } : {}),
  } as Settings;
  delete settings.automaticBackups;
  if (account)
    for (const name of devicePreferences) Object.assign(settings, { [name]: account[name] });
  return canonical(settings);
}
const portableRow = (name: PortableName, row: unknown) =>
  name === 'sessions'
    ? cleanSession(row as never)
    : name === 'corrections'
      ? cleanCorrection(row as never)
      : row;

/** The portable text of `ids`, or of every row, inside the caller's transaction. */
export async function localTexts(name: PortableName, ids?: readonly string[]) {
  const texts = new Map<string, string>();
  if (name === 'undoCheckpoints') {
    for (const row of await readCheckpoints()) texts.set(row.scope, canonical(row));
  } else if (name === 'settings') {
    for (const row of await db.settings.toArray()) {
      const base = await db.syncRows.get(rowKey('settings', row.id));
      texts.set(row.id, settingsText(row, base && (JSON.parse(base.text) as Settings)));
    }
  } else {
    const rows = ids ? await table(name).bulkGet([...ids]) : await table(name).toArray();
    for (const row of rows)
      if (row !== undefined) texts.set(rowId(row), canonical(portableRow(name, row)));
  }
  return texts;
}
async function compareRows(name: PortableName, ids: ReadonlySet<string> | null) {
  const baseRows =
    ids && !always.includes(name)
      ? (await db.syncRows.bulkGet([...ids].map((id) => rowKey(name, id)))).flatMap((row) =>
          row ? [row] : [],
        )
      : await db.syncRows.where('key').startsWith(rowKey(name, '')).toArray();
  const base = new Map(baseRows.map((row) => [row.key.slice(name.length + 1), row.text]));
  const now = await localTexts(name, ids && !always.includes(name) ? [...ids] : undefined);
  const changes: RowChange[] = [];
  for (const id of new Set([...base.keys(), ...now.keys()])) {
    const text = now.get(id) ?? null;
    const before = base.get(id) ?? null;
    if (text !== before) changes.push({ table: name, id, text, base: before });
  }
  return changes;
}

/**
 * Rows that may differ, found without holding the library: every table is read in short
 * transactions, so an answer never waits. The caller compares them again at one moment.
 */
async function suspects() {
  const found = new Map<PortableName, Set<string>>();
  for (const name of portableTables) {
    if (always.includes(name)) continue;
    const differs = new Set<string>();
    const seen = new Set<string>();
    let after: string | undefined;
    const size = CHUNK[name] ?? 1000;
    for (;;) {
      const from =
        after === undefined ? table(name).toCollection() : table(name).where(':id').above(after);
      const rows = await from.limit(size).toArray();
      const ids = rows.map(rowId);
      const base = await db.syncRows.bulkGet(ids.map((id) => rowKey(name, id)));
      rows.forEach((row, i) => {
        seen.add(ids[i]);
        if (base[i]?.text !== canonical(portableRow(name, row))) differs.add(ids[i]);
      });
      if (rows.length < size) break;
      after = ids.at(-1);
    }
    for (const key of await db.syncRows.where('key').startsWith(rowKey(name, '')).primaryKeys()) {
      const id = key.slice(name.length + 1);
      if (!seen.has(id)) differs.add(id);
    }
    found.set(name, differs);
  }
  return found;
}

/** Whether only the log's later entries need reading. */
const followsLog = (rows: RowBase) =>
  rows.release === release && Date.now() - rows.comparedAt < COMPARE_MS;

/** Every row this device changed since the acknowledged state, as the library is at one moment. */
export async function localChanges(state: SyncState, thorough = false): Promise<LocalChanges> {
  const known = state.rows!;
  const read = (since: number, suspected?: Map<PortableName, Set<string>>, force = false) =>
    db.transaction('r', [...db.library, db.syncRows], async () => {
      const log = await changesAfter(db.changeLog, since);
      if (!force && (!log || [...log.tables.values()].includes(null))) return undefined;
      const changes: RowChange[] = [];
      for (const name of portableTables) {
        const ids = force
          ? null
          : new Set([...(log!.tables.get(name) ?? []), ...(suspected?.get(name) ?? [])]);
        if (ids && !ids.size && !always.includes(name)) continue;
        // A restore can change more rows than the engine permits call arguments.
        for (const change of await compareRows(name, ids)) changes.push(change);
      }
      return {
        seq: force ? await lastChange(db.changeLog) : log!.seq,
        changes,
        whole: force || !!suspected,
      };
    });
  if (!thorough && followsLog(known)) {
    const changes = await read(known.seq);
    if (changes) return changes;
  }
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const from = await lastChange(db.changeLog);
    const changes = await read(from, await suspects());
    if (changes) return changes;
  }
  return (await read(0, undefined, true))!;
}

/** A canonical content string as rows. */
export function contentRows(content: string) {
  const rows: { key: string; text: string }[] = [];
  const library = JSON.parse(content) as Record<string, unknown[] | undefined>;
  for (const name of portableTables)
    for (const row of library[name] ?? [])
      rows.push({ key: rowKey(name, rowId(row)), text: canonical(row) });
  return rows;
}
export function describeRows(rows: readonly { key: string; text: string }[]) {
  let digest = EMPTY_DIGEST;
  for (const { key, text } of rows) digest = toggle(digest, rowHash(key, text));
  return { live: rows.length, digest };
}
/** Nothing was compared yet, so the next synchronization reads the whole library. */
export const uncompared = { seq: 0, release: '', comparedAt: 0 };

export type BaseUpdate = { key: string; text: string | null };
/** `rows` after `updates`, given what `syncRows` holds. Call inside a transaction over it. */
export async function describeUpdates<T extends { live: number; digest: string }>(
  rows: T,
  updates: readonly BaseUpdate[],
): Promise<T> {
  let { live, digest } = rows;
  const before = await db.syncRows.bulkGet(updates.map(({ key }) => key));
  updates.forEach(({ key, text }, i) => {
    const old = before[i]?.text;
    if (old !== undefined) {
      digest = toggle(digest, rowHash(key, old));
      live--;
    }
    if (text !== null) {
      digest = toggle(digest, rowHash(key, text));
      live++;
    }
  });
  return { ...rows, live, digest };
}
export async function updateBase(updates: readonly BaseUpdate[]) {
  await db.syncRows.bulkDelete(updates.filter((u) => u.text === null).map((u) => u.key));
  await db.syncRows.bulkPut(
    updates.flatMap(({ key, text }) => (text === null ? [] : [{ key, text }])),
  );
}
