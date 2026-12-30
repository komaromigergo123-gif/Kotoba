import { creditFor } from '../progression/credit';
import {
  independent,
  manuallyAccepted,
  type Attempt,
  type Config,
  type Example,
  type Word,
} from '../domain/models';
import type { Evidence } from '../analytics/attemptHistory';
import type { SavedSession } from '../domain/savedSession';
import { effectiveDifficulty, groupAttempts, wordMetrics } from '../analytics/metrics';
import { assessmentPreset } from '../practice/assessmentPolicy';
import { missedExercises } from '../practice/policy';
import { difficultPracticeConfig } from '../practice/quickPractice';

import { weightedPreparation } from './weights';
import { noCredits } from './credit';
import type { Dismissals } from './dismissals';
import { packExercises, preparationSkills, packExerciseEligibility } from './skills';
import { registry } from '../practice/exercises';

export function packPreparation(
  words: Word[],
  attempts: Evidence,
  examples: Example[] = [],
  activity?: string | { sessionIds: ReadonlySet<string>; through?: string },
  credits: ReadonlySet<string> = noCredits,
  /** Only these words' entries, against the whole pack's eligibility. */
  only?: ReadonlySet<string>,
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
  const eligible = packExerciseEligibility(words);
  const entries = (only ? words.filter((word) => only.has(word.id)) : words).map((word) => {
    const examples = authored.get(word.id) ?? [];
    const progress = preparationSkills(
      word,
      'skillEvidence' in attempts ? attempts.skillEvidence(word.id) : (grouped.get(word.id) ?? []),
      examples,
      eligible,
      creditFor(credits, word.id),
    );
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
      ? words
          .flatMap((word) => grouped.get(word.id) ?? [])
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
      creditFor(credits, id),
    );
    const after = through
      ? preparationSkills(entry.word, atCompletion, wordExamples, eligible, creditFor(credits, id))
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
  attempts: Evidence,
  sessions: SavedSession[],
  introduced: boolean,
  ready: number,
) {
  if (!introduced || !words.length) return false;
  if (ready === words.length) return true;
  // Earned access follows the pack's vocabulary, not its sentences: a sentence edit makes an
  // earlier result outdated without withdrawing permission to retake the exam (F03).
  const vocabulary = JSON.stringify(wordContents(words));
  if (
    sessions.some(
      (session) =>
        session.officialExam?.packId === packId &&
        examVocabulary(session.officialExam.contents) === vocabulary,
    )
  )
    return true;
  const grouped = groupAttempts(attempts);
  return words.every(
    (word) =>
      weightedPreparation(
        (grouped.get(word.id) ?? []).filter((a) => a.progressionPolicy !== 'skills-v1'),
      ).percent === 100,
  );
}

/** The fewest words a readiness session draws on, so weak words do not follow each other. */
const READINESS_WORDS = 20;

/**
 * The words a readiness session draws on, in priority order: as many as it takes for their open
 * requirements to supply the chosen question count (issue #26). A pair of a matching board needs
 * a partner, so matching never counts as a certain question.
 */
function fillingWords<T extends { remaining: string[] }>(entries: T[], questionCount: number) {
  let questions = 0;
  const enough = entries.findIndex((entry, i) => {
    questions += entry.remaining.filter((id) => id !== 'matching').length;
    return i + 1 >= READINESS_WORDS && questions >= questionCount;
  });
  return enough < 0 ? entries : entries.slice(0, enough + 1);
}

export function preparationConfig(
  base: Config,
  packId: string,
  words: Word[],
  attempts: Evidence,
  examples: Example[] = [],
  scope?: { allowed: Word[]; newest: ReadonlySet<string>; examples: Example[] },
  /** Readiness practice only (D34); group practice keeps its fixed plan. */
  questionCount = 10,
  credits: ReadonlySet<string> = noCredits,
  /** The pack's Learning focus: group practice follows it, exam preparation is mixed (10A). */
  focus: Config['objective'] = 'balanced',
  dismissals?: Dismissals,
): Config {
  const grouped = groupAttempts(attempts);
  const allowed = new Set(scope?.allowed.map((word) => word.id));
  const eligible = scope && packExerciseEligibility(scope.allowed);
  const authored = new Map<string, Example[]>();
  for (const example of scope?.examples ?? []) {
    if (!example.targetVocabularyId) continue;
    const list = authored.get(example.targetVocabularyId) ?? [];
    list.push(example);
    authored.set(example.targetVocabularyId, list);
  }
  const entries = packPreparation(words, attempts, examples, undefined, credits).entries.filter(
    ({ word, remaining }) =>
      scope && eligible
        ? allowed.has(word.id) &&
          remaining.some((id) => eligible(id, word, authored.get(word.id) ?? []))
        : remaining.length,
  );
  const difficult = new Set(
    entries
      .filter(({ word }) =>
        effectiveDifficulty(
          word,
          wordMetrics(grouped.get(word.id) ?? [], dismissals?.get(word.id)),
        ),
      )
      .map(({ word }) => word.id),
  );
  const missed = missedExercises(
    grouped,
    entries.map(({ word }) => word.id),
  );
  entries.sort(
    (a, b) =>
      Number(missed.has(b.word.id)) - Number(missed.has(a.word.id)) ||
      Number(difficult.has(b.word.id)) - Number(difficult.has(a.word.id)) ||
      b.remaining.length / b.applicable - a.remaining.length / a.applicable,
  );
  const newest = scope ? entries.filter(({ word }) => scope.newest.has(word.id)) : [];
  const earlier = scope ? entries.filter(({ word }) => !scope.newest.has(word.id)) : [];
  const review = earlier.length ? Math.max(2, 10 - newest.length) : 0;
  const targets = scope
    ? [...newest.slice(0, 10 - Math.min(review, earlier.length)), ...earlier.slice(0, review)]
    : fillingWords(entries, questionCount);
  return {
    ...packPracticeConfig(base, packId, false),
    wordIds: targets.map(({ word }) => word.id),
    count: scope ? 10 : questionCount,
    unlimited: false,
    adaptive: true,
    preparation: true,
    objective: scope ? focus : 'balanced',
    packActivity: 'preparation',
  };
}

/** Practice of a learned pack: unlimited, or the pack's own question count (issue #27). */
export function learnedPracticeConfig(base: Config, packId: string, count?: number): Config {
  const config = packPracticeConfig(base, packId, false);
  return count === undefined ? config : { ...config, unlimited: false, count };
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
/**
 * Pack difficult-word practice (D10): isolated from progression and limited to the vocabulary
 * introduced through the learner's current group, so no future word appears in any role.
 */
export function packDifficultConfig(base: Config, packId: string, groupId?: string): Config {
  return {
    ...difficultPracticeConfig(
      { ...packPracticeConfig(base, packId, true), maxRetries: base.maxRetries },
      [packId],
    ),
    packActivity: 'difficult',
    preparationGroupId: groupId,
  };
}
const wordContents = (words: Word[]) =>
  [...words]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((word) => [
      word.id,
      word.japanese,
      word.reading,
      word.readings,
      word.meanings,
      word.acceptedJapanese,
      ...(word.meaningDetails
        ?.filter((d) => d.acceptedJapanese?.length)
        .map((d) => [d.meaning, d.acceptedJapanese]) ?? []),
      ...(word.meaningDetails?.some((sense) => sense.acceptedAnswers.length)
        ? [
            word.meaningDetails
              .filter((sense) => sense.acceptedAnswers.length)
              .map((sense) => [sense.meaning, sense.acceptedAnswers]),
          ]
        : []),
    ]);

/** Marks fingerprints that include tested sentence content (F03). */
const SENTENCE_CONTENTS = 'sentence-completion-v1';

/** Authored sentences an official exam can test: Sentence completion targets of pack words. */
function sentenceContents(words: Word[], examples: Example[]) {
  const members = new Map(words.map((word) => [word.id, word]));
  return examples
    .filter((example) => {
      const word = members.get(example.targetVocabularyId ?? '');
      return !!word && registry['sentence-completion'].eligible(word, words, [example]);
    })
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((example) => [
      example.id,
      example.targetVocabularyId,
      example.japanese,
      example.translation,
      example.targetSurface,
      example.segments.map((segment) => [segment.text, segment.blank, segment.acceptedAnswers]),
    ]);
}

/**
 * Fingerprint the authored content an official exam tests, independent of membership order:
 * word fields and the pack's Sentence completion sentences. Unrelated example fields (tiles,
 * distractors, explanations) and examples that cannot be tested do not participate.
 */
export function packContents(words: Word[], examples: Example[]) {
  return JSON.stringify([
    ...wordContents(words),
    [SENTENCE_CONTENTS, sentenceContents(words, examples)],
  ]);
}

/**
 * Whether a saved exam fingerprint matches the current content. Exams saved before F03
 * fingerprinted word fields only (a JSON array without the sentence entry); they stay current
 * while their words are unchanged, because their sentence content was never recorded.
 */
export function currentExamContents(saved: string | undefined, words: Word[], examples: Example[]) {
  return (
    !!saved &&
    (saved === packContents(words, examples) || saved === JSON.stringify(wordContents(words)))
  );
}
/** The vocabulary part of a saved fingerprint, for legacy word-only and current records. */
function examVocabulary(saved: string | undefined) {
  if (!saved) return undefined;
  try {
    const parsed: unknown = JSON.parse(saved);
    if (!Array.isArray(parsed)) return undefined;
    const last: unknown = parsed.at(-1);
    const sentences = Array.isArray(last) && last.length === 2 && last[0] === SENTENCE_CONTENTS;
    return JSON.stringify(sentences ? parsed.slice(0, -1) : parsed);
  } catch {
    return undefined;
  }
}
/** The 50/20/15/15 target of exams started before v0.14.4; identifies that earlier format. */
export const OFFICIAL_EXAM_MIX = [
  ['ja-en-type', 50],
  ['word-building', 20],
  ['reading', 15],
  ['sentence-completion', 15],
] as const;
/** Sections of the current official exam, in order, each targeting a quarter of the words (D14). */
export const OFFICIAL_EXAM_SECTIONS = [
  'ja-en-type',
  'word-building',
  'reading',
  'sentence-completion',
] as const;
export const examSectionNames: Record<string, string> = {
  'ja-en-type': 'Type the meaning',
  'word-building': 'Word building',
  reading: 'Type the reading',
  'sentence-completion': 'Sentence completion',
};

/** Exams started since v0.14.4 are sectioned and balanced; earlier exams keep their own format. */
export function currentOfficialExam(session: SavedSession) {
  return !!session.officialExam && session.exam?.policy === 'sections-v1';
}

export function finalExamConfig(base: Config, packId: string, words: Word[]): Config {
  return {
    ...assessmentPreset(base, 'balanced'),
    preparation: undefined,
    packActivity: 'exam',
    packIds: [packId],
    wordIds: words.map((w) => w.id),
    count: words.length,
    exercises: [...OFFICIAL_EXAM_SECTIONS],
    contextualVariant: 'translation',
    retrieval: 'typed',
    preferredExercises: undefined,
    weakSkill: undefined,
    selection: 'random',
  };
}
/** The exact official pass threshold; grades start at these exact percentages. */
export const EXAM_PASS_PERCENT = 90;
const EXAM_GRADES = [
  ['S', 95],
  ['A', EXAM_PASS_PERCENT],
  ['B', 80],
  ['C', 70],
  ['D', 60],
] as const;

export function examGrade(score: number) {
  return EXAM_GRADES.find(([, minimum]) => score >= minimum)?.[0] ?? 'F';
}

/**
 * Show a score with one decimal without ever rounding it up to a threshold it has not reached
 * (188/209 = 89.95% shows 89.9%). The tolerance absorbs binary representation error only: a
 * genuine ratio of attempt counts is at least 1/total of a tenth away from the next tenth.
 */
export function formatScore(score: number) {
  return (Math.floor(score * 10 + 1e-7) / 10).toFixed(1);
}

/**
 * Score every planned target. An explicit skip is a submitted answer that scores as incorrect but
 * is reported separately; a target without a saved answer (an early finish) or with a revealed
 * answer stays unanswered and keeps the exam incomplete.
 */
export function examResult(session: SavedSession, attempts: Attempt[]) {
  const answers = new Map(
    attempts
      .filter((a) => a.sessionId === session.id)
      .map((a) => [a.questionId + '/' + a.vocabularyId, a]),
  );
  let correct = 0,
    incorrect = 0,
    skipped = 0,
    unanswered = 0;
  for (const question of session.questions)
    for (const word of question.targets) {
      const answer = answers.get(question.id + '/' + word.id);
      if (!answer || answer.result === 'revealed') unanswered++;
      else if (answer.result === 'skipped') skipped++;
      else if (independent(answer) && !manuallyAccepted(answer)) correct++;
      else incorrect++;
    }
  const total = correct + incorrect + skipped + unanswered;
  const score = total ? (correct * 100) / total : 0;
  return {
    correct,
    incorrect,
    skipped,
    unanswered,
    score,
    grade: examGrade(score),
    complete: total > 0 && unanswered === 0 && session.status === 'completed',
  };
}

export const examPassed = (result: ReturnType<typeof examResult>) =>
  result.complete && result.score >= EXAM_PASS_PERCENT;
