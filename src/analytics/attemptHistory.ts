import type { KotobaDB } from '../db/database';
import { isolatedSessionId, type Attempt, type ExerciseId } from '../domain/models';
import { eligibleIndependent } from '../domain/models';
import { LayeredMap } from '../domain/layeredMap';
import { Lazy, LazyMap } from '../domain/lazyMap';
import { byId, heldInTransaction, observeTable, type Held, type View } from '../db/tableObserver';
import { observedSkills, type ObservedSkills } from '../progression/observedSkills';
import type { SkillEvidence } from '../progression/skills';
import { groupAttempts, wordMetrics } from './metrics';
import { readSavedHistory } from './savedHistory';

export type WordMetrics = ReturnType<typeof wordMetrics>;
/** One word's history: its attempts by ID, and what is derived from exactly those attempts. */
export type WordEntry = {
  /** Every attempt ID, comma-separated with a comma at both ends, to find an attempt's word. */
  ids: string;
  attempts: Lazy<Attempt[]>;
  metrics: Lazy<WordMetrics>;
  marks: Lazy<Mark[]>;
  skills: Lazy<ObservedSkills>;
};
/** One session's attempts, and what the pages ask about every session. */
export type SessionEntry = {
  words: string[];
  attempts: Lazy<Attempt[]>;
  /** The latest attempt. */
  last: string;
  /** Attempts that name a practiced word: no matching filler and no introduction card. */
  practiced: number;
};

/** One attempt as statistics count it: when, in which exercise and with what outcome. */
export type Mark = {
  at: number;
  exercise: ExerciseId;
  /** A practiced word: no introduction and no matching filler. */
  practiced: boolean;
  /** Difficult-word practice is study, not evidence (D10). */
  isolated: boolean;
  /** A checked first answer without assistance, and whether it was right. */
  checked: boolean;
  correct: boolean;
  assessment?: Attempt['assessment'];
};
export const markOf = (a: Attempt): Mark => {
  const checked = eligibleIndependent(a);
  return {
    at: Date.parse(a.timestamp),
    exercise: a.exercise,
    practiced: !a.preparationSupport && a.exercise !== 'introduction',
    isolated: isolatedSessionId(a.sessionId),
    checked,
    correct: checked && a.result === 'correct',
    ...(a.assessment ? { assessment: a.assessment } : {}),
  };
};

// Imported attempt IDs are arbitrary strings. Keep the compact delimiter index unambiguous.
const indexId = (id: string) => id.replaceAll('%', '%25').replaceAll(',', '%2C');

export function wordEntry(attempts: Attempt[]): WordEntry {
  return {
    ids: `,${attempts.map((a) => indexId(a.id)).join(',')},`,
    attempts: Lazy.of(attempts),
    metrics: new Lazy(() => wordMetrics(attempts)),
    marks: new Lazy(() => attempts.map(markOf)),
    skills: new Lazy(() => observedSkills(attempts)),
  };
}
export function sessionEntry(attempts: Attempt[]): SessionEntry {
  return {
    words: [...new Set(attempts.map((a) => a.vocabularyId))],
    attempts: Lazy.of(attempts),
    last: attempts.reduce((last, a) => (a.timestamp > last ? a.timestamp : last), ''),
    practiced: attempts.filter((a) => !a.preparationSupport && a.exercise !== 'introduction')
      .length,
  };
}

/** Attempts per session, with what the pages ask about every session at hand. */
export class SessionAttempts extends LazyMap<Attempt[], SessionEntry> {
  constructor(sessions: ReadonlyMap<string, SessionEntry>) {
    super(sessions, (entry) => entry.attempts.value);
  }
  entry(id: string) {
    return this.source.get(id);
  }
}

/**
 * Every recorded attempt, by word and by session (v0.17.7). A word's attempts are decoded from
 * their saved text when something asks for that word, so a page costs the words it shows, not the
 * years behind them. It is immutable; an answer makes a new history that shares all other words.
 */
export class AttemptHistory {
  readonly attemptsByWord: Map<string, Attempt[]>;
  readonly attemptsBySession: SessionAttempts;
  readonly metrics: Map<string, WordMetrics>;
  readonly marks: Map<string, Mark[]>;
  readonly skills: Map<string, ObservedSkills>;
  constructor(
    readonly words: ReadonlyMap<string, WordEntry>,
    readonly sessions: ReadonlyMap<string, SessionEntry>,
  ) {
    this.attemptsByWord = new LazyMap(words, (entry) => entry.attempts.value);
    this.attemptsBySession = new SessionAttempts(sessions);
    this.metrics = new LazyMap(words, (entry) => entry.metrics.value);
    this.marks = new LazyMap(words, (entry) => entry.marks.value);
    this.skills = new LazyMap(words, (entry) => entry.skills.value);
  }
  /** What preparation asks of a word, without decoding its attempts. */
  skillEvidence(id: string): SkillEvidence {
    const entry = this.words.get(id);
    if (!entry) return [];
    return {
      skills: entry.skills.value,
      get lastBecameDifficult() {
        return entry.metrics.value.lastBecameDifficult;
      },
    };
  }
  static of(attempts: Attempt[]) {
    return new AttemptHistory(
      new Map([...groupAttempts(attempts)].map(([id, group]) => [id, wordEntry(group)])),
      new Map(
        [...groupAttempts(attempts, 'sessionId')].map(([id, group]) => [id, sessionEntry(group)]),
      ),
    );
  }
  get size() {
    let size = 0;
    for (const { ids } of this.words.values()) size += count(ids);
    return size;
  }
  /** The attempt saved last; the first by ID among equal times, as a scan in order finds it. */
  latest() {
    let last = '';
    let found: SessionEntry[] = [];
    for (const entry of this.sessions.values())
      if (entry.last > last) [last, found] = [entry.last, [entry]];
      else if (entry.last === last) found.push(entry);
    return found
      .flatMap((entry) => entry.attempts.value)
      .filter((a) => a.timestamp === last)
      .sort(byId)[0] as Attempt | undefined;
  }
  /** The same history with these words' metrics replaced. */
  withMetrics(changed: ReadonlyMap<string, WordMetrics>) {
    if (!changed.size) return this;
    const words = new Map<string, WordEntry>();
    for (const [id, metrics] of changed) {
      const entry = this.words.get(id);
      if (entry) words.set(id, { ...entry, metrics: Lazy.of(metrics) });
    }
    return new AttemptHistory(LayeredMap.with(this.words, words), this.sessions);
  }
  /** The words that hold these attempts, without decoding any. */
  locate(ids: ReadonlySet<string>) {
    const found = new Set<string>();
    ids = new Set([...ids].map(indexId));
    if (ids.size <= 4) {
      const wanted = [...ids].map((id) => `,${id},`);
      for (const [word, entry] of this.words)
        if (wanted.some((id) => entry.ids.includes(id))) found.add(word);
    } else
      for (const [word, entry] of this.words)
        if (entry.ids.split(',').some((id) => ids.has(id))) found.add(word);
    return found;
  }
}
const count = (ids: string) => {
  let commas = 0;
  for (let at = ids.indexOf(','); at >= 0; at = ids.indexOf(',', at + 1)) commas++;
  return commas - 1;
};
export const emptyHistory = AttemptHistory.of([]);

/** The history after the attempts named by `ids` became `added` or were deleted. */
export function updateHistory(history: AttemptHistory, ids: Set<string>, added: Attempt[]) {
  const byWord = groupAttempts(added);
  const bySession = groupAttempts(added, 'sessionId');
  // An edited attempt normally stays with its word; anything else is looked up.
  const elsewhere = new Set(ids);
  for (const a of added)
    if (history.words.get(a.vocabularyId)?.ids.includes(`,${indexId(a.id)},`))
      elsewhere.delete(a.id);
  const affectedWords = new Set([
    ...byWord.keys(),
    ...(elsewhere.size ? history.locate(elsewhere) : []),
  ]);
  const affectedSessions = new Set(bySession.keys());
  const words = new Map<string, WordEntry | undefined>();
  const sessions = new Map<string, SessionEntry | undefined>();
  for (const id of affectedWords) {
    const before = history.words.get(id)?.attempts.value ?? [];
    for (const a of before) if (ids.has(a.id)) affectedSessions.add(a.sessionId);
    const group = before.filter((a) => !ids.has(a.id));
    group.push(...(byWord.get(id) ?? []));
    words.set(id, group.length ? wordEntry(group.sort(byId)) : undefined);
  }
  for (const id of affectedSessions) {
    const group = (history.sessions.get(id)?.attempts.value ?? []).filter((a) => !ids.has(a.id));
    group.push(...(bySession.get(id) ?? []));
    sessions.set(id, group.length ? sessionEntry(group.sort(byId)) : undefined);
  }
  return new AttemptHistory(
    LayeredMap.with(history.words, words),
    LayeredMap.with(history.sessions, sessions),
  );
}

const view = (db: KotobaDB): View<Attempt, AttemptHistory> => ({
  label: 'attempts-query',
  build: AttemptHistory.of,
  update: updateHistory,
  saved: {
    tables: [db.wordHistory, db.sessionHistory, db.derivedState],
    read: () => readSavedHistory(db),
    // A write that escaped the log, such as an older client's, shows as another count.
    valid: async (history) => (await db.attempts.count()) === history.size,
  },
});

/** Observes committed same-origin Dexie transactions, including other tabs. */
export const observeAttemptHistory = (
  db: KotobaDB,
  publish: (history: AttemptHistory, seq: number, from?: Held<AttemptHistory>) => void,
  fail: (error: unknown) => void,
) => observeTable<Attempt, AttemptHistory>(db.attempts, view(db), publish, fail);

/** The complete history as the current transaction sees it. */
export const historyInTransaction = (db: KotobaDB) =>
  heldInTransaction(db.attempts, { update: updateHistory }, () =>
    db.attempts.toArray().then(AttemptHistory.of),
  );

/** Attempts in any form a calculation accepts: a plain list, or the indexed history. */
export type Evidence = readonly Attempt[] | AttemptHistory;
