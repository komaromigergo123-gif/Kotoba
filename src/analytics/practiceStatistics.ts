import type { ExerciseId } from '../domain/models';
import type { Mark } from './attemptHistory';

const empty = () => ({
  total: 0,
  objectiveTotal: 0,
  correct: 0,
  accuracy: null as number | null,
  self: { total: 0, known: 0, partial: 0, unknown: 0 },
});
export type PracticeSummary = ReturnType<typeof empty>;
export const noAnswers: Readonly<PracticeSummary> = empty();

function add(summary: PracticeSummary, mark: Mark) {
  summary.total++;
  if (mark.checked) summary.objectiveTotal++;
  if (mark.correct) summary.correct++;
  if (!mark.assessment) return;
  summary.self.total++;
  if (mark.assessment === 'knew') summary.self.known++;
  else if (mark.assessment === 'partial') summary.self.partial++;
  else summary.self.unknown++;
}

/**
 * What Statistics shows of these words' practice since a local day (v0.17.7): the figures
 * `summarize` gives for the same attempts, counted from their saved marks. Isolated
 * difficult-word practice is study, not evidence (D10).
 */
export function practiceStatistics(
  marks: ReadonlyMap<string, readonly Mark[]>,
  words: Iterable<string>,
  since: string,
) {
  const total = empty();
  const exercises = new Map<ExerciseId, PracticeSummary>();
  // Local midnight as a time, so a long history needs no date per answer.
  const from = since ? new Date(`${since}T00:00:00`).getTime() : -Infinity;
  let practiced = 0;
  for (const id of words) {
    let counted = false;
    for (const mark of marks.get(id) ?? []) {
      if (!mark.practiced || mark.isolated || mark.at < from) continue;
      counted = true;
      let own = exercises.get(mark.exercise);
      if (!own) exercises.set(mark.exercise, (own = empty()));
      add(own, mark);
      add(total, mark);
    }
    if (counted) practiced++;
  }
  for (const summary of [total, ...exercises.values()])
    if (summary.objectiveTotal) summary.accuracy = summary.correct / summary.objectiveTotal;
  return { total, words: practiced, exercises };
}
