import type { Table } from 'dexie';
import { skillSchema, type Skill } from '../domain/models';

/**
 * Difficulty reasons the learner dismissed (v0.17.3, D49): only offered for a reason that no
 * exercise can clear any more. A dismissal is not a recovery: nothing is recorded as an answer, the
 * attempts stay, and every other reason and manual mark is untouched. It sets that one skill aside
 * as it stood at that moment, so later answers can still make it difficult again.
 *
 * It is a portable `metadata` row per word and skill whose value is the time, because every client
 * version, backup and synchronization keeps metadata rows verbatim.
 */
export const DISMISSAL_PREFIX = 'difficulty-dismissed:';
export const dismissalKey = (wordId: string, skill: Skill) =>
  DISMISSAL_PREFIX + JSON.stringify([wordId, skill]);

export type WordDismissals = ReadonlyMap<Skill, string>;
export type Dismissals = ReadonlyMap<string, WordDismissals>;
export const noDismissals: Dismissals = new Map();

export function parseDismissals(rows: readonly { key: string; value: string }[]): Dismissals {
  const words = new Map<string, Map<Skill, string>>();
  for (const { key, value } of rows) {
    if (!key.startsWith(DISMISSAL_PREFIX) || Number.isNaN(Date.parse(value))) continue;
    try {
      const parsed: unknown = JSON.parse(key.slice(DISMISSAL_PREFIX.length));
      if (!Array.isArray(parsed) || parsed.length !== 2 || typeof parsed[0] !== 'string') continue;
      const skill = skillSchema.safeParse(parsed[1]);
      if (!skill.success) continue;
      words.set(parsed[0], (words.get(parsed[0]) ?? new Map()).set(skill.data, value));
    } catch {
      // A malformed key dismisses nothing.
    }
  }
  return words;
}

/** The dismissals already made at a moment, for results that describe that moment. */
export const dismissedBy = (dismissals: WordDismissals | undefined, time: string) =>
  dismissals && new Map([...dismissals].filter(([, at]) => at <= time));

type MetadataTable = Table<{ key: string; value: string }, string>;
/** Reads the dismissals; call inside a transaction that includes `metadata`. */
export async function readDismissals(metadata: MetadataTable) {
  return parseDismissals(await metadata.where('key').startsWith(DISMISSAL_PREFIX).toArray());
}
/** Removes the rows of deleted words; call inside their transaction. */
export async function forgetDismissals(metadata: MetadataTable, wordIds: ReadonlySet<string>) {
  await metadata
    .where('key')
    .startsWith(DISMISSAL_PREFIX)
    .filter((row) => [...parseDismissals([row]).keys()].some((id) => wordIds.has(id)))
    .delete();
}
