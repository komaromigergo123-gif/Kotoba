import { examplesByWord, wordsByPack } from '../domain/libraryIndex';
import type { Example, Pack, Word } from '../domain/models';
import type { AttemptHistory } from '../analytics/attemptHistory';
import { introducedIds } from '../guided/policy';
import type { PackLearning } from '../guided/models';

/**
 * The learner's own words and sentences for a design's Home (v0.18.0). Everything is real library
 * content the learner has already met: practiced lately, or introduced in the pack. Nothing is
 * invented, and a word not introduced yet is never shown.
 */
export const HOME_WORDS = 12;

export function recentWords(
  history: AttemptHistory,
  words: readonly Word[],
  { pack, journey, limit = HOME_WORDS }: { pack?: Pack; journey?: PackLearning; limit?: number },
): Word[] {
  const members = pack ? (wordsByPack(words).get(pack.id) ?? []) : words;
  const byId = new Map(members.filter((word) => !word.archived).map((word) => [word.id, word]));
  const found = new Map<string, Word>();
  // The latest sessions hold the latest words; no word's own history is read for this.
  const sessions = [...history.sessions.values()].sort((a, b) => b.last.localeCompare(a.last));
  for (const session of sessions) {
    if (found.size >= limit) break;
    for (const id of session.words) {
      const word = byId.get(id);
      if (word && found.size < limit) found.set(id, word);
    }
  }
  if (journey && found.size < limit)
    for (const id of introducedIds(journey)) {
      const word = byId.get(id);
      if (word && found.size < limit) found.set(id, word);
    }
  return [...found.values()];
}

export type Line = { id: string; japanese: string; translation: string; word: Word };
/** Example sentences of these words, one each: lines to reread, not a conversation. */
export function linesOf(words: readonly Word[], examples: readonly Example[]): Line[] {
  const byWord = examplesByWord(examples);
  return words.flatMap((word) => {
    const example = byWord.get(word.id)?.[0];
    return example
      ? [{ id: example.id, japanese: example.japanese, translation: example.translation, word }]
      : [];
  });
}
/** One or two characters that stand for a pack, from its own first word. */
export function packMark(members: readonly Word[]) {
  const written = members.find((word) => !word.archived)?.japanese ?? '';
  return (
    Array.from(written.replace(/[\s・〜～ー（）()]/g, ''))
      .slice(0, 2)
      .join('') || '言'
  );
}
