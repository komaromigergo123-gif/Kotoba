import { useMemo } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/database';
import type { Question, Word } from '../domain/models';
import { exampleFor, testedSense } from './wordExample';

/**
 * The question as shown: one saved without an example (v0.17.5 left out every example that was
 * not certain) gets the word's current one. Only presentation; the saved question is unchanged.
 */
export function useShownQuestion(question: Question, word: Word = question.targets[0]): Question {
  const missing = !question.example && question.exercise !== 'matching' && !!word;
  const example = useLiveQuery(
    async () =>
      missing
        ? exampleFor(
            word,
            await db.examples.where('vocabularyIds').equals(word.id).toArray(),
            testedSense(question, word),
          )
        : undefined,
    [question.id, word?.id, missing],
  );
  return useMemo(
    () => (missing && example ? { ...question, example } : question),
    [question, missing, example],
  );
}
