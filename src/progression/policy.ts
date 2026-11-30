import { independent, type Attempt, type Config, type Session, type Word } from '../domain/models';
import { dimension, groupAttempts } from '../analytics/metrics';
import { assessmentPreset } from '../practice/assessmentPolicy';

/** Four durable milestones, with no clock, decay, or self-rating credit. */
export function preparation(attempts: Attempt[]) {
  const checked = attempts.filter(independent);
  const meaning = checked.some((a) => dimension(a) === 'meaning');
  const production = checked.some((a) => dimension(a) === 'production');
  const recall = checked.filter((a) => ['meaning', 'production'].includes(dimension(a)));
  const repeated = new Set(recall.map((a) => a.sessionId)).size >= 2;
  return {
    percent:
      25 * (Number(checked.length > 0) + Number(meaning) + Number(production) + Number(repeated)),
    meaning,
    production,
    repeated,
    selfAssessed: attempts.filter((a) => a.result === 'self-assessed').length,
  };
}
export function packPreparation(words: Word[], attempts: Attempt[]) {
  const grouped = groupAttempts(attempts);
  const entries = words.map((word) => ({ word, ...preparation(grouped.get(word.id) ?? []) }));
  return {
    entries,
    percent: entries.length
      ? entries.reduce((sum, entry) => sum + entry.percent, 0) / entries.length
      : 0,
    ready: entries.filter((entry) => entry.percent === 100).length,
  };
}
export function preparationConfig(
  base: Config,
  packId: string,
  words: Word[],
  attempts: Attempt[],
): Config {
  const entries = packPreparation(words, attempts).entries.filter((entry) => entry.percent < 100);
  entries.sort(
    (a, b) =>
      Number(!!b.word.manuallyDifficult) - Number(!!a.word.manuallyDifficult) ||
      a.percent - b.percent,
  );
  const targets = entries.slice(0, 20);
  return {
    ...base,
    packIds: [packId],
    wordIds: targets.map((entry) => entry.word.id),
    count: Math.max(1, targets.length),
    unlimited: false,
    mode: 'practice',
    adaptive: false,
    retrieval: 'typed',
    readingDisplay: 'hidden',
    furigana: false,
    exercises: ['ja-en-type', 'en-ja-type'],
    selection: 'mixed',
    weakSkill: undefined,
    preferredExercises: Object.fromEntries(
      targets.map((entry) => [entry.word.id, !entry.meaning ? 'ja-en-type' : 'en-ja-type']),
    ),
    maxRetries: 1,
  };
}
/** Fingerprint the complete authored word content, independent of membership order. */
export function packContents(words: Word[]) {
  return JSON.stringify(
    [...words]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((word) => [
        word.id,
        word.japanese,
        word.reading,
        word.readings,
        word.meanings,
        word.acceptedJapanese,
      ]),
  );
}
export function finalExamConfig(base: Config, packId: string, words: Word[]): Config {
  return {
    ...assessmentPreset(base, 'balanced'),
    packIds: [packId],
    wordIds: words.map((w) => w.id),
    count: words.length,
    exercises: ['ja-en-type', 'en-ja-type'],
    retrieval: 'typed',
    preferredExercises: undefined,
    weakSkill: undefined,
    selection: 'random',
  };
}
export function examResult(session: Session, attempts: Attempt[]) {
  const answers = new Map(
    attempts
      .filter((a) => a.sessionId === session.id)
      .map((a) => [a.questionId + '/' + a.vocabularyId, a]),
  );
  let correct = 0,
    incorrect = 0,
    unanswered = 0;
  for (const question of session.questions)
    for (const word of question.targets) {
      const answer = answers.get(question.id + '/' + word.id);
      if (!answer || answer.result === 'skipped' || answer.result === 'revealed') unanswered++;
      else if (independent(answer)) correct++;
      else incorrect++;
    }
  const total = correct + incorrect + unanswered;
  const score = total ? (correct * 100) / total : 0;
  const grade =
    score >= 95
      ? 'S'
      : score >= 90
        ? 'A'
        : score >= 80
          ? 'B'
          : score >= 70
            ? 'C'
            : score >= 60
              ? 'D'
              : 'F';
  return {
    correct,
    incorrect,
    unanswered,
    score,
    grade,
    complete: total > 0 && unanswered === 0 && session.status === 'completed',
  };
}
