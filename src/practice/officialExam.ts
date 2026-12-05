import type { ExerciseId, Question, Word } from '../domain/models';
import { OFFICIAL_EXAM_MIX } from '../progression/policy';
import { shuffle, type Random } from './random';

/** Maximize filled quota slots by moving flexible words to other eligible types. */
export function planOfficialExam(
  words: Word[],
  eligible: Map<string, ExerciseId[]>,
  rng: Random,
  generate: (word: Word, exercise: ExerciseId) => Question,
) {
  const allocations = OFFICIAL_EXAM_MIX.map(([exercise, weight]) => ({
    exercise,
    weight,
    quota: Math.floor((words.length * weight) / 100),
    remainder: (words.length * weight) % 100,
    words: new Set<Word>(),
  }));
  const remaining = words.length - allocations.reduce((sum, type) => sum + type.quota, 0);
  for (const type of [...allocations].sort((a, b) => b.remainder - a.remainder).slice(0, remaining))
    type.quota++;

  const builds = new Map<string, Question>();
  const candidates = shuffle(words, rng).map((word) => {
    const exercises = new Set(eligible.get(word.id));
    if (exercises.has('word-building')) {
      const question = generate(word, 'word-building');
      if (question.equivalents?.length) exercises.delete('word-building');
      else builds.set(word.id, question);
    }
    return { word, exercises, types: [] as typeof allocations };
  });
  const constrained = [...allocations].sort(
    (a, b) =>
      candidates.filter((candidate) => candidate.exercises.has(a.exercise)).length -
      candidates.filter((candidate) => candidate.exercises.has(b.exercise)).length,
  );
  for (const candidate of candidates)
    candidate.types = constrained.filter(({ exercise }) => candidate.exercises.has(exercise));
  const byWord = new Map(candidates.map((candidate) => [candidate.word, candidate]));
  function assign(candidate: (typeof candidates)[number], seen: Set<ExerciseId>): boolean {
    for (const type of candidate.types) {
      if (!type.quota || seen.has(type.exercise)) continue;
      seen.add(type.exercise);
      if (type.words.size < type.quota) {
        type.words.add(candidate.word);
        return true;
      }
      for (const occupant of type.words) {
        if (!assign(byWord.get(occupant)!, seen)) continue;
        type.words.delete(occupant);
        type.words.add(candidate.word);
        return true;
      }
    }
    return false;
  }
  const overflow = candidates
    .sort((a, b) => a.types.length - b.types.length)
    .filter((candidate) => !assign(candidate, new Set()));
  for (const { word, types } of overflow) {
    const chosen = [...types].sort(
      (a, b) => (a.words.size + 1) / a.weight - (b.words.size + 1) / b.weight,
    )[0];
    if (!chosen) throw new Error('A pack word has no eligible exam question.');
    chosen.words.add(word);
  }

  const batches = allocations.map(({ exercise, words }) => ({
    exercise,
    questions: shuffle([...words], rng).map((word) =>
      builds.get(word.id) && exercise === 'word-building'
        ? builds.get(word.id)!
        : generate(word, exercise),
    ),
  }));
  const majority = batches.find((batch) => batch.questions.length > Math.ceil(words.length / 2));
  if (majority) {
    // Spread unavoidable same-type runs between the other questions.
    const others = shuffle(
      batches.filter((batch) => batch !== majority).flatMap((batch) => batch.questions),
      rng,
    );
    const gaps = others.length + 1;
    const run = Math.floor(majority.questions.length / gaps);
    const extras = new Set(
      shuffle(
        Array.from({ length: gaps }, (_, i) => i),
        rng,
      ).slice(0, majority.questions.length % gaps),
    );
    let offset = 0;
    return Array.from({ length: gaps }, (_, i) => {
      const length = run + Number(extras.has(i));
      const segment = majority.questions.slice(offset, offset + length);
      offset += length;
      if (others[i]) segment.push(others[i]);
      return segment;
    }).flat();
  }
  const questions: Question[] = [];
  let previous: ExerciseId | undefined;
  while (questions.length < words.length) {
    const available = shuffle(
      batches.filter((batch) => batch.questions.length),
      rng,
    );
    const alternatives = available.filter((batch) => batch.exercise !== previous);
    const next = (alternatives.length ? alternatives : available).sort(
      (a, b) => b.questions.length - a.questions.length,
    )[0];
    questions.push(next.questions.pop()!);
    previous = next.exercise;
  }
  return questions;
}
