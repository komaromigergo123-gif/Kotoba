import {
  english,
  independent,
  japanese,
  type Attempt,
  type Config,
  type Example,
  type ExerciseId,
  type Word,
} from '../domain/models';
import { exercises, registry } from '../practice/exercises';

export const packExercises = exercises.filter((e) => e.id !== 'introduction').map((e) => e.id);

export function packExerciseEligibility(pool: Word[], acceptKana: boolean) {
  const written = new Map<string, Word[]>();
  const byMeaning = new Map<string, Word[]>();
  const add = (index: Map<string, Word[]>, key: string, word: Word) => {
    const list = index.get(key);
    if (list) list.push(word);
    else index.set(key, [word]);
  };
  for (const word of pool) {
    add(written, japanese(word.japanese), word);
    for (const meaning of new Set(word.meanings.map(english))) add(byMeaning, meaning, word);
  }
  return (id: ExerciseId, word: Word, examples: Example[]) => {
    if (!registry[id].eligible(word, pool, examples)) return false;
    if (id === 'sentence-choice')
      return examples.some(
        (example) =>
          registry[id].eligible(word, pool, [example]) &&
          example.distractors?.some(
            (choice) =>
              !example.segments.some(
                (segment) =>
                  segment.blank &&
                  segment.acceptedAnswers.some(
                    (answer) => japanese(choice, acceptKana) === japanese(answer, acceptKana),
                  ),
              ),
          ),
      );
    // Identical prompts with conflicting expected answers cannot reliably check the target.
    const form = japanese(word.japanese);
    if (['matching', 'ja-en-choice', 'ja-en-type', 'reading'].includes(id))
      return !written
        .get(form)
        ?.some(
          (other) =>
            other.id !== word.id &&
            (id === 'reading'
              ? ![word.reading, ...word.readings].some((reading) =>
                  [other.reading, ...other.readings].some(
                    (candidate) => japanese(candidate, true) === japanese(reading, true),
                  ),
                )
              : !word.meanings.some((meaning) =>
                  other.meanings.some((candidate) => english(candidate) === english(meaning)),
                )),
        );
    if (id === 'en-ja-choice' || id === 'en-ja-type')
      return !byMeaning
        .get(english(word.meanings[0]))
        ?.some((other) => other.id !== word.id && japanese(other.japanese) !== form);
    return true;
  };
}

export function skillProgress(attempts: Attempt[]) {
  const observations = new Set<string>();
  const completed = new Set<ExerciseId>();
  for (const a of [...attempts].sort((a, b) => a.timestamp.localeCompare(b.timestamp))) {
    if (
      a.phase === 'corrective' ||
      a.phase === 'followup' ||
      a.phase === 'introduction' ||
      a.exercise === 'introduction' ||
      a.preparationSupport ||
      (a.exercise === 'mental' && (a.recallDirection ?? 'meaning') !== 'meaning')
    )
      continue;
    const key = JSON.stringify([a.sessionId, a.exercise]);
    if (observations.has(key)) continue;
    observations.add(key);
    if (
      a.exercise === 'mental'
        ? a.assessment === 'knew' &&
          a.readingAssisted === false &&
          !a.audioAssisted &&
          !a.hint &&
          !a.equivalent &&
          a.known === undefined &&
          (a.result === 'self-assessed' || a.result === 'revealed')
        : independent(a)
    )
      completed.add(a.exercise);
  }
  return completed;
}

export function preparationSkills(
  word: Word,
  attempts: Attempt[],
  examples: Example[],
  eligible: ReturnType<typeof packExerciseEligibility>,
) {
  const applicable = packExercises.filter((id) => eligible(id, word, examples));
  const complete = skillProgress(attempts);
  const remaining = applicable.filter((id) => !complete.has(id));
  return {
    remaining,
    percent: applicable.length
      ? ((applicable.length - remaining.length) / applicable.length) * 100
      : 100,
  };
}

export function isPackPractice(config: Config) {
  return (
    config.packActivity === 'preparation' ||
    config.packActivity === 'practice' ||
    config.packActivity === 'difficult'
  );
}
