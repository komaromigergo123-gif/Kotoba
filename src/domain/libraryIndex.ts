import type { Example, Word } from './models';

/**
 * Lookups over the whole library that many parts of one page share (v0.18.0, issue #27 phase 4):
 * each list is walked once instead of once per pack card. Only for the lists the page holds,
 * which are never modified: a change makes a new list.
 */
function once<Row extends object, Key>(keys: (row: Row) => Iterable<Key>) {
  const known = new WeakMap<readonly Row[], ReadonlyMap<Key, Row[]>>();
  return (rows: readonly Row[]) => {
    let index = known.get(rows);
    if (!index) {
      const next = new Map<Key, Row[]>();
      for (const row of rows)
        for (const key of keys(row)) {
          const list = next.get(key);
          if (list) list.push(row);
          else next.set(key, [row]);
        }
      known.set(rows, (index = next));
    }
    return index;
  };
}
/** Every word of each pack, archived ones included, in library order. */
export const wordsByPack = once((word: Word) => new Set(word.packIds));
/** The sentences written for each word. */
export const examplesByWord = once((example: Example) =>
  example.targetVocabularyId ? [example.targetVocabularyId] : [],
);
