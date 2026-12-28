import { familiarityPolicySchema, type Settings } from '../domain/models';
import { z } from 'zod';
import type { Table } from 'dexie';
import type { ExerciseId } from '../domain/models';

/**
 * Introduction familiarity fast-track (v0.16.5, D39). Choosing Already familiar in a group's
 * introduction grants preparation credit for the exercises selected at the time. The credit
 * is self-reported: it is never an attempt, a correct answer, a skill streak or exam evidence, and
 * an exercise that does not apply to the word earns nothing (applicable-weight normalization).
 *
 * The credit is a portable `metadata` row per word and pack whose introduction granted it, so
 * every client keeps it verbatim. Earlier Already familiar ratings have no row and earn nothing
 * retroactively; undoing the rating removes the row.
 */
export const FAMILIARITY_CREDIT = [
  'ja-en-choice',
  'en-ja-choice',
  'matching',
  'sentence-choice',
] as const satisfies readonly ExerciseId[];
export const CREDIT_PREFIX = 'familiarity-credit:';
export const creditKey = (wordId: string, packId: string) =>
  CREDIT_PREFIX + JSON.stringify([wordId, packId]);

/** The IDs of words with familiarity credit. */
export function parseCredits(rows: readonly { key: string; value: string }[]) {
  const words = new Credits();
  for (const row of rows) {
    if (!row.key.startsWith(CREDIT_PREFIX)) continue;
    try {
      const parsed: unknown = JSON.parse(row.key.slice(CREDIT_PREFIX.length));
      if (!Array.isArray(parsed) || typeof parsed[0] !== 'string' || !parsed[0]) continue;
      const id = parsed[0];
      // The original timestamp-only grants are permanent and retain the original four tasks.
      const grant = row.value.startsWith('{')
        ? grantSchema.parse(JSON.parse(row.value))
        : { at: row.value, auto: [...FAMILIARITY_CREDIT], recheck: [] };
      words.add(id);
      words.grants.set(id, [...(words.grants.get(id) ?? []), grant]);
    } catch {
      // A malformed key grants nothing.
    }
  }
  return words;
}
type MetadataTable = Table<{ key: string; value: string }, string>;
/** Reads the credited word IDs; call inside a transaction that includes `metadata`. */
export async function readCredits(metadata: MetadataTable) {
  return parseCredits(await metadata.where('key').startsWith(CREDIT_PREFIX).toArray());
}
export const noCredits: ReadonlySet<string> = new Set();

export const defaultPolicy: NonNullable<Settings['familiarityPolicy']> = {
  auto: [...FAMILIARITY_CREDIT, 'word-building'],
  recheck: ['word-building'],
};
const grantSchema = familiarityPolicySchema.extend({ at: z.string().datetime() });
type Grant = z.infer<typeof grantSchema>;
class Credits extends Set<string> {
  grants = new Map<string, Grant[]>();
}
export type Credit = boolean | Grant[];
export function creditFor(credits: ReadonlySet<string> | undefined, id: string): Credit {
  return credits instanceof Credits ? (credits.grants.get(id) ?? false) : !!credits?.has(id);
}
