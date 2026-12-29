import { creditKey } from '../progression/credit';
import { retainGroupUnlocks } from '../guided/models';
import { db } from '../db/database';
import { tableVersion } from '../db/changes';
import { discardLegacyWordFields, ignoreLegacyWordFields } from '../domain/legacyVocabulary';
import { now, type Session, type Word, type Pack, type Example } from '../domain/models';
import type { UndoCheckpoint } from './undoModels';

export const undoScope = (s: Session) => (s.guided ? `guided:${s.guided.packId}` : 'practice');
export const undoAllowed = (s: Session) =>
  (!s.config.mode || s.config.mode === 'practice') && !s.config.guidedCheck;
/** Preserve the original locale-sorted JSON for existing checkpoints. Most rows share a
 * shape. Sort that shape once per table read, then let native JSON encode the ordered data. */
function stable(value: unknown) {
  const layouts = new Map<string, string[]>();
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
const WARM_ROWS = 25;
const WARM_TEXT = 50_000;
/** Canonical content of a table in the making; the pieces join to exactly guardSource's text. */
const encoding = (table: GuardTable, version: string, rows: Word[]) => ({
  version,
  parts: [] as string[],
  at: 0,
  done() {
    return this.at >= rows.length;
  },
  step() {
    const piece = guardSource(table, rows.slice(this.at, this.at + WARM_ROWS));
    this.parts.push(piece.slice(1, -1));
    this.at += WARM_ROWS;
  },
});
const encodings = new Map<GuardTable, ReturnType<typeof encoding>>();
function finishEncoding(work: ReturnType<typeof encoding>) {
  while (!work.done()) work.step();
  return `[${work.parts.join(',')}]`;
}
const sources = new Map<GuardTable, { version: string; text: string }>();
/** A table's canonical content, reused while its version shows that nothing changed (v0.17.0). */
async function readSource(table: GuardTable, fresh: boolean) {
  const version = tableVersion(table);
  const kept = sources.get(table);
  if (!fresh && version && kept?.version === version) return kept.text;
  const started = encodings.get(table);
  // An answer during the preparation finishes the rest instead of starting over.
  const text =
    !fresh && version && started?.version === version
      ? finishEncoding(started)
      : guardSource(table, await db[table].toArray());
  if (version && tableVersion(table) === version) {
    // Equal content keeps its text, so an unchanged guard is recognized by identity.
    sources.set(table, { version, text: kept?.text === text ? kept.text : text });
    return sources.get(table)!.text;
  }
  return text;
}
/** The longest uninterrupted piece of preparation, so a tap or a frame never waits for it. */
const WARM_SLICE_MS = 10;
/** Resolves in idle time with the moment by which this slice should end. */
const idle = () =>
  new Promise<number>((resolve) => {
    const start = () => resolve(performance.now() + WARM_SLICE_MS);
    if (typeof requestIdleCallback === 'function') requestIdleCallback(start, { timeout: 100 });
    else setTimeout(start, 5);
  });
let warming = false;
/**
 * Prepares the guard in idle time (v0.17.6), so the first answer of a session does not read and
 * encode the whole library inside its own transaction. Purely a head start: a table that changes
 * meanwhile is simply read when the answer needs it.
 */
export async function warmUndoGuard() {
  if (warming) return;
  warming = true;
  try {
    let until = await idle();
    const rest = async () => {
      if (performance.now() >= until) until = await idle();
    };
    const tables = ['words', 'packs', 'examples'] as const;
    for (const table of tables) {
      const version = tableVersion(table);
      if (!version) return;
      const kept = sources.get(table);
      if (kept?.version === version) continue;
      const work = encoding(table, version, (await db[table].toArray()) as Word[]);
      encodings.set(table, work);
      until = await idle();
      while (!work.done()) {
        work.step();
        await rest();
      }
      if (tableVersion(table) !== version) return;
      const text = finishEncoding(work);
      sources.set(table, { version, text: kept?.text === text ? kept.text : text });
    }
    const current = tables.map((table) => sources.get(table)!.text);
    if (sameSources(current)) return;
    hashing = guardHash(current);
    const work = hashing;
    while (!work.done()) {
      work.step();
      await rest();
    }
    lastGuard = { sources: current, guard: work.result() };
  } catch {
    // The answer reads what it needs itself, and reports its own errors.
  } finally {
    encodings.clear();
    hashing = undefined;
    warming = false;
  }
}
/** The hash of the three sources, taken in pieces; equal to hashGuard of the joined text. */
function guardHash(parts: string[]) {
  const pieces = ['[', parts[0], ',', parts[1], ',', parts[2], ']'];
  const hash = hasher();
  let piece = 0;
  let at = 0;
  return {
    parts,
    done: () => piece >= pieces.length,
    step() {
      hash.add(pieces[piece].slice(at, at + WARM_TEXT));
      at += WARM_TEXT;
      if (at >= pieces[piece].length) {
        piece++;
        at = 0;
      }
    },
    result: hash.result,
  };
}
let hashing: ReturnType<typeof guardHash> | undefined;
let lastGuard: { sources: string[]; guard: string } | undefined;
const sameSources = (parts: string[]) =>
  !!lastGuard && lastGuard.sources.every((text, i) => text === parts[i]);
/**
 * Content/membership changes invalidate a checkpoint; unrelated attempts never get rewritten.
 * `fresh` reads everything again: Undo itself never relies on a remembered version.
 */
export async function readUndoGuard(fresh = false) {
  const parts = await Promise.all(
    (['words', 'packs', 'examples'] as const).map((table) => readSource(table, fresh)),
  );
  if (!lastGuard || !sameSources(parts)) {
    const work = hashing?.parts.every((text, i) => text === parts[i]) ? hashing : guardHash(parts);
    while (!work.done()) work.step();
    lastGuard = { sources: parts, guard: work.result() };
  }
  return lastGuard.guard;
}
export const undoGuard = (words: Word[], packs: Pack[], examples: Example[]) =>
  hashGuard(
    `[${guardSource('words', words)},${guardSource('packs', packs)},${guardSource('examples', examples)}]`,
  );
function hasher() {
  let hash = 2166136261;
  let second = 5381;
  let length = 0;
  return {
    add(source: string) {
      // Locals keep the loop fast; it runs over the whole library's text.
      let a = hash;
      let b = second;
      for (let i = 0; i < source.length; i++) {
        const code = source.charCodeAt(i);
        a = Math.imul(a ^ code, 16777619);
        b = Math.imul(b, 33) ^ code;
      }
      hash = a;
      second = b;
      length += source.length;
    },
    result: () => `${length}:${hash >>> 0}:${second >>> 0}`,
  };
}
function hashGuard(source: string) {
  const hash = hasher();
  hash.add(source);
  return hash.result();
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
  if (c.guard !== (await readUndoGuard(fresh))) return false;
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
