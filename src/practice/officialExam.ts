import type { ExamState, ExerciseId, Question, Word } from '../domain/models';
import { OFFICIAL_EXAM_SECTIONS } from '../progression/policy';
import { shuffle, type Random } from './random';

type Category = (typeof OFFICIAL_EXAM_SECTIONS)[number];

/**
 * Assign every word to one eligible exam category as evenly as eligibility allows (D14).
 *
 * The result minimizes the sum of squared category sizes, which is the closest feasible balance:
 * 76 fully eligible words give 19 per category, and a category that few words can enter keeps all
 * of them while the rest share the remainder. Words start in their least-filled eligible category
 * (in random order); then, while some category holds at least two more words than another that it
 * can reach through a chain of eligible moves, one word moves along each link of that chain. Each
 * move strictly lowers the sum of squares, and a balance without such a chain is optimal for this
 * convex assignment, so no greedy choice can block the balanced result.
 */
export function balanceExamCategories(
  words: Word[],
  eligible: (word: Word) => ReadonlySet<Category>,
  rng: Random,
) {
  const members = new Map<Category, Word[]>(OFFICIAL_EXAM_SECTIONS.map((c) => [c, []]));
  const size = (category: Category) => members.get(category)!.length;
  for (const word of shuffle(words, rng)) {
    const options = shuffle(
      OFFICIAL_EXAM_SECTIONS.filter((c) => eligible(word).has(c)),
      rng,
    );
    if (!options.length) throw new Error('A pack word has no eligible exam question.');
    const smallest = options.reduce((best, c) => (size(c) < size(best) ? c : best));
    members.get(smallest)!.push(word);
  }
  for (;;) {
    // Breadth-first search from each larger category towards a category two or more smaller.
    let moved = false;
    for (const from of shuffle([...OFFICIAL_EXAM_SECTIONS], rng)) {
      const previous = new Map<Category, { category: Category; word: Word }>();
      const queue: Category[] = [from];
      let target: Category | undefined;
      while (queue.length && !target) {
        const current = queue.shift()!;
        search: for (const word of shuffle(members.get(current)!, rng))
          for (const next of OFFICIAL_EXAM_SECTIONS) {
            if (next === from || previous.has(next) || !eligible(word).has(next)) continue;
            previous.set(next, { category: current, word });
            if (size(next) + 2 <= size(from)) {
              target = next;
              break search;
            }
            queue.push(next);
          }
      }
      if (!target) continue;
      for (let at = target; at !== from;) {
        const { category, word } = previous.get(at)!;
        const source = members.get(category)!;
        source.splice(source.indexOf(word), 1);
        members.get(at)!.push(word);
        at = category;
      }
      moved = true;
      break;
    }
    if (!moved) return members;
  }
}

/** The consecutive sections of a sectioned exam, from its ordered questions. */
export function examSections(questions: Question[]): ExamState['sections'] {
  const sections: ExamState['sections'] = [];
  for (const question of questions) {
    const last = sections.at(-1);
    if (last?.exercise === question.exercise) last.count++;
    else sections.push({ exercise: question.exercise, count: 1 });
  }
  return sections;
}

/**
 * One scored question per word, balanced across the four official categories and ordered as
 * consecutive sections (Meaning recall, Word building, Kanji reading, Sentence completion) with
 * the questions of each section in random order. Empty sections are left out.
 */
export function planOfficialExam(
  words: Word[],
  eligible: Map<string, ExerciseId[]>,
  rng: Random,
  generate: (word: Word, exercise: ExerciseId) => Question,
) {
  const builds = new Map<string, Question>();
  const allowed = new Map(
    words.map((word) => {
      const exercises = new Set(
        (eligible.get(word.id) ?? []).filter((id): id is Category =>
          (OFFICIAL_EXAM_SECTIONS as readonly ExerciseId[]).includes(id),
        ),
      );
      // A tile set that can also build another valid answer would be ambiguous.
      if (exercises.has('word-building')) {
        const question = generate(word, 'word-building');
        if (question.equivalents?.length) exercises.delete('word-building');
        else builds.set(word.id, question);
      }
      return [word.id, exercises as ReadonlySet<Category>];
    }),
  );
  const members = balanceExamCategories(words, (word) => allowed.get(word.id)!, rng);
  return OFFICIAL_EXAM_SECTIONS.flatMap((exercise) =>
    shuffle(members.get(exercise)!, rng).map((word) =>
      exercise === 'word-building' && builds.has(word.id)
        ? builds.get(word.id)!
        : generate(word, exercise),
    ),
  );
}
