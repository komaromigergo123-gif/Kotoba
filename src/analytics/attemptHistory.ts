import Dexie, { RangeSet, type ObservabilitySet } from 'dexie';
import type { KotobaDB } from '../db/database';
import type { Attempt } from '../domain/models';
import { timed } from '../app/startup';
import { groupAttempts, wordMetrics } from './metrics';

const byId = (a: Attempt, b: Attempt) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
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
  const removed: Attempt[] = [];
  const attempts: Attempt[] = [];
  const replacements = added.sort(byId);
  let offset = 0;
  // Preserve IndexedDB primary-key order, including ties in evidence timestamps.
  for (const row of history.attempts) {
    while (offset < replacements.length && byId(replacements[offset], row) <= 0)
      attempts.push(replacements[offset++]);
    if (ids.has(row.id)) removed.push(row);
    else attempts.push(row);
  }
  attempts.push(...replacements.slice(offset));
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

const maxIncrementalKeys = 128;

/** Observes committed same-origin Dexie transactions, including other tabs. */
export function observeAttemptHistory(
  db: KotobaDB,
  publish: (history: AttemptHistory) => void,
  fail: (error: unknown) => void,
) {
  const prefix = `idb://${db.name}/attempts/`;
  let current: AttemptHistory | undefined;
  let pending: Set<string> | undefined = new Set(); // undefined requests a full rebuild
  let running = false;
  let stopped = false;
  async function refresh() {
    if (running || stopped || !db.isOpen()) return;
    running = true;
    try {
      while (!stopped) {
        const ids = pending;
        pending = new Set();
        if (!ids || !current) {
          const rows = await timed('attempts-query', () => db.attempts.toArray());
          current = timed('analytics', () => groupHistory(rows));
        } else if (ids.size) {
          const added = (await db.attempts.bulkGet([...ids])).filter((row) => row !== undefined);
          current = updateHistory(current, ids, added);
        }
        if (pending?.size === 0) {
          if (!stopped) publish(current);
          break;
        }
      }
    } catch (error) {
      pending = undefined;
      if (!stopped && db.isOpen()) fail(error);
    } finally {
      running = false;
    }
  }
  const rebuild = () => {
    pending = undefined;
    // The database's ready listener must return before using its ordinary table API.
    queueMicrotask(() => void refresh());
  };
  const changed = (parts: ObservabilitySet) => {
    const affected = Object.keys(parts).filter((key) => key.startsWith(prefix));
    if (!affected.length) return;
    const primary = parts[prefix];
    const deleted = parts[`${prefix}:dels`];
    if (!primary && !deleted) return rebuild();
    for (const tree of [primary, deleted]) {
      if (!tree || !pending) continue;
      for (const { from, to } of RangeSet(tree)) {
        if (typeof from !== 'string' || from !== to || pending.size >= maxIncrementalKeys)
          return rebuild();
        pending.add(from);
      }
    }
    void refresh();
  };
  Dexie.on.storagemutated.subscribe(changed);
  db.on('ready', rebuild, true);
  return () => {
    stopped = true;
    db.on.ready.unsubscribe(rebuild);
    Dexie.on.storagemutated.unsubscribe(changed);
  };
}
