import type { Word } from '../domain/models';
import type { Table } from 'dexie';

/**
 * Pack-specific exclusion from practice (v0.16.5, D38). Excluding removes the pack membership,
 * so every pack surface (introductions, practice, matching partners, exams, counts, unlocks)
 * drops the word through the membership it already checks, and an older client sees the same
 * pack. A portable `metadata` row per pack and word remembers the exclusion so it can be found
 * and restored; every client keeps metadata rows verbatim, so no client can lose the record.
 * Vocabulary, sentences, attempts and sessions are never changed by an exclusion.
 */
export const EXCLUSION_PREFIX = 'pack-exclusion:';
export interface Exclusion {
  packId: string;
  wordId: string;
  excludedAt: string;
}
export const exclusionKey = (packId: string, wordId: string) =>
  EXCLUSION_PREFIX + JSON.stringify([packId, wordId]);

export function parseExclusions(rows: readonly { key: string; value: string }[]): Exclusion[] {
  return rows.flatMap((row) => {
    if (!row.key.startsWith(EXCLUSION_PREFIX)) return [];
    try {
      const parsed: unknown = JSON.parse(row.key.slice(EXCLUSION_PREFIX.length));
      if (
        Array.isArray(parsed) &&
        parsed.length === 2 &&
        parsed.every((part) => typeof part === 'string' && part)
      )
        return [
          { packId: parsed[0] as string, wordId: parsed[1] as string, excludedAt: row.value },
        ];
    } catch {
      // A malformed key is not an exclusion.
    }
    return [];
  });
}

/**
 * Exclusions that are in effect: the word and pack exist and the word is not (again) a member.
 * A row made obsolete by re-adding the pack elsewhere (for example on an older client) is
 * ignored, because the membership is the effective state.
 */
export function activeExclusions(
  exclusions: readonly Exclusion[],
  words: readonly Pick<Word, 'id' | 'packIds'>[],
  packIds: ReadonlySet<string>,
) {
  const byId = new Map(words.map((word) => [word.id, word]));
  return exclusions.filter(
    (row) => packIds.has(row.packId) && !byId.get(row.wordId)?.packIds.includes(row.packId),
  );
}

/**
 * Words that have no remaining membership because every pack they belonged to excluded them.
 * Library-wide practice leaves them out like their packs do; a word that never had a pack, or
 * keeps another membership, stays eligible.
 */
export function excludedEverywhere(
  exclusions: readonly Exclusion[],
  words: readonly Pick<Word, 'id' | 'packIds'>[],
) {
  const excluded = new Set(exclusions.map((row) => row.wordId));
  return new Set(words.filter((w) => !w.packIds.length && excluded.has(w.id)).map((w) => w.id));
}

/** The library for library-wide practice: without archived and fully excluded words. */
export function practiceLibrary<T extends Pick<Word, 'id' | 'packIds' | 'archived'>>(
  words: readonly T[],
  exclusions: readonly Exclusion[],
) {
  const excluded = excludedEverywhere(exclusions, words);
  return excluded.size ? words.filter((word) => !excluded.has(word.id)) : [...words];
}

type MetadataTable = Table<{ key: string; value: string }, string>;
/** Reads the exclusion rows; call inside a transaction that includes `metadata`. */
export async function readExclusions(metadata: MetadataTable) {
  return parseExclusions(await metadata.where('key').startsWith(EXCLUSION_PREFIX).toArray());
}
/** Removes the rows that refer to deleted words or packs; call inside their transaction. */
export async function forgetExclusions(
  metadata: MetadataTable,
  match: (row: Exclusion) => boolean,
) {
  const rows = (await readExclusions(metadata)).filter(match);
  if (rows.length) await metadata.bulkDelete(rows.map((r) => exclusionKey(r.packId, r.wordId)));
}
