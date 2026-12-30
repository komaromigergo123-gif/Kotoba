import Dexie, { type Table } from 'dexie';
import { creditKey } from '../progression/credit';
import { retainGroupUnlocks } from '../guided/models';
import { db } from '../db/database';
import { tableVersion } from '../db/changes';
import { allRows } from '../db/tableObserver';
import { rowHashParts } from '../sync/rowHash';
import { discardLegacyWordFields, ignoreLegacyWordFields } from '../domain/legacyVocabulary';
import { now, type Session, type Word, type Pack, type Example } from '../domain/models';
import type { UndoCheckpoint } from './undoModels';

export const undoScope = (s: Session) => (s.guided ? `guided:${s.guided.packId}` : 'practice');
export const undoAllowed = (s: Session) =>
  (!s.config.mode || s.config.mode === 'practice') && !s.config.guidedCheck;
const layouts = new Map<string, string[]>();
/** Preserve the original locale-sorted JSON for existing checkpoints. Most rows share a
 * shape. Sort that shape once, then let native JSON encode the ordered data. */
function stable(value: unknown) {
  function ordered(item: unknown): unknown {
    if (!item || typeof item !== 'object') return item;
    if (Array.isArray(item)) return item.map(ordered);
    const keys = Object.keys(item);
    const layout = JSON.stringify(keys);
    let sorted = layouts.get(layout);
    if (!sorted) {
      sorted = keys.sort((a, b) => a.localeCompare(b));
      layouts.set(layout, sorted);
    }
    const result: Record<string, unknown> = Object.create(null);
    for (const key of sorted) result[key] = ordered((item as Record<string, unknown>)[key]);
    return result;
  }
  return JSON.stringify(ordered(value));
}
/**
 * Whether two saved records are the same, ignoring field order, absent fields and retired word
 * fields. Compared in place (v0.17.0): a long session is large, and Undo is checked per answer.
 */
export function sameSaved(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  const a = ignoreLegacyWordFields(left);
  const b = ignoreLegacyWordFields(right);
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) || Array.isArray(b))
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, i) => sameSaved(item, b[i]))
    );
  const one = a as Record<string, unknown>;
  const two = b as Record<string, unknown>;
  for (const key in one) if (!sameSaved(one[key], two[key])) return false;
  for (const key in two) if (two[key] !== undefined && one[key] === undefined) return false;
  return true;
}
const learningState = (learning?: UndoCheckpoint['learning']) =>
  learning && {
    ...learning,
    groups: learning.groups.map((g) => ({ ...g, revealedWordId: undefined })),
  };
/**
 * Revealing the current Flashcard (Mental recall) before rating it is not a conflicting change
 * (v0.16.6): Undo still returns to the previous answer, and that reveal is discarded with it.
 */
const sessionState = (current?: Session, expected?: Session) => {
  if (!current || !expected || current.feedback) return current;
  const before = expected.mentalRevealedIds ?? [];
  const added = (current.mentalRevealedIds ?? []).filter((id) => !before.includes(id));
  const shown = current.questions[current.index]?.id;
  return added.length && added.every((id) => id === shown)
    ? { ...current, mentalRevealedIds: expected.mentalRevealedIds }
    : current;
};
type GuardTable = 'words' | 'packs' | 'examples';
const guardSource = (table: GuardTable, rows: Word[] | Pack[] | Example[]) =>
  stable(
    table === 'packs'
      ? (rows as Pack[]).map(({ lastLearningAt: _activity, ...pack }) => pack)
      : rows,
  )!;
const guardTables = ['words', 'packs', 'examples'] as const;
type GuardedRow = Word | Pack | Example;
/**
 * One row's part of the guard (v0.17.7). Rows the page holds are never modified and a changed one
 * is a new object, so a rating or an edit hashes only the row it changed, not the whole library.
 */
const rowParts = new WeakMap<GuardedRow, readonly [number, number]>();
function rowPart(table: GuardTable, row: GuardedRow) {
  let part = rowParts.get(row);
  if (!part) {
    part = rowHashParts(`${table}/${row.id}`, guardSource(table, [row] as Word[]));
    rowParts.set(row, part);
  }
  return part;
}
function tableDigest(table: GuardTable, rows: readonly GuardedRow[]) {
  let a = 0;
  let b = 0;
  for (const row of rows) {
    const part = rowPart(table, row);
    a ^= part[0];
    b ^= part[1];
  }
  return `${rows.length}.${(a >>> 0).toString(36)}.${(b >>> 0).toString(36)}`;
}
const digests = new Map<GuardTable, { version: string; digest: string }>();
/** The rows as the current transaction sees them; outside one, as they are saved now. */
const guardedRows = (table: GuardTable): PromiseLike<GuardedRow[]> => {
  const rows = () => allRows<GuardedRow>(db[table] as unknown as Table<GuardedRow, string>);
  return Dexie.currentTransaction ? rows() : db.transaction('r', [db[table], db.changeLog], rows);
};
/** A table's digest, reused while its version shows that nothing changed (v0.17.0). */
async function readDigest(table: GuardTable, fresh: boolean) {
  // Undo trusts no remembered version (v0.18.0: nor reads the library again for it). Inside its
  // transaction the rows are the ones the page holds plus every change the log names since.
  if (fresh) return tableDigest(table, await guardedRows(table));
  const version = tableVersion(table);
  const kept = digests.get(table);
  if (version && kept?.version === version) return kept.digest;
  const digest = tableDigest(table, await guardedRows(table));
  if (version && tableVersion(table) === version) digests.set(table, { version, digest });
  return digest;
}
/** The longest uninterrupted piece of preparation, so a tap or a frame never waits for it. */
const WARM_SLICE_MS = 10;
const WARM_ROWS = 25;
/** Resolves in idle time with the moment by which this slice should end. */
const idle = () =>
  new Promise<number>((resolve) => {
    const start = () => resolve(performance.now() + WARM_SLICE_MS);
    if (typeof requestIdleCallback === 'function') requestIdleCallback(start, { timeout: 100 });
    else setTimeout(start, 5);
  });
let warming = false;
/**
 * Prepares the guard in idle time (v0.17.6), so the first answer of a session does not encode the
 * whole library inside its own transaction. Purely a head start: an answer meanwhile computes only
 * the rows that are left, and a table that changes is read when the answer needs it.
 */
export async function warmUndoGuard() {
  if (warming) return;
  warming = true;
  try {
    let until = await idle();
    for (const table of guardTables) {
      const version = tableVersion(table);
      if (!version) return;
      if (digests.get(table)?.version === version) continue;
      const rows = await guardedRows(table);
      for (let at = 0; at < rows.length; at += WARM_ROWS) {
        if (performance.now() >= until) until = await idle();
        for (const row of rows.slice(at, at + WARM_ROWS)) rowPart(table, row);
      }
      if (tableVersion(table) !== version) return;
      digests.set(table, { version, digest: tableDigest(table, rows) });
    }
  } catch {
    // The answer reads what it needs itself, and reports its own errors.
  } finally {
    warming = false;
  }
}
const ROW_GUARD = 'rows:';
/**
 * Content/membership changes invalidate a checkpoint; unrelated attempts never get rewritten.
 * `fresh` compares the rows as the transaction sees them: Undo never relies on a remembered version.
 */
export async function readUndoGuard(fresh = false) {
  const parts = await Promise.all(guardTables.map((table) => readDigest(table, fresh)));
  return ROW_GUARD + parts.join(':');
}
/** Whether the library is still the one a checkpoint was saved for, by any version of Kotoba. */
export async function guardStands(guard: string, fresh = false) {
  if (guard.startsWith(ROW_GUARD)) return guard === (await readUndoGuard(fresh));
  const [words, packs, examples] = await Promise.all([
    db.words.toArray(),
    db.packs.toArray(),
    db.examples.toArray(),
  ]);
  return guard === undoGuard(words, packs, examples);
}
/** The guard of versions before v0.17.7, still found in saved checkpoints and backups. */
export const undoGuard = (words: Word[], packs: Pack[], examples: Example[]) =>
  hashGuard(
    `[${guardSource('words', words)},${guardSource('packs', packs)},${guardSource('examples', examples)}]`,
  );
function hashGuard(source: string) {
  let hash = 2166136261;
  let second = 5381;
  for (let i = 0; i < source.length; i++) {
    const code = source.charCodeAt(i);
    hash = Math.imul(hash ^ code, 16777619);
    second = Math.imul(second, 33) ^ code;
  }
  return `${source.length}:${hash >>> 0}:${second >>> 0}`;
}
/** Capture the pre-answer state before unlocks change. The caller stores the sealed checkpoint
 * alongside the attempt, in the same transaction, once the new session state is available. */
export async function answerCheckpoint(
  s: Session,
  attemptId: string,
): Promise<UndoCheckpoint | undefined> {
  if (!undoAllowed(s)) {
    await db.undoCheckpoints.delete(undoScope(s));
    return;
  }
  return {
    scope: undoScope(s),
    session: s,
    attemptId,
    learning: s.guided ? await db.packLearning.get(s.guided.packId) : undefined,
    guard: await readUndoGuard(),
    createdSessions: [],
  };
}
export async function sealSession(s: Session, saved?: Session) {
  const c = await db.undoCheckpoints.get(undoScope(s));
  if (c?.session?.id === s.id)
    await db.undoCheckpoints.put({ ...c, expectedSession: saved ?? (await db.sessions.get(s.id)) });
}
/** Called only by the idempotent guided coordinator, in its existing transaction. */
export async function sealLearning(packId: string, before: unknown) {
  const scope = `guided:${packId}`;
  const c = await db.undoCheckpoints.get(scope);
  if (!c || !sameSaved(before, c.expectedLearning ?? c.learning)) return;
  const learning = await db.packLearning.get(packId);
  const previousIds = new Set(c.learning?.groups.flatMap((g) => g.sessionIds) ?? []);
  if (c.session) previousIds.add(c.session.id);
  const createdSessions = (
    await db.sessions.bulkGet(
      learning?.groups.flatMap((g) => g.sessionIds).filter((id) => !previousIds.has(id)) ?? [],
    )
  ).flatMap((s) => (s ? [c.createdSessions.find((existing) => existing.id === s.id) ?? s] : []));
  await db.undoCheckpoints.update(scope, { expectedLearning: learning, createdSessions });
}
export async function canUndo(c: UndoCheckpoint, fresh = false) {
  if (!(await guardStands(c.guard, fresh))) return false;
  if (
    c.session &&
    (!undoAllowed(c.session) ||
      !sameSaved(
        sessionState(await db.sessions.get(c.session.id), c.expectedSession),
        c.expectedSession,
      ))
  )
    return false;
  if (
    c.learning &&
    !sameSaved(
      learningState(await db.packLearning.get(c.learning.packId)),
      learningState(c.expectedLearning ?? c.learning),
    )
  )
    return false;
  if (c.word && !sameSaved(await db.words.get(c.word.id), c.expectedWord)) return false;
  for (const s of c.createdSessions) {
    if (
      !sameSaved(await db.sessions.get(s.id), s) ||
      (await db.attempts.where('sessionId').equals(s.id).count())
    )
      return false;
  }
  if (!c.session && c.createdSessions.some((s) => s.status !== 'active')) return false;
  if (
    c.session &&
    (await db.sessions
      .where('status')
      .equals('active')
      .filter(
        (s) =>
          s.id !== c.session!.id &&
          !c.createdSessions.some((created) => created.id === s.id) &&
          (c.session!.guided ? s.guided?.packId === c.session!.guided.packId : !s.guided),
      )
      .count())
  )
    return false;
  return !c.attemptId || !!(await db.attempts.get(c.attemptId));
}
export async function undoAnswer(scope: string) {
  return db.transaction('rw', db.library, async () => {
    const c = await db.undoCheckpoints.get(scope);
    if (!c) return false;
    if (!(await canUndo(c, true))) {
      await db.undoCheckpoints.delete(scope);
      return false;
    }
    if (c.attemptId) {
      const attempt = await db.attempts.get(c.attemptId);
      if (!attempt) return false;
      await db.corrections.add({
        id: attempt.id,
        attempt,
        question: c.session?.questions.find((q) => q.id === attempt.questionId),
        undoneAt: now(),
      });
      await db.attempts.delete(attempt.id);
    }
    if (c.session) {
      const restored = { ...c.session, revision: (c.expectedSession?.revision ?? 0) + 1 };
      await db.sessions.put(restored);
    }
    if (c.learning) {
      const current = await db.packLearning.get(c.learning.packId);
      await db.packLearning.put(retainGroupUnlocks(c.learning, current));
    }
    if (c.word) await db.words.put(discardLegacyWordFields(c.word));
    // Undoing an introduction rating withdraws the familiarity credit it granted (D39).
    if (c.learning && c.word) {
      const wordId = c.word.id;
      const restored = c.learning.groups.some(
        (group) => group.introduced[wordId]?.familiarity === 'familiar',
      );
      if (!restored) await db.metadata.delete(creditKey(wordId, c.learning.packId));
    }
    await db.sessions.bulkDelete(c.createdSessions.map((s) => s.id));
    await db.undoCheckpoints.delete(scope);
    return true;
  });
}
