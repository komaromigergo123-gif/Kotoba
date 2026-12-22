import { db } from '../db/database';
import type { Example, Word } from '../domain/models';
import { currentExamContents } from '../progression/policy';

/**
 * Whether saving this word or sentence would outdate a current official exam result of an affected
 * pack: accepted answers are part of the exam content (F03, A29).
 */
export async function outdatesCurrentExam({ word, example }: { word?: Word; example?: Example }) {
  if (!word && !example) return false;
  const [words, examples, sessions] = await Promise.all([
    db.words.toArray(),
    db.examples.toArray(),
    db.sessions.toArray(),
  ]);
  const owner = words.find((item) => item.id === (word?.id ?? example?.targetVocabularyId));
  const nextWords = word ? words.map((item) => (item.id === word.id ? word : item)) : words;
  const nextExamples = example
    ? examples.map((item) => (item.id === example.id ? example : item))
    : examples;
  return (owner?.packIds ?? []).some((packId) => {
    const members = (list: Word[]) =>
      list.filter((item) => !item.archived && item.packIds.includes(packId));
    return sessions.some(
      (exam) =>
        exam.officialExam?.packId === packId &&
        exam.status !== 'active' &&
        currentExamContents(exam.officialExam.contents, members(words), examples) &&
        !currentExamContents(exam.officialExam.contents, members(nextWords), nextExamples),
    );
  });
}
