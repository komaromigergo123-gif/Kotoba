import Dexie, { type Table } from 'dexie';
import { release } from '../app/release';
import { trimLog } from '../db/changeLog';
import type { KotobaDB } from '../db/database';
import type { Held } from '../db/tableObserver';
import { exerciseIds, uid, type Attempt, type Session } from '../domain/models';
import { Lazy } from '../domain/lazyMap';
import { packRows, unpackRows } from '../domain/packedRows';
import type { SavedSession } from '../domain/savedSession';
import type { AttemptHistory, Mark, SessionEntry, WordEntry, WordMetrics } from './attemptHistory';
import { AttemptHistory as History } from './attemptHistory';
import type { ObservedSkills } from '../progression/observedSkills';
import { wordMetrics } from './metrics';

/**
 * The saved history (v0.17.7): what a page derived from attempts and sessions, so the next start
 * reads it as text instead of loading every attempt and every question ever asked. It is a copy,
 * never a source. Each part names the change-log entry it describes and is brought up to date from
 * there; if it is missing, damaged, made by other rules or disagrees with the tables, it is
 * derived again. Backups, exports and synchronization never contain it.
 */
export type WordHistoryRow = {
  id: string;
  ids: string;
  metrics: string;
  attempts: string;
  marks: string;
  skills: string;
  /** The length of the four texts, so a cut-off row is noticed at once. */
  size: number;
};
export type SessionHistoryRow = { id: string; words: string[]; last: string; practiced: number };
export type DerivedState = {
  key: 'history' | 'sessions';
  format: number;
  /**
   * The release that saved it. Another release derives everything again: its rules may differ,
   * and an older release running in between writes without the change log.
   */
  release: string;
  /** The change-log entry every saved row includes at least. */
  seq: number;
  /** Absent while a first save is still being written. */
  complete?: true;
  /** Which first save is being written, so two tabs never mix theirs. */
  writer: string;
  counts?: number[];
};
const FORMAT = 3;

/** What most pages read of a word's metrics; the rest is measured again on demand. */
type SavedMetrics = Pick<
  WordMetrics,
  | 'status'
  | 'accuracy'
  | 'count'
  | 'errors'
  | 'weak'
  | 'recoveryStartedAt'
  | 'lastBecameDifficult'
  | 'weakSkills'
  | 'recoveryStreaks'
  | 'recallSuccesses'
  | 'difficultyRate'
  | 'recallSessions'
  | 'independentObservations'
  | 'meaningChecked'
  | 'last'
>;
const saveMetrics = (m: WordMetrics): string =>
  JSON.stringify({
    status: m.status,
    accuracy: m.accuracy,
    count: m.count,
    errors: m.errors,
    weak: m.weak,
    recoveryStartedAt: m.recoveryStartedAt,
    lastBecameDifficult: m.lastBecameDifficult,
    weakSkills: m.weakSkills,
    recoveryStreaks: m.recoveryStreaks,
    recallSuccesses: m.recallSuccesses,
    difficultyRate: m.difficultyRate,
    recallSessions: m.recallSessions,
    independentObservations: m.independentObservations,
    meaningChecked: m.meaningChecked,
    last: m.last,
  } satisfies SavedMetrics);
function loadMetrics(text: string, attempts: Lazy<Attempt[]>): WordMetrics {
  const saved = JSON.parse(text) as SavedMetrics;
  const full = new Lazy(() => wordMetrics(attempts.value));
  return {
    ...saved,
    recoveryStartedAt: saved.recoveryStartedAt,
    lastBecameDifficult: saved.lastBecameDifficult,
    last: saved.last,
    get bySkill() {
      return full.value.bySkill;
    },
    get self() {
      return full.value.self;
    },
    get recognitionFailures() {
      return saved.weakSkills.recognition ? full.value.recognitionFailures : [];
    },
    get productionFailures() {
      return saved.weakSkills.production ? full.value.productionFailures : [];
    },
    get productionSuccesses() {
      return saved.weakSkills.production ? full.value.productionSuccesses : [];
    },
    get understandingFailures() {
      return saved.weakSkills.understanding ? full.value.understandingFailures : [];
    },
    get profiles() {
      return full.value.profiles;
    },
    get objectives() {
      return full.value.objectives;
    },
  };
}

const assessments = [undefined, 'did-not-know', 'partial', 'knew'] as const;
/** Two numbers per attempt: the time, and the exercise with its outcome bits. */
const saveMarks = (marks: Mark[]) =>
  JSON.stringify(
    marks.flatMap((m) => [
      m.at,
      exerciseIds.indexOf(m.exercise) |
        (m.practiced ? 16 : 0) |
        (m.isolated ? 32 : 0) |
        (m.checked ? 64 : 0) |
        (m.correct ? 128 : 0) |
        (assessments.indexOf(m.assessment) << 8),
    ]),
  );
function loadMarks(text: string): Mark[] {
  const numbers = JSON.parse(text) as number[];
  return Array.from({ length: numbers.length / 2 }, (_, i) => {
    const code = numbers[2 * i + 1];
    const assessment = assessments[(code >> 8) & 3];
    return {
      at: numbers[2 * i],
      exercise: exerciseIds[code & 15],
      practiced: !!(code & 16),
      isolated: !!(code & 32),
      checked: !!(code & 64),
      correct: !!(code & 128),
      ...(assessment ? { assessment } : {}),
    };
  });
}

function wordRow(id: string, entry: WordEntry): WordHistoryRow {
  const attempts = packRows(entry.attempts.value);
  const metrics = saveMetrics(entry.metrics.value);
  const marks = saveMarks(entry.marks.value);
  const skills = JSON.stringify(entry.skills.value);
  const size = attempts.length + metrics.length + marks.length + skills.length;
  return { id, ids: entry.ids, attempts, metrics, marks, skills, size };
}
const sessionRow = (id: string, { words, last, practiced }: SessionEntry): SessionHistoryRow => ({
  id,
  words,
  last,
  practiced,
});

const usable = (state: DerivedState | undefined): state is DerivedState =>
  state?.complete === true && state.format === FORMAT && state.release === release;

/** The saved history; call in a transaction over its tables. Undefined when there is none. */
export async function readSavedHistory(db: KotobaDB): Promise<Held<AttemptHistory> | undefined> {
  const state = await db.derivedState.get('history');
  if (!usable(state)) return undefined;
  const [wordRows, sessionRows] = await Promise.all([
    db.wordHistory.toArray(),
    db.sessionHistory.toArray(),
  ]);
  if (state.counts?.[0] !== wordRows.length || state.counts[1] !== sessionRows.length)
    return undefined;
  const words = new Map<string, WordEntry>();
  /** Unreadable text is never used again: the next start derives the history from its attempts. */
  const readable = <T>(read: () => T) => {
    try {
      return read();
    } catch (error) {
      void Dexie.ignoreTransaction(() => db.derivedState.delete('history'));
      throw error;
    }
  };
  for (const { id, ids, metrics, attempts: text, marks, skills, size } of wordRows) {
    if (size !== text.length + metrics.length + marks.length + skills.length) return undefined;
    const attempts = new Lazy(() => readable(() => unpackRows<Attempt>(text)));
    words.set(id, {
      ids,
      attempts,
      metrics: new Lazy(() => readable(() => loadMetrics(metrics, attempts))),
      marks: new Lazy(() => readable(() => loadMarks(marks))),
      skills: new Lazy(() => readable(() => JSON.parse(skills) as ObservedSkills)),
    });
  }
  const sessions = new Map<string, SessionEntry>();
  for (const { id, words: own, last, practiced } of sessionRows)
    sessions.set(id, {
      words: own,
      last,
      practiced,
      attempts: new Lazy(() =>
        own
          .flatMap((word) => words.get(word)?.attempts.value ?? [])
          .filter((a) => a.sessionId === id)
          .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
      ),
    });
  return {
    state: new History(words, sessions),
    seq: state.seq,
  };
}

/** The saved sessions; ongoing ones are read whole from their own table. */
export async function readSavedSessions(db: KotobaDB): Promise<Held<SavedSession[]> | undefined> {
  const state = await db.derivedState.get('sessions');
  if (!usable(state)) return undefined;
  const [ended, active] = await Promise.all([
    db.sessionIndex.toArray(),
    db.sessions.where('status').equals('active').toArray(),
  ]);
  if (state.counts?.[0] !== ended.length) return undefined;
  const rows = new Map<string, SavedSession>();
  for (const row of ended) rows.set(row.id, JSON.parse(row.session) as SavedSession);
  for (const session of active as Session[]) rows.set(session.id, session);
  return {
    state: [...rows.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    seq: state.seq,
  };
}

/** One saved part of the history: its rows per table, made from what a page holds. */
type Part<State> = {
  key: DerivedState['key'];
  tables: { table: Table<{ id: string }, string>; rows: (state: State) => RowSource }[];
};
type RowSource = { keys: () => Iterable<string>; row: (id: string) => { id: string } | undefined };
/** Rows written by one transaction, and the pause after it, so study never waits for a save. */
const SLICE = 40;
const PAUSE_MS = 30;
/** Quiet time before changes are saved, and how many may wait: a start rereads the rest. */
const QUIET_MS = 15_000;
const MAX_WAITING = 400;

const historyPart = (db: KotobaDB): Part<AttemptHistory> => ({
  key: 'history',
  tables: [
    {
      table: db.wordHistory as Table<{ id: string }, string>,
      rows: ({ words }) => ({
        keys: () => words.keys(),
        row: (id) => words.get(id) && wordRow(id, words.get(id)!),
      }),
    },
    {
      table: db.sessionHistory as Table<{ id: string }, string>,
      rows: ({ sessions }) => ({
        keys: () => sessions.keys(),
        row: (id) => sessions.get(id) && sessionRow(id, sessions.get(id)!),
      }),
    },
  ],
});
const sessionPart = (db: KotobaDB): Part<readonly SavedSession[]> => ({
  key: 'sessions',
  tables: [
    {
      table: db.sessionIndex as Table<{ id: string }, string>,
      rows: (sessions) => {
        const ended = new Map(
          sessions.filter(({ status }) => status !== 'active').map((s) => [s.id, s]),
        );
        return {
          keys: () => ended.keys(),
          row: (id) =>
            (ended.has(id) && { id, session: JSON.stringify(ended.get(id)) }) || undefined,
        };
      },
    },
  ],
});

/** Which rows differ between two states a page held, per table of the part. */
type Differ<State> = (before: State, after: State) => string[][];
const historyDiffer: Differ<AttemptHistory> = (before, after) => [
  changed(before.words, after.words),
  changed(before.sessions, after.sessions),
];
const sessionDiffer: Differ<readonly SavedSession[]> = (before, after) => [
  changed(new Map(before.map((s) => [s.id, s])), new Map(after.map((s) => [s.id, s]))),
];
function changed(before: ReadonlyMap<string, unknown>, after: ReadonlyMap<string, unknown>) {
  const ids: string[] = [];
  for (const [id, entry] of after) if (before.get(id) !== entry) ids.push(id);
  if (before.size + ids.length > after.size)
    for (const id of before.keys()) if (!after.has(id)) ids.push(id);
  return ids;
}

/**
 * Saves what a page holds, in small background transactions. After the first complete save only
 * the rows that changed are written, once study is quiet or the page is hidden. Nothing is lost by
 * a page that closes first: the next start rereads the changed attempts named by the log.
 */
function createSaver<State>(db: KotobaDB, part: Part<State>, differ: Differ<State>) {
  let held: Held<State> | undefined;
  /** What the saved rows are known to hold; undefined requires a complete save. */
  let saved: Held<State> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<void> | undefined;
  let stopped = false;
  const stores = part.tables.map(({ table }) => table);
  const pause = () => new Promise((resolve) => setTimeout(resolve, PAUSE_MS));

  async function saveAll(next: Held<State>) {
    const writer = uid();
    const state = { key: part.key, format: FORMAT, release, seq: next.seq, writer };
    await db.transaction('rw', [...stores, db.derivedState], async () => {
      await db.derivedState.put(state);
      for (const store of stores) await store.clear();
    });
    const counts: number[] = [];
    for (const { table, rows } of part.tables) {
      const source = rows(next.state);
      const ids = [...source.keys()];
      counts.push(ids.length);
      for (let at = 0; at < ids.length; at += SLICE) {
        await pause();
        if (stopped) return;
        const part = ids.slice(at, at + SLICE).flatMap((id) => source.row(id) ?? []);
        const mine = await db.transaction('rw', [table, db.derivedState], async () => {
          if ((await db.derivedState.get(state.key))?.writer !== writer) return false;
          await table.bulkPut(part);
          return true;
        });
        if (!mine) return;
      }
    }
    await db.transaction('rw', db.derivedState, async () => {
      if ((await db.derivedState.get(state.key))?.writer === writer)
        await db.derivedState.put({ ...state, counts, complete: true });
    });
    saved = next;
  }
  async function saveChanges(from: Held<State>, next: Held<State>) {
    const ids = differ(from.state, next.state);
    // A restore or a large import is written like a first save, in small steps.
    if (ids.flat().length > MAX_WAITING) return false;
    const written = part.tables.map(({ rows }, i) => {
      const source = rows(next.state);
      return ids[i].map((id) => [id, source.row(id)] as const);
    });
    return db.transaction('rw', [...stores, db.derivedState], async () => {
      const state = await db.derivedState.get(part.key);
      // Another tab, a restore or a repair replaced the saved rows: only a complete save fits.
      if (!usable(state) || state.seq < from.seq) return false;
      // Another tab is ahead and has written these changes too.
      if (state.seq < next.seq) {
        for (const [i, rows] of written.entries()) {
          await stores[i].bulkDelete(rows.flatMap(([id, row]) => (row ? [] : [id])));
          await stores[i].bulkPut(rows.flatMap(([, row]) => (row ? [row] : [])));
        }
        const counts = await Promise.all(stores.map((store) => store.count()));
        await db.derivedState.put({ ...state, counts, seq: next.seq });
      }
      return true;
    });
  }
  async function save() {
    while (held && held !== saved && !stopped && db.isOpen()) {
      const next = held;
      if (saved && (await saveChanges(saved, next))) saved = next;
      else {
        saved = undefined;
        await saveAll(next);
        if (!saved) return;
      }
      await trimLog(db.changeLog);
    }
  }
  function flush() {
    clearTimeout(timer);
    timer = undefined;
    // Derived rows are optional: a full disk or a closing page only makes the next start slower.
    running ??= save()
      .catch(() => {
        saved = undefined;
      })
      .finally(() => (running = undefined));
    return running;
  }
  return {
    /** Takes a new state; `from` is the saved state a first read started from. */
    take(state: State, seq: number, from?: Held<State>) {
      if (from) saved = from;
      held = { state, seq };
      if (saved && seq - saved.seq > MAX_WAITING) return void flush();
      clearTimeout(timer);
      timer = setTimeout(() => void flush(), QUIET_MS);
    },
    flush,
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
  };
}
export const createHistorySaver = (db: KotobaDB) => createSaver(db, historyPart(db), historyDiffer);
export const createSessionSaver = (db: KotobaDB) => createSaver(db, sessionPart(db), sessionDiffer);
