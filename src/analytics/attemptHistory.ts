import type { KotobaDB } from '../db/database';
import type { Attempt } from '../domain/models';
import { byId, mergeRows, observeTable } from '../db/tableObserver';
import { timed } from '../app/startup';
import { groupAttempts, wordMetrics } from './metrics';

const groupHistory = (attempts: Attempt[]) => {
  const attemptsByWord = groupAttempts(attempts);
  return {
    attempts,
    attemptsByWord,
    attemptsBySession: groupAttempts(attempts, 'sessionId'),
    metrics: new Map([...attemptsByWord].map(([id, group]) => [id, wordMetrics(group)])),
  };
};
export const emptyHistory = groupHistory([]);
export type AttemptHistory = ReturnType<typeof groupHistory>;

function updateGroups(
  groups: Map<string, Attempt[]>,
  key: 'vocabularyId' | 'sessionId',
  removed: Attempt[],
  added: Attempt[],
  changedIds: Set<string>,
) {
  const affected = new Set(removed.map((row) => row[key]));
  const additions = groupAttempts(added, key);
  for (const id of additions.keys()) affected.add(id);
  const next = new Map(groups);
  for (const id of affected) {
    const group = (groups.get(id) ?? []).filter(({ id }) => !changedIds.has(id));
    group.push(...(additions.get(id) ?? []));
    if (group.length) next.set(id, group.sort(byId));
    else next.delete(id);
  }
  return { next, affected };
}

function updateHistory(history: AttemptHistory, ids: Set<string>, added: Attempt[]) {
  const { rows: attempts, removed } = mergeRows(history.attempts, ids, added);
  const words = updateGroups(history.attemptsByWord, 'vocabularyId', removed, added, ids);
  const sessions = updateGroups(history.attemptsBySession, 'sessionId', removed, added, ids);
  const metrics = new Map(history.metrics);
  for (const id of words.affected) {
    const group = words.next.get(id);
    if (group) metrics.set(id, wordMetrics(group));
    else metrics.delete(id);
  }
  return { attempts, attemptsByWord: words.next, attemptsBySession: sessions.next, metrics };
}

/** Observes committed same-origin Dexie transactions, including other tabs. */
export const observeAttemptHistory = (
  db: KotobaDB,
  publish: (history: AttemptHistory) => void,
  fail: (error: unknown) => void,
) =>
  observeTable<Attempt, AttemptHistory>(
    db.attempts,
    {
      label: 'attempts-query',
      build: (rows) => timed('analytics', () => groupHistory(rows)),
      update: updateHistory,
    },
    publish,
    fail,
  );
