import {
  independent,
  manuallyAccepted,
  type Attempt,
  type Config,
  type Example,
  type Session,
  type Word,
} from '../domain/models';
import { effectiveDifficulty, groupAttempts, wordMetrics } from '../analytics/metrics';
import { assessmentPreset } from '../practice/assessmentPolicy';

import { weightedPreparation } from './weights';
import { packExercises, preparationSkills, packExerciseEligibility } from './skills';

export function packPreparation(
  words: Word[],
  attempts: Attempt[],
  examples: Example[] = [],
  activity?: string | { sessionIds: ReadonlySet<string>; through?: string },
) {
  const grouped = groupAttempts(attempts);
  const authored = new Map<string, Example[]>();
  for (const example of examples) {
    const id = example.targetVocabularyId;
    if (!id) continue;
    const entries = authored.get(id) ?? [];
    entries.push(example);
    authored.set(id, entries);
  }
  const eligible = packExerciseEligibility(words, false);
  const entries = words.map((word) => {
    const evidence = grouped.get(word.id) ?? [];
    const examples = authored.get(word.id) ?? [];
    const progress = preparationSkills(word, evidence, examples, eligible);
    return { word, ...progress };
  });
  const inActivity = (a: Attempt) =>
    typeof activity === 'string'
      ? a.sessionId === activity
      : !!activity?.sessionIds.has(a.sessionId);
  const through = typeof activity === 'string' ? undefined : activity?.through;
  const byId = activity ? new Map(entries.map((entry) => [entry.word.id, entry])) : undefined;
  const practiced = new Set(
    activity
      ? attempts
          .filter((a) => inActivity(a) && !a.preparationSupport && a.exercise !== 'introduction')
          .sort((a, b) => a.timestamp.localeCompare(b.timestamp) || a.id.localeCompare(b.id))
          .map((a) => a.vocabularyId)
      : [],
  );
  const wordProgress = [...practiced].flatMap((id) => {
    const entry = byId?.get(id);
    if (!entry || !entry.applicable) return [];
    const wordExamples = authored.get(id) ?? [];
    const evidence = grouped.get(id) ?? [];
    // Keep the gain attached to the completed activity even when the current total has grown.
    const atCompletion = through
      ? evidence.filter((a) => inActivity(a) || a.timestamp <= through)
      : evidence;
    const before = preparationSkills(
      entry.word,
      atCompletion.filter((a) => !inActivity(a)),
      wordExamples,
      eligible,
    );
    const after = through
      ? preparationSkills(entry.word, atCompletion, wordExamples, eligible)
      : entry;
    return [
      {
        word: entry.word,
        percent: entry.percent,
        change: after.percent - before.percent,
      },
    ];
  });
  return {
    entries,
    wordProgress,
    sessionGain: entries.length
      ? wordProgress.reduce((sum, entry) => sum + entry.change, 0) / entries.length
      : 0,
    percent: entries.length
      ? entries.reduce((sum, entry) => sum + entry.percent, 0) / entries.length
      : 0,
    ready: entries.filter((entry) => !entry.remaining.length).length,
  };
}

export function packExamUnlocked(
  packId: string,
  words: Word[],
  attempts: Attempt[],
  sessions: Session[],
  introduced: boolean,
  ready: number,
) {
  if (!introduced || !words.length) return false;
  if (ready === words.length) return true;
  const contents = packContents(words);
  if (
    sessions.some(
      (session) =>
        session.officialExam?.packId === packId && session.officialExam.contents === contents,
    )
  )
    return true;
  const legacy = groupAttempts(attempts.filter((a) => a.progressionPolicy !== 'skills-v1'));
  return words.every((word) => weightedPreparation(legacy.get(word.id) ?? []).percent === 100);
}

export function preparationConfig(
  base: Config,
  packId: string,
  words: Word[],
  attempts: Attempt[],
  examples: Example[] = [],
  scope?: { allowed: Word[]; newest: ReadonlySet<string>; examples: Example[] },
): Config {
  const grouped = groupAttempts(attempts);
  const allowed = new Set(scope?.allowed.map((word) => word.id));
  const eligible = scope && packExerciseEligibility(scope.allowed, false);
  const authored = new Map<string, Example[]>();
  for (const example of scope?.examples ?? []) {
    if (!example.targetVocabularyId) continue;
    const list = authored.get(example.targetVocabularyId) ?? [];
    list.push(example);
    authored.set(example.targetVocabularyId, list);
  }
  const entries = packPreparation(words, attempts, examples).entries.filter(
    ({ word, remaining }) =>
      scope && eligible
        ? allowed.has(word.id) &&
          remaining.some((id) => eligible(id, word, authored.get(word.id) ?? []))
        : remaining.length,
  );
  const difficult = new Set(
    entries
      .filter(({ word }) => effectiveDifficulty(word, wordMetrics(grouped.get(word.id) ?? [])))
      .map(({ word }) => word.id),
  );
  entries.sort(
    (a, b) =>
      Number(difficult.has(b.word.id)) - Number(difficult.has(a.word.id)) ||
      b.remaining.length / b.applicable - a.remaining.length / a.applicable,
  );
  const newest = scope ? entries.filter(({ word }) => scope.newest.has(word.id)) : [];
  const earlier = scope ? entries.filter(({ word }) => !scope.newest.has(word.id)) : [];
  const review = earlier.length ? Math.max(2, 10 - newest.length) : 0;
  const targets = scope
    ? [...newest.slice(0, 10 - Math.min(review, earlier.length)), ...earlier.slice(0, review)]
    : entries.slice(0, 20);
  return {
    ...packPracticeConfig(base, packId, false),
    wordIds: targets.map(({ word }) => word.id),
    count: 10,
    unlimited: false,
    adaptive: true,
    preparation: true,
    packActivity: 'preparation',
  };
}

export function packPracticeConfig(base: Config, packId: string, difficult: boolean): Config {
  return {
    ...base,
    packIds: [packId],
    wordIds: undefined,
    unlimited: !difficult,
    mode: 'practice',
    adaptive: false,
    preparation: undefined,
    packActivity: difficult ? 'difficult' : 'practice',
    feedbackMode: 'immediate',
    contextualVariant: 'translation',
    mentalDirection: 'meaning',
    retrieval: 'typed',
    acceptKana: false,
    readingDisplay: 'hidden',
    furigana: false,
    exercises: packExercises,
    selection: difficult ? 'weak' : 'random',
    weakSkill: undefined,
    preferredExercises: undefined,
    preferredRecallDirections: undefined,
    maxRetries: 0,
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
        ...(word.meaningDetails?.some((sense) => sense.acceptedAnswers.length)
          ? [
              word.meaningDetails
                .filter((sense) => sense.acceptedAnswers.length)
                .map((sense) => [sense.meaning, sense.acceptedAnswers]),
            ]
          : []),
      ]),
  );
}
export const OFFICIAL_EXAM_MIX = [
  ['ja-en-type', 50],
  ['word-building', 20],
  ['reading', 15],
  ['sentence-completion', 15],
] as const;

// The saved, ordered exercise policy identifies this format even when quotas need redistribution.
export function currentOfficialExam(session: Session) {
  return (
    !!session.officialExam &&
    session.config.exercises.join() === OFFICIAL_EXAM_MIX.map(([exercise]) => exercise).join()
  );
}

export function finalExamConfig(base: Config, packId: string, words: Word[]): Config {
  return {
    ...assessmentPreset(base, 'balanced'),
    preparation: undefined,
    packActivity: 'exam',
    packIds: [packId],
    wordIds: words.map((w) => w.id),
    count: words.length,
    exercises: OFFICIAL_EXAM_MIX.map(([exercise]) => exercise),
    contextualVariant: 'translation',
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
      else if (independent(answer) && !manuallyAccepted(answer)) correct++;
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
