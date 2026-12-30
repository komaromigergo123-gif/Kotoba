import { attachExample } from './wordExample';
import { englishPrompt } from './exerciseMode';
import { correction } from './conjugation';
import { creditFor } from '../progression/credit';
import { sessionRecoveryChanges } from '../progression/sessionRecovery';
import Dexie from 'dexie';
import {
  availablePackExamples,
  difficultScope,
  introducedInPacks,
  introducedThrough,
  packProgression,
  recordPackUnlocks,
  recordUnlocksForAttempt,
} from '../guided/progression';
import {
  isPackPractice,
  packExerciseEligibility,
  preparationSkills,
  skillProgress,
} from '../progression/skills';
import { packSessionId, touchPackActivity } from '../guided/activity';
import {
  packContents,
  packPreparation,
  finalExamConfig,
  packDifficultConfig,
  packExamUnlocked,
} from '../progression/policy';
import { introducedIds } from '../guided/policy';
import {
  meaningAnswers,
  meaningsOf,
  WORD_ANSWERS_ID,
  wordAnswers,
  wordAnswersDetail,
} from '../domain/meanings';
import { db } from '../db/database';
import type { SavedSession } from '../domain/savedSession';
import {
  ISOLATED_SESSION_PREFIX,
  isolatedSessionId,
  now,
  uid,
  japanese,
  english,
  manuallyAccepted,
  plannedCount,
  initialRetrieval,
  scoredTargets,
  configSchema,
  defaultConfig,
  exampleSchema,
  type Config,
  type Word,
  type Attempt,
  type Session,
  type Question,
  type Example,
  type ExerciseId,
  type ExamState,
} from '../domain/models';
import { sessionsInTransaction } from '../analytics/savedSessions';
import { historyInTransaction, type Evidence } from '../analytics/attemptHistory';
import { allRows } from '../db/tableObserver';
import {
  groupAttempts,
  practicedGroups,
  metricsByWord,
  wordMetrics,
  rate,
  difficulty,
  effectiveDifficulty,
} from '../analytics/metrics';
import { deferredExam } from './assessmentPolicy';
import { hasLegacyPracticeQuestions, resumeLegacyPractice } from './resumeLegacyPractice';
import { exerciseEligible } from './eligibility';
import { examMistakePlan } from './examMistakes';
import { outdatesCurrentExam } from './examContent';
import { examLimit, timingPolicy } from './examTiming';
import { examSections, planOfficialExam } from './officialExam';
import { finalizeSectionedExam, sectionedExam } from './examSession';
import {
  chooseAdaptive,
  adaptiveIntroduction,
  missedExercises,
  permittedExercises,
  vocabularyWeight,
  practicesDifficulty,
  recoveryExercises,
} from './policy';
import {
  contextualExercise,
  contextKey,
  nextContextExamples,
  plannedContextKey,
} from './contextRotation';
import { difficultPracticeConfig } from './quickPractice';
import { eligibleTileWords } from './wordBuilding';
import {
  currentExercises,
  MATCHING_PAIRS,
  matchingRound,
  registry,
  replacementExercise,
  seeded,
  shuffle,
} from './exercises';
import {
  automaticReading,
  canShowReading,
  readingIsAssistance,
  readingKey,
  protectedAnswers,
} from './readings';
import { audioEligibility, audioIsAssistance } from '../pronunciation/policy';
import {
  answerCheckpoint,
  sealSession,
  undoScope,
  canUndo,
  undoAllowed,
  readUndoGuard,
} from './undo';
import { parseCredits, readCredits } from '../progression/credit';
import { readDismissals, type Dismissals } from '../progression/dismissals';
import { activeExclusions, practiceLibrary, readExclusions } from '../vocabulary/exclusionRows';

/**
 * The vocabulary new questions may use: words excluded from every pack they belonged to (D38)
 * leave library-wide practice as they left their packs. Call inside a transaction.
 */
async function librarySnapshot() {
  const [words, packs, rows] = await Promise.all([
    allRows(db.words),
    db.packs.toCollection().primaryKeys(),
    readExclusions(db.metadata),
  ]);
  return {
    all: words,
    practice: practiceLibrary(words, activeExclusions(rows, words, new Set(packs))),
  };
}
export async function libraryWords() {
  return (await librarySnapshot()).practice;
}
export function selectPool(
  words: Word[],
  attempts: Evidence,
  config: Config,
  savedMetrics?: ReturnType<typeof metricsByWord>,
  dismissals?: Dismissals,
) {
  const metrics =
    config.selection === 'weak' ||
    config.selection === 'familiar' ||
    config.selection === 'unfamiliar' ||
    config.weakSkill
      ? (savedMetrics ?? metricsByWord(attempts, dismissals))
      : new Map<string, ReturnType<typeof wordMetrics>>();
  const practiced =
    config.selection === 'unpracticed' ? practicedGroups(attempts) : new Set<string>();
  const ids = config.wordIds ? new Set(config.wordIds) : undefined;
  return words.filter((w) => {
    if (
      w.archived ||
      (ids && !ids.has(w.id)) ||
      (config.packIds.length && !config.packIds.some((p) => w.packIds.includes(p)))
    )
      return false;
    const m = metrics.get(w.id);
    if (
      config.weakSkill &&
      (rate(m?.bySkill[config.weakSkill] ?? []) ?? 0) >= 0.75 &&
      !m?.weakSkills[config.weakSkill]
    )
      return false;
    return config.selection === 'unpracticed'
      ? !practiced.has(w.id)
      : config.selection === 'weak'
        ? effectiveDifficulty(w, m)
        : config.selection === 'familiar'
          ? w.familiarity === 'familiar' ||
            m?.objectives[config.objective ?? 'balanced'].label === 'Familiar' ||
            m?.objectives[config.objective ?? 'balanced'].label === 'Strong evidence'
          : config.selection === 'unfamiliar'
            ? w.familiarity === 'unfamiliar' || (!m?.count && w.familiarity !== 'familiar')
            : true;
  });
}
export interface GenerationEvidence {
  metrics?: ReturnType<typeof metricsByWord>;
  targetIds?: string[];
  attempts?: Evidence;
  examples?: Example[];
  answerWords?: Word[];
  tileWords?: Word[];
  covered?: string[];
  packWords?: Word[];
  matchingScope?: Word[];
  requirementWords?: Word[];
  savedPackWordIds?: ReadonlySet<string>;
  officialExam?: boolean;
  targetExercises?: ReadonlyMap<string, ReadonlySet<ExerciseId>>;
  prioritizeTargetOrder?: boolean;
  /** Words with familiarity credit (D39); preparation treats their credited exercises as done. */
  credits?: ReadonlySet<string>;
  /** Difficulty reasons the learner dismissed (D49). */
  dismissals?: Dismissals;
  /** A finished pack's review (7A): scored questions each word had in the session so far. */
  reviewed?: ReadonlyMap<string, number>;
  /** Exercises each word already had in the session; another one is preferred. */
  asked?: ReadonlyMap<string, ReadonlySet<ExerciseId>>;
  /** Difficult-word practice that recovers skills: never another question (issue #24). */
  recoveryOnly?: boolean;
}
/** A pack session draws on this many words, or on more when they cannot fill it (issue #26). */
const PACK_PRACTICE_WORD_LIMIT = 10;
/** Longer sessions draw on more words, so a chosen question count can be planned (8A). */
const packWordLimit = (count: number) => Math.max(PACK_PRACTICE_WORD_LIMIT, Math.ceil(count / 5));

/** Practice of a finished pack rotates through the whole pack in batches (7A). */
const rotatesPack = (config: Config) =>
  config.packActivity === 'practice' && !config.isolated && !config.preparation;
/** The same with a question count (issue #27): each session goes on where the last one stopped. */
const continuesRotation = (config: Config) => rotatesPack(config) && !config.unlimited;

/** How often each word was a scored question of the session, and in which exercises. */
function sessionCoverage(questions: Question[]) {
  const reviewed = new Map<string, number>();
  const asked = new Map<string, Set<ExerciseId>>();
  for (const question of questions) {
    if (question.phase === 'corrective' || question.phase === 'followup') continue;
    for (const { id } of scoredTargets(question)) {
      reviewed.set(id, (reviewed.get(id) ?? 0) + 1);
      asked.set(id, (asked.get(id) ?? new Set()).add(question.exercise));
    }
  }
  return { reviewed, asked };
}

function sessionWordIds(questions: Question[]) {
  return new Set(questions.flatMap((question) => question.targets.map((word) => word.id)));
}

export { exerciseEligible } from './eligibility';
export function generateQuestions(
  pool: Word[],
  config: Config,
  seed: number,
  previous?: string,
  evidence: GenerationEvidence = {},
): Question[] {
  // New questions use only the current meaning-and-reading Mental recall; directional Mental
  // recall stays readable in saved sessions and history but is never generated (AUD-06).
  config = {
    ...currentExercises(config),
    mentalDirection: 'meaning',
    preferredRecallDirections: undefined,
  };
  pool = [...new Map(pool.map((w) => [w.id, w])).values()];
  if (!pool.length)
    throw new Error(
      'No words match this selection. Try all vocabulary, another pack, or add some words.',
    );
  const rng = seeded(seed);
  const examples = evidence.examples ?? [];
  const answerPool = evidence.answerWords ?? pool;
  const plannedContexts = new Map<string, number>();
  const examplesByWord = new Map<string, Example[]>();
  for (const example of examples)
    for (const id of example.vocabularyIds) {
      const entries = examplesByWord.get(id);
      if (entries) entries.push(example);
      else examplesByWord.set(id, [example]);
    }
  const packWords = evidence.packWords ?? pool;
  const matchingScope = evidence.matchingScope ?? packWords;
  const practice = (!config.mode || config.mode === 'practice') && !config.guidedCheck;
  const packPractice =
    (!config.mode || config.mode === 'practice') && (config.preparation || isPackPractice(config));
  const groups = practicedGroups(evidence.attempts);
  const knownPartners = matchingScope.filter(
    (word) =>
      (evidence.targetExercises && !config.preparation) ||
      config.introducedOnly ||
      word.familiarity !== undefined ||
      groups.has(word.id),
  );
  const matchingEligibleWords = practice ? [...pool, ...knownPartners] : pool;
  const tileWords = evidence.tileWords ?? eligibleTileWords(packWords, groups);
  /** The words an exercise draws on: tiles, sentence choices (the whole scope) or the pool. */
  const wordsFor = (id: ExerciseId) =>
    id === 'word-building' ? tileWords : id === 'sentence-choice' ? matchingScope : packWords;
  const packEligible = packPractice ? packExerciseEligibility(packWords) : undefined;
  const requirementEligible =
    evidence.requirementWords && packExerciseEligibility(evidence.requirementWords);
  const metrics = evidence.metrics ?? metricsByWord(evidence.attempts ?? [], evidence.dismissals);
  const adaptive = config.adaptive && (!config.mode || config.mode === 'practice');
  const requested = [...new Set(permittedExercises(config))].filter(
    (id) =>
      // Difficult words are practiced, never introduced again.
      !(config.isolated && id === 'introduction') &&
      !(
        config.mode === 'exam' &&
        config.feedbackMode === 'deferred' &&
        ['mental', 'introduction'].includes(id)
      ),
  );
  const assessment = config.mode === 'assessment';
  const implicitIntroduction =
    adaptiveIntroduction(config) && !config.exercises.includes('introduction');
  const eligible = new Map(
    pool.map((word) => {
      const completed = config.preparation
        ? skillProgress(groups.get(word.id) ?? [], creditFor(evidence.credits, word.id))
        : undefined;
      const wordExamples = examplesByWord.get(word.id) ?? [];
      const ids = requested.filter((id) => {
        if (evidence.targetExercises && !evidence.targetExercises.get(word.id)?.has(id))
          return false;
        if (id === 'reading' && !registry.reading.eligible(word, packWords)) return false;
        if (!packEligible)
          return exerciseEligible(
            id,
            word,
            id === 'matching'
              ? matchingEligibleWords
              : id === 'sentence-choice'
                ? matchingScope
                : evidence.targetExercises
                  ? packWords
                  : pool,
            config,
            wordExamples,
          );
        return (
          !completed?.has(id) &&
          packEligible(id, word, wordExamples) &&
          (!requirementEligible || requirementEligible(id, word, wordExamples))
        );
      });
      // The automatic introduction is never a way around the selection: a word needs a selected
      // exercise it can be practiced with (AUD-01).
      if (implicitIntroduction && ids.every((id) => id === 'introduction')) return [word.id, []];
      return [word.id, ids];
    }),
  );
  if (config.isolated) {
    // Only questions that can advance a recovery, also as scored matching pairs (issue #24).
    // When nothing in the scope can recover, the words are practiced as they are and the session
    // says so (`Session.recovery`).
    const recovery = pool.map(
      (word) =>
        [word.id, recoveryExercises(word, eligible.get(word.id)!, metrics.get(word.id))] as const,
    );
    if (evidence.recoveryOnly || recovery.some(([, ids]) => ids.length))
      for (const [id, ids] of recovery) eligible.set(id, ids);
  }
  if (evidence.officialExam) {
    return planOfficialExam(pool, eligible, rng, (word, exercise) => {
      const wordExamples = examplesByWord.get(word.id) ?? [];
      const rotated = nextContextExamples(
        exercise,
        word,
        wordExamples,
        groups.get(word.id) ?? [],
        plannedContexts,
        matchingScope,
      );
      const question = registry[exercise].generate(
        word,
        wordsFor(exercise),
        rng,
        config,
        1,
        rotated,
        answerPool,
        examples,
      );
      question.phase = 'initial';
      const turn = question.example || englishPrompt(question) ? 0 : rng();
      return attachExample(question, word, wordExamples, (count) => Math.floor(turn * count));
    });
  }
  // A scored pair is spent once, even when re-planning after a recovery or a lost question.
  if ((config.isolated || config.preparation) && evidence.asked)
    for (const [id, ids] of eligible)
      eligible.set(
        id,
        ids.filter((exercise) => !evidence.asked?.get(id)?.has(exercise)),
      );
  const finiteTargets = config.isolated || config.preparation || !!evidence.targetExercises;
  const targetOrder = evidence.prioritizeTargetOrder
    ? new Map(config.wordIds?.map((id, index) => [id, index]))
    : undefined;
  const targetIds = evidence.targetIds ? new Set(evidence.targetIds) : undefined;
  let usable = pool.filter(
    (w) => (!targetIds || targetIds.has(w.id)) && eligible.get(w.id)!.length,
  );
  if (!usable.length)
    throw new Error(
      'This selection needs more eligible words. Matching and choice need two distinct, unambiguous entries; reading needs kanji; context needs authored sentences.',
    );
  let count = assessment
    ? Math.min(config.count, usable.length)
    : config.unlimited
      ? Math.max(12, config.count)
      : config.count;
  if (config.unlimited && (config.selection === 'weak' || config.selection === 'unpracticed'))
    count = Math.min(count, usable.length);
  // Words missed last time come first in pack practice (6A).
  const missed =
    packPractice && !config.isolated && !evidence.targetExercises
      ? missedExercises(
          groups,
          usable.map((word) => word.id),
        )
      : new Map<string, ExerciseId>();
  // A counted session goes round only as part of its pack's rotation (`rotationQuestions`).
  const rotation =
    packPractice && rotatesPack(config) && (!!config.unlimited || !!evidence.reviewed);
  if (rotation) {
    // One batch of the rotation: only words the current round has not asked yet. A word added
    // during the session joins the current round instead of repeating until it catches up.
    const reviewed = evidence.reviewed ?? new Map<string, number>();
    const rounds = Math.max(0, ...usable.map((word) => reviewed.get(word.id) ?? 0));
    const round = (word: Word) => Math.max(reviewed.get(word.id) ?? 0, rounds - 1);
    const lowest = Math.min(...usable.map(round));
    usable = usable.filter((word) => round(word) === lowest);
    count = Math.min(PACK_PRACTICE_WORD_LIMIT, usable.length, config.unlimited ? Infinity : count);
  }
  /** Weakest first (7A): missed last time, difficult, lower accuracy, then longest unpracticed. */
  const weakness = (word: Word) => {
    const m = metrics.get(word.id);
    return {
      flagged: missed.has(word.id) ? 0 : effectiveDifficulty(word, m) ? 1 : 2,
      accuracy: m?.accuracy ?? 0,
      last: m?.last ?? '',
    };
  };
  const weightedOrder = (words: Word[]) =>
    words
      .map((word) => ({
        word,
        weak: rotation ? weakness(word) : undefined,
        missed: missed.has(word.id) ? 0 : 1,
        priority:
          -Math.log(Math.max(Number.MIN_VALUE, rng())) /
          vocabularyWeight(word, metrics.get(word.id), config),
      }))
      .sort(
        (a, b) =>
          (a.weak && b.weak
            ? a.weak.flagged - b.weak.flagged ||
              a.weak.accuracy - b.weak.accuracy ||
              a.weak.last.localeCompare(b.weak.last)
            : a.missed - b.missed) || a.priority - b.priority,
      )
      .map(({ word }) => word);
  const orderedTargets = (words: Word[]) =>
    targetOrder
      ? [...words].sort(
          (a, b) => (targetOrder.get(a.id) ?? Infinity) - (targetOrder.get(b.id) ?? Infinity),
        )
      : weightedOrder(words);
  let selectedPackIds: Set<string> | undefined;
  if (packPractice) {
    let selectedIds = evidence.savedPackWordIds;
    if (!selectedIds) {
      const selected = new Map<string, Word>();
      const limit = Math.min(
        packWordLimit(count),
        requested.includes('matching') ? Math.max(MATCHING_PAIRS, count) : count,
      );
      const ranked = usable.length > limit ? orderedTargets(usable) : usable;
      const partners = [...ranked, ...knownPartners];
      // Every exercise of a word is asked once, so words with little left need company until the
      // chosen count is reached. Matching depends on a partner and never counts as certain.
      const supplied = (word: Word) =>
        eligible.get(word.id)?.filter((id) => id !== 'matching').length ?? 0;
      let certain = 0;
      const full = () => selected.size >= limit && (!finiteTargets || certain >= count);
      for (const word of ranked) {
        if (selected.has(word.id)) continue;
        if (full()) break;
        if (
          eligible.get(word.id)!.every((id) => id === 'matching') &&
          !registry.matching.eligible(word, [...selected.values()])
        ) {
          // A matching-only target needs a second word within the same session limit.
          if (selected.size + 2 > limit && (!finiteTargets || certain >= count)) continue;
          const partner = partners.find((other) => registry.matching.eligible(word, [other]));
          if (!partner) continue;
          selected.set(partner.id, partner);
          certain += supplied(partner);
        }
        selected.set(word.id, word);
        certain += supplied(word);
      }
      selectedIds = new Set(selected.keys());
    }
    selectedPackIds = new Set(selectedIds);
    const savedPartners = matchingScope.filter((word) => selectedIds.has(word.id));
    const partnerPool =
      !evidence.savedPackWordIds && selectedIds.size < PACK_PRACTICE_WORD_LIMIT
        ? [...savedPartners, ...knownPartners]
        : savedPartners;
    usable = usable.filter((word) => {
      if (!selectedIds.has(word.id)) return false;
      const ids = eligible.get(word.id)!;
      if (ids.includes('matching') && !registry.matching.eligible(word, partnerPool))
        eligible.set(
          word.id,
          ids.filter((id) => id !== 'matching'),
        );
      return !!eligible.get(word.id)!.length;
    });
    if (!usable.length) throw new Error('No eligible words remain in this pack practice session.');
  }
  let covered = new Set(evidence.covered ?? []);
  let queue: Word[] = [];
  const questions: Question[] = [];
  let total = 0;
  const introduced = new Set<string>();
  const seenTargets = new Set(covered);
  const matchingComplete = new Map<string, boolean>();
  const needsMatching = (word: Word) => {
    if (!matchingComplete.has(word.id))
      matchingComplete.set(
        word.id,
        skillProgress(groups.get(word.id) ?? [], creditFor(evidence.credits, word.id)).has(
          'matching',
        ),
      );
    return !matchingComplete.get(word.id);
  };
  const lastAsked = new Map<string, Map<ExerciseId, string>>();
  if (config.isolated)
    for (const { id } of usable) {
      const dates = new Map<ExerciseId, string>();
      for (const attempt of groups.get(id) ?? [])
        if (
          isolatedSessionId(attempt.sessionId) &&
          (dates.get(attempt.exercise) ?? '') < attempt.timestamp
        )
          dates.set(attempt.exercise, attempt.timestamp);
      lastAsked.set(id, dates);
    }
  const lastUse = (word: Word, id: ExerciseId) => lastAsked.get(word.id)?.get(id) ?? '';
  const oldest = (word: Word, ids: ExerciseId[]) => ids.map((id) => lastUse(word, id)).sort()[0];
  while (total < count) {
    if (!queue.length) {
      const available = usable.filter((word) => eligible.get(word.id)!.length);
      if (!available.length) break;
      if (available.every((w) => covered.has(w.id))) covered = new Set();
      queue = orderedTargets(available.filter((word) => !covered.has(word.id)));
      if (config.isolated)
        queue.sort((a, b) =>
          oldest(a, eligible.get(a.id)!).localeCompare(oldest(b, eligible.get(b.id)!)),
        );
      if (queue.length > 1 && queue[0].id === previous) [queue[0], queue[1]] = [queue[1], queue[0]];
    }
    const w = queue.shift()!;
    let ids = eligible.get(w.id)!;
    if (introduced.has(w.id)) ids = ids.filter((id) => id !== 'introduction');
    if (!practice && count - total === 1) ids = ids.filter((id) => id !== 'matching');
    if (!ids.length)
      throw new Error(
        'This vocabulary selection needs an even question count or another exercise to avoid a one-pair matching round.',
      );
    // A different exercise from the one missed last time, or already used for the word in this
    // session, when the word has another (6A, 7A).
    for (const used of [
      seenTargets.has(w.id) ? undefined : missed.get(w.id),
      ...(evidence.asked?.get(w.id) ?? []),
    ]) {
      const others = used ? ids.filter((id) => id !== used) : ids;
      if (others.some((id) => id !== 'introduction')) ids = others;
    }
    if (config.isolated && ids.length > 1) {
      const first = oldest(w, ids);
      ids = ids.filter((id) => lastUse(w, id) === first);
    }
    const recent = questions.slice(-3).map((question) => question.exercise);
    const preferred = config.preferredExercises?.[w.id];
    const fallback = preferred === 'sentence-completion' ? 'word-building' : 'ja-en-type';
    let id = preferred
      ? ids.includes(preferred)
        ? preferred
        : ids.includes(fallback)
          ? fallback
          : ids[0]
      : adaptive || config.isolated
        ? chooseAdaptive(w, ids, config, groups.get(w.id) ?? [], rng, recent, metrics.get(w.id))
        : ids[Math.floor(rng() * ids.length)];
    if (adaptive && questions.at(-1)?.targets[0].id === w.id && questions.at(-1)?.exercise === id) {
      const alternatives = ids.filter(
        (candidate) => candidate !== id && candidate !== 'introduction',
      );
      if (alternatives.length)
        id = chooseAdaptive(
          w,
          alternatives,
          config,
          groups.get(w.id) ?? [],
          rng,
          recent,
          metrics.get(w.id),
        );
    }
    // The chosen exercise is generated as it is: no hidden conversion to self-assessed Mental
    // recall (AUD-01). Mental recall appears only when it is selected or planned explicitly.
    const questionConfig = config;
    const remaining = count - total;
    let limit = practice ? MATCHING_PAIRS : Math.min(MATCHING_PAIRS, remaining);
    if (!practice && id === 'matching' && remaining - limit === 1) limit--;
    const makeMatching = () => {
      const targets = queue.filter((candidate) => eligible.get(candidate.id)?.includes('matching'));
      if (practice) targets.sort((a, b) => Number(needsMatching(b)) - Number(needsMatching(a)));
      const targetIds = new Set([w.id, ...targets.map((word) => word.id)]);
      const introducedPartners = new Map(
        practice
          ? [...knownPartners, ...matchingScope.filter((word) => seenTargets.has(word.id))].map(
              (word) => [word.id, word],
            )
          : [],
      );
      const support = shuffle(
        [...introducedPartners.values()].filter((word) => !targetIds.has(word.id)),
        rng,
      );
      const packIds = selectedPackIds;
      const extraSlots = evidence.savedPackWordIds
        ? 0
        : PACK_PRACTICE_WORD_LIMIT - (packIds?.size ?? 0);
      const board = matchingRound(
        w,
        [...targets, ...support],
        matchingScope,
        limit,
        (word, selected) =>
          (introducedPartners.has(word.id) ||
            selected.filter((item) => targetIds.has(item.id)).length < remaining) &&
          (!packIds ||
            packIds.has(word.id) ||
            selected.filter((item) => !packIds.has(item.id)).length < extraSlots),
      );
      const question = registry.matching.generate(w, board, rng, config, limit);
      const scored = new Set(
        board
          .filter((word) => targetIds.has(word.id))
          .slice(0, remaining)
          .map((word) => word.id),
      );
      const supportIds = question.targets
        .filter((word) => !scored.has(word.id))
        .map((word) => word.id);
      if (supportIds.length) question.matchingSupportIds = supportIds;
      return question;
    };
    const wordExamples = examplesByWord.get(w.id) ?? [];
    const rotated = (exercise: ExerciseId) =>
      nextContextExamples(
        exercise,
        w,
        wordExamples,
        groups.get(w.id) ?? [],
        plannedContexts,
        matchingScope,
      );
    let q =
      id === 'matching'
        ? makeMatching()
        : registry[id].generate(
            w,
            wordsFor(id),
            rng,
            questionConfig,
            limit,
            rotated(id),
            answerPool,
            examples,
          );

    if (
      (config.mode === 'exam' || config.mode === 'assessment') &&
      id === 'word-building' &&
      q.equivalents?.length &&
      ids.includes('ja-en-type')
    ) {
      id = 'ja-en-type';
      q = registry[id].generate(w, packWords, rng, questionConfig, 1, wordExamples, answerPool);
    }
    if (id === 'matching' && q.targets.length < 2) {
      const fallback = ids.find((x) => x !== 'matching');
      if (fallback) {
        id = fallback;
        q = registry[id].generate(
          w,
          wordsFor(id),
          rng,
          questionConfig,
          1,
          rotated(id),
          answerPool,
          examples,
        );
      }
    }
    if (
      !practice &&
      id === 'matching' &&
      count - total - q.targets.length === 1 &&
      requested.length === 1
    ) {
      if (q.targets.length <= 2)
        throw new Error(
          'This vocabulary selection needs an even question count or another exercise.',
        );
      const removed = q.targets.pop()!;
      q.choices = q.choices.filter((c) => c.id !== removed.id);
    }
    if ((finiteTargets || config.isolated) && id === 'matching' && q.targets.length < 2) {
      eligible.set(
        w.id,
        eligible.get(w.id)!.filter((exercise) => exercise !== 'matching'),
      );
      continue;
    }
    if (id === 'matching' && q.targets.length < 2)
      throw new Error(
        'Matching needs at least two distinct, unambiguous pairs. Choose another exercise or include more words.',
      );
    q.phase = id === 'introduction' ? 'introduction' : 'initial';
    if (id === 'introduction') introduced.add(w.id);
    // A meaning with several sentences shows another one each time it is planned. The random
    // stream is read exactly as before, so a saved seed keeps planning the same exercises.
    const turn = englishPrompt(q)
      ? (questions.length * 0.618) % 1
      : q.example || id === 'matching'
        ? 0
        : rng();
    if (englishPrompt(q)) delete q.example;
    attachExample(q, w, wordExamples, (count) => Math.floor(turn * count));
    if (q.example && contextualExercise(q.exercise)) {
      const key = plannedContextKey(w.id, q.example);
      plannedContexts.set(key, (plannedContexts.get(key) ?? 0) + 1);
    }
    questions.push(q);
    const used = new Set(
      q.targets.filter((t) => !q.matchingSupportIds?.includes(t.id)).map((t) => t.id),
    );
    for (const word of q.targets) selectedPackIds?.add(word.id);
    for (const id of used) {
      if (finiteTargets)
        eligible.set(
          id,
          eligible.get(id)!.filter((exercise) => exercise !== q.exercise),
        );
      covered.add(id);
      seenTargets.add(id);
    }
    queue = queue.filter((t) => !used.has(t.id));
    total += used.size;
    previous = q.targets.at(-1)?.id;
  }
  if (!questions.length) throw new Error('No eligible questions remain in this session.');
  return questions;
}
/**
 * Vocabulary a session may show in any role, or undefined when unrestricted. Pack activities use
 * their pack's introductions. Difficult-word practice over selected packs (D10) allows a selected
 * pack's introduced words, or all its words when it has no learning journey to respect.
 */
async function sessionIntroductions(config: Config, words: Word[] = []) {
  if (!config.introducedOnly) return undefined;
  if (!isPackPractice(config))
    return introducedInPacks(words, await db.packLearning.bulkGet(config.packIds), config.packIds);
  const learning = await db.packLearning.get(config.packIds[0]);
  const group =
    config.preparationGroupId &&
    learning?.groups.find((item) => item.id === config.preparationGroupId);
  if (config.preparationGroupId)
    return learning && group ? introducedThrough(learning, group) : new Set<string>();
  return introducedIds(learning);
}

/** The packs' vocabulary a session draws on: its pack, or every selected pack of scoped practice. */
function scopedMembers(words: Word[], config: Config) {
  const packIds = isPackPractice(config)
    ? config.packIds.slice(0, 1)
    : config.introducedOnly
      ? config.packIds
      : [];
  return packIds.length
    ? words.filter((w) => !w.archived && w.packIds.some((id) => packIds.includes(id)))
    : undefined;
}

/**
 * The words a new session may target before selection: the pack (or selected packs) limited to
 * the introduced vocabulary when the session respects introductions, or else the library. Shared
 * with launch surfaces that show how many words a launch would use (pack difficult-word count).
 */
export function sessionCandidates(words: Word[], config: Config, introduced?: Set<string>) {
  const fullPack = scopedMembers(words, config);
  const packWords = introduced ? fullPack?.filter((word) => introduced.has(word.id)) : fullPack;
  return { fullPack, packWords, candidates: introduced ? (packWords ?? []) : words };
}

/**
 * Accepted meanings and other meanings shown in feedback come from the introduced pack words
 * when the session respects introductions, otherwise from the active library. One rule for
 * initial, batch and adaptive replacement questions (AUD-12).
 */
function answerWords(words: Word[], introduced?: Set<string>, packWords?: Word[]) {
  return introduced ? packWords : words.filter((w) => !w.archived);
}
/**
 * What a question added during a session may draw sentence choices from (v0.17.1): the same scope
 * as its planned questions, never a word or sentence of a group not introduced yet.
 */
async function choiceScope(s: Session, exercise: ExerciseId, fallback: Word[]) {
  type Scope = {
    words: Word[];
    answers?: Word[];
    examples?: Example[];
    /** Sentences the session may show, when its introductions restrict them. */
    available?: Set<string>;
  };
  if (exercise !== 'sentence-choice') return { words: fallback } as Scope;
  const [words, examples] = await Promise.all([libraryWords(), allRows(db.examples)]);
  const introduced = await sessionIntroductions(s.config, words);
  const { fullPack, packWords } = sessionCandidates(words, s.config, introduced);
  const scoped =
    packWords ?? selectPool(words, [], { ...s.config, selection: 'random', weakSkill: undefined });
  const usable =
    introduced && fullPack && packWords
      ? availablePackExamples(examples, fullPack, packWords)
      : examples;
  return {
    words: scoped,
    answers: answerWords(words, introduced, packWords),
    examples: usable,
    available: introduced && new Set(usable.map((e) => e.id)),
  } as Scope;
}
async function sessionAnswerWords(config: Config, words: Word[]) {
  const introduced = await sessionIntroductions(config, words);
  return answerWords(words, introduced, sessionCandidates(words, config, introduced).packWords);
}

export async function startSession(
  input: Config,
  persistPreferences = false,
  officialExam?: Session['officialExam'],
  examPlan?: { seed: number; sections: ExamState['sections'] },
  activity?: Session['activity'],
) {
  return db.transaction('rw', db.library, () =>
    createSession(input, persistPreferences, officialExam, undefined, examPlan, activity),
  );
}

export function practiceExamMistakes(sessionId: string, offset: number) {
  return db.transaction('rw', db.library, async () => {
    const [session, attempts, words, examples, settings] = await Promise.all([
      db.sessions.get(sessionId),
      db.attempts.where('sessionId').equals(sessionId).toArray(),
      allRows(db.words),
      allRows(db.examples),
      db.settings.get('user'),
    ]);
    if (
      !session ||
      session.status === 'active' ||
      !session.config.mode ||
      session.config.mode === 'practice'
    )
      throw new Error('Open a finished exam to practice its mistakes.');
    const plan = examMistakePlan(
      session,
      attempts,
      words,
      examples,
      settings?.config ?? defaultConfig,
      offset,
    );
    if (!plan.targets.size) throw new Error('No eligible mistakes remain.');
    return createSession(plan.config, false, undefined, plan.targets);
  });
}

/**
 * The questions a session would start with, read-only and deterministic for a given seed and
 * library, so the final exam entrance can show the exact plan that Begin exam creates (D14).
 */
async function planSession(
  input: Config,
  officialExam: Session['officialExam'] | undefined,
  targetExercises: GenerationEvidence['targetExercises'] | undefined,
  seed: number,
) {
  let config = currentExercises(configSchema.parse(input));
  // Every launch path of difficult-word practice over packs respects their introductions (D10).
  if (config.isolated && config.packIds.length) config = { ...config, introducedOnly: true };
  if (config.packActivity === 'exam' && !officialExam)
    throw new Error('Final exam metadata is required.');
  if (config.mode === 'assessment')
    config = {
      ...config,
      adaptive: false,
      feedbackMode: config.feedbackMode ?? 'deferred',
      exercises:
        config.assessmentKind === 'self-assessed'
          ? ['mental']
          : config.exercises.filter((id) => !['mental', 'introduction'].includes(id)),
      unlimited: false,
      maxRetries: 0,
      furigana: false,
      readingDisplay: 'hidden',
    };
  const [snapshot, attempts, examples, credits, dismissals] = await Promise.all([
    librarySnapshot(),
    historyInTransaction(db),
    allRows(db.examples),
    readCredits(db.metadata),
    readDismissals(db.metadata),
  ]);
  const words = snapshot.practice;
  if (officialExam) {
    const members = words.filter((w) => !w.archived && w.packIds.includes(officialExam.packId));
    const learning = await db.packLearning.get(officialExam.packId);
    const introduced = introducedIds(learning);
    if (
      !packExamUnlocked(
        officialExam.packId,
        members,
        attempts,
        await sessionsInTransaction(db),
        members.every((w) => introduced.has(w.id)),
        packPreparation(members, attempts, examples, undefined, credits).ready,
      ) ||
      packContents(members, examples) !== officialExam.contents
    )
      throw new Error(
        'Introduce and fully prepare every current word before taking the final exam.',
      );
    config = finalExamConfig(config, officialExam.packId, members);
  }
  const introduced = await sessionIntroductions(config, words);
  const { fullPack, packWords, candidates } = sessionCandidates(words, config, introduced);
  // Share one transaction-local projection across selection, planning and results baseline.
  const metrics = metricsByWord(attempts, dismissals);
  const pool = selectPool(candidates, attempts, config, metrics, dismissals);
  const generationScope =
    packWords ??
    (targetExercises ? selectPool(words, [], { ...config, wordIds: undefined }) : undefined);
  const matchingScope =
    generationScope ??
    selectPool(words, [], { ...config, selection: 'random', weakSkill: undefined });
  // A pack session does not open with the word answered last, when it has others.
  const latest = isPackPractice(config) ? attempts.latest() : undefined;
  const evidence: GenerationEvidence = {
    metrics,
    attempts,
    credits,
    dismissals,
    officialExam: !!officialExam,
    targetExercises,
    prioritizeTargetOrder:
      !!config.preparation && !!packWords && !!fullPack && packWords.length < fullPack.length,
    examples:
      introduced && fullPack && packWords
        ? availablePackExamples(examples, fullPack, packWords)
        : examples,
    packWords: generationScope,
    matchingScope,
    requirementWords: introduced ? fullPack : undefined,
    answerWords: answerWords(words, introduced, packWords),
  };
  const questions = continuesRotation(config)
    ? rotationQuestions(
        pool,
        config,
        seed,
        latest?.vocabularyId,
        evidence,
        askedThisRound(config.packIds[0], pool, await sessionsInTransaction(db), attempts),
      )
    : generateQuestions(pool, config, seed, latest?.vocabularyId, evidence);
  return {
    config,
    questions,
    library: { words, attempts, examples, credits, dismissals, metrics },
  };
}

/**
 * The words the current round of a learned pack's practice has asked already: every word is asked
 * once, over as many sessions as it takes, before a new round begins. Read from the answers, so
 * unlimited sessions count too, a word planned but not reached stays due, and a word added later
 * is due at once.
 */
export function askedThisRound(
  packId: string,
  words: readonly Word[],
  sessions: readonly SavedSession[],
  attempts: Evidence,
  except?: string,
) {
  const practices = new Set(
    sessions.flatMap(({ id, config }) =>
      id !== except && rotatesPack(config) && config.packIds[0] === packId ? [id] : [],
    ),
  );
  const asked = new Set<string>();
  if (!practices.size) return asked;
  const history = groupAttempts(attempts);
  const answers = words
    .flatMap(({ id }) => history.get(id) ?? [])
    .filter((a) => practices.has(a.sessionId) && initialRetrieval(a))
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  for (const { vocabularyId } of answers) {
    asked.add(vocabularyId);
    if (asked.size === words.length) asked.clear();
  }
  return asked;
}
/** One question in this many goes to a missed or difficult word the current round already asked. */
const WEAK_SHARE = 5;
/**
 * The questions of a counted session of a learned pack: the words the current round has not asked,
 * weakest first, and then the next round. Up to one in five returns early to words that were
 * missed last time or are difficult, so weak words come more often and strong ones always come.
 */
function rotationQuestions(
  pool: Word[],
  config: Config,
  seed: number,
  previous: string | undefined,
  evidence: GenerationEvidence,
  asked: ReadonlySet<string>,
) {
  const due = pool.filter(({ id }) => !asked.has(id));
  const generate = (
    words: Word[],
    count: number,
    last: string | undefined,
    planned: Question[],
  ) => {
    const { reviewed, asked: exercises } = sessionCoverage(planned);
    return generateQuestions(words, { ...config, count }, seed + planned.length, last, {
      ...evidence,
      asked: exercises,
      reviewed: new Map(
        words.map(({ id }) => [id, Number(asked.has(id)) + (reviewed.get(id) ?? 0)]),
      ),
    });
  };
  const early: Question[] = [];
  const share = Math.floor(config.count / WEAK_SHARE);
  if (share && due.length >= config.count - share && due.length < pool.length) {
    const history = groupAttempts(evidence.attempts ?? []);
    const done = pool.filter(({ id }) => asked.has(id));
    const missed = missedExercises(
      history,
      done.map(({ id }) => id),
    );
    const weak = done
      .map((word) => ({
        word,
        metrics:
          evidence.metrics?.get(word.id) ??
          wordMetrics(history.get(word.id) ?? [], evidence.dismissals?.get(word.id)),
      }))
      .filter(({ word, metrics }) => missed.has(word.id) || effectiveDifficulty(word, metrics))
      .sort((a, b) => (a.metrics.last ?? '').localeCompare(b.metrics.last ?? ''))
      .slice(0, share)
      .map(({ word }) => word);
    while (weak.length > plannedCount(early)) {
      const left = weak.filter(
        ({ id }) => !early.some((q) => scoredTargets(q).some((word) => word.id === id)),
      );
      if (!left.length) break;
      const next = generate(left, left.length, undefined, early);
      if (!next.length) break;
      early.push(...next);
    }
  }
  const questions: Question[] = [];
  const wanted = config.count - plannedCount(early);
  while (plannedCount(questions) < wanted) {
    const last = questions.at(-1)?.targets.at(-1)?.id ?? previous;
    const batch = generate(pool, wanted - plannedCount(questions), last, questions);
    if (!batch.length) break;
    questions.push(...batch);
  }
  // Spread the early ones, never next to another question of the same word.
  const gap = Math.max(1, Math.floor(questions.length / (early.length + 1)));
  early.forEach((question, i) => questions.splice((i + 1) * gap + i, 0, question));
  return questions;
}

/** The difficult words the session's own scope holds as it starts, as its results count them. */
async function difficultCount(
  session: Session,
  {
    words,
    attempts,
    examples,
    credits,
    dismissals,
    metrics,
  }: Omit<Awaited<ReturnType<typeof planSession>>['library'], 'metrics' | 'attempts'> &
    Pick<GenerationEvidence, 'metrics'> & { attempts: Evidence },
) {
  const { config } = session;
  if (config.mode && config.mode !== 'practice') return undefined;
  const packId = packSessionId(session);
  let allowed: Set<string> | undefined;
  if (packId) {
    const learning = await db.packLearning.get(packId);
    const members = words.filter((word) => !word.archived && word.packIds.includes(packId));
    const groupId = config.isolated
      ? config.preparationGroupId
      : packProgression(
          packId,
          members,
          learning,
          await sessionsInTransaction(db),
          attempts,
          examples,
          undefined,
          credits,
        ).group?.id;
    allowed = difficultScope(learning, groupId).introduced;
  } else if (config.packIds.length)
    allowed = introducedInPacks(
      words,
      await db.packLearning.bulkGet(config.packIds),
      config.packIds,
    );
  return selectPool(
    allowed ? words.filter((word) => allowed.has(word.id)) : words,
    attempts,
    packId
      ? packDifficultConfig(config, packId)
      : difficultPracticeConfig(config, config.packIds, config.wordIds),
    metrics,
    dismissals,
  ).length;
}

/** Preview of a new official exam: the seed to begin it with and its sections (D14). */
export function previewOfficialExam(
  base: Config,
  packId: string,
  members: Word[],
  contents: string,
) {
  const seed = Math.floor(Math.random() * 2 ** 31);
  return db.transaction('r', db.library, async () => {
    const { questions } = await planSession(
      finalExamConfig(base, packId, members),
      { packId, contents },
      undefined,
      seed,
    );
    return { seed, sections: examSections(questions) };
  });
}

/** Whether the planned questions can recover something or only practice the words. */
function recoveryMode(
  questions: Question[],
  attempts: Evidence,
  dismissals: Dismissals,
): Session['recovery'] {
  const grouped = groupAttempts(attempts);
  return questions.some((question) =>
    scoredTargets(question).some((word) =>
      practicesDifficulty(
        word,
        question.exercise,
        wordMetrics(grouped.get(word.id) ?? [], dismissals.get(word.id)),
      ),
    ),
  )
    ? 'targeted'
    : 'practice';
}

async function createSession(
  input: Config,
  persistPreferences: boolean,
  officialExam?: Session['officialExam'],
  targetExercises?: GenerationEvidence['targetExercises'],
  examPlan?: { seed: number; sections: ExamState['sections'] },
  activity?: Session['activity'],
) {
  const seed = examPlan?.seed ?? Math.floor(Math.random() * 2 ** 31);
  // A Dexie promise keeps the transaction zone across the native async plan (PrematureCommit).
  const { config, questions, library } = await Dexie.Promise.resolve(
    planSession(input, officialExam, targetExercises, seed),
  );
  const sections = officialExam && examSections(questions);
  // The exam that begins is the one the entrance showed; a changed library needs a new look.
  if (examPlan && JSON.stringify(sections) !== JSON.stringify(examPlan.sections))
    throw new Error('The exam plan changed. Review it again before you begin.');
  const session: Session = {
    // Isolation is part of the identity, so no client or transfer can lose it (D10).
    id: config.isolated ? `${ISOLATED_SESSION_PREFIX}${uid()}` : uid(),
    officialExam: officialExam && { packId: officialExam.packId, contents: officialExam.contents },
    exam: sections && { policy: 'sections-v1', sections, responses: {}, entered: [] },
    config,
    seed,
    startedAt: now(),
    status: 'active',
    questions,
    index: 0,
    resolved: [],
    hintedQuestionIds: [],
    planned: plannedCount(questions),
    activity,
  };
  session.difficultAtStart = await Dexie.Promise.resolve(difficultCount(session, library));
  if (!activity) delete session.activity;
  if (session.difficultAtStart === undefined) delete session.difficultAtStart;
  if (config.isolated)
    session.recovery = recoveryMode(questions, library.attempts, library.dismissals);
  await db.transaction('rw', [db.sessions, db.settings, db.undoCheckpoints, db.packs], async () => {
    if (
      await db.sessions
        .where('status')
        .equals('active')
        .filter((s) => !s.guided)
        .count()
    )
      throw new Error(
        'An ordinary practice or assessment is paused. Open Practice to resume it or use Finish session; guided pack progress is saved separately.',
      );
    await db.undoCheckpoints.delete('practice');
    const packId = packSessionId(session);
    if (packId) await touchPackActivity([packId]);
    if (
      persistPreferences &&
      (!config.mode || config.mode === 'practice') &&
      !config.wordIds &&
      !config.weakSkill
    )
      await db.settings.update('user', {
        config: {
          ...config,
          preferredExercises: undefined,
          preferredRecallDirections: undefined,
          isolated: undefined,
        },
      });
    // Last write of creation: the plan and all eligibility checks succeeded.
    if (session.exam) {
      const limitMs = examLimit(session.exam.sections);
      session.exam.timing = {
        policy: timingPolicy,
        limitMs,
        state: 'running',
        deadline: Date.now() + limitMs,
      };
    }
    await db.sessions.add(session);
  });
  return session;
}
export async function submitAnswer(
  sessionId: string,
  targetId: string,
  answer: string,
  options: {
    hint: boolean;
    audioAssisted?: boolean;
    durationMs: number;
    result?: 'skipped' | 'revealed';
    assessment?: Attempt['assessment'];
    known?: boolean;
    questionId?: string;
    revision?: number;
  },
): Promise<Attempt | undefined> {
  return db.transaction('rw', db.library, async () => {
    const s = await db.sessions.get(sessionId);
    if (!s || s.status !== 'active' || s.feedback || s.resolved.includes(targetId)) return;
    // Sectioned exams save editable responses instead of attempts (examSession.ts).
    if (sectionedExam(s)) return;
    const q = s.questions[s.index];
    if (q.exercise === 'en-ja-type' && hasLegacyPracticeQuestions(s)) {
      await resumeLegacyPractice(s.id);
      return;
    }
    if (
      (options.questionId && options.questionId !== q.id) ||
      (options.revision !== undefined && options.revision !== (s.revision ?? 0))
    )
      return;
    const target = q.targets.find((t) => t.id === targetId);
    if (!target) return;
    if ((options.result === 'revealed' || options.hint) && protectedAnswers(s.config)) return;
    if (options.assessment && q.exercise !== 'mental') return;
    if (q.exercise === 'mental' && (!options.assessment || !s.mentalRevealedIds?.includes(q.id)))
      return;
    if (
      q.exercise === 'matching' &&
      q.choices.length &&
      !options.result &&
      (!q.choices.some((c) => c.id === answer) ||
        (s.config.mode && s.config.mode !== 'practice'
          ? s.matchingChosenIds?.includes(answer)
          : s.resolved.includes(answer)))
    )
      return;
    if (options.known && q.exercise !== 'introduction') return;
    const self = q.exercise === 'mental' || q.exercise === 'introduction';
    // Classified by the tested skill like audio (A26); interrupted sessions use the current rule.
    const readingAssisted =
      readingIsAssistance(q) &&
      canShowReading(q, s.config) &&
      (automaticReading(q, s.config) ||
        !!s.readingRevealedKeys?.includes(readingKey(q.id, targetId)));
    const correct = self ? false : registry[q.exercise].evaluate(q, answer, target);
    if (
      !correct &&
      !options.result &&
      !protectedAnswers(s.config) &&
      !s.hintedQuestionIds.includes(q.id)
    ) {
      const message = correction(q, answer);
      if (message) {
        await db.sessions.update(s.id, {
          hintedQuestionIds: [...s.hintedQuestionIds, q.id],
          formGuidance: { questionId: q.id, message },
          revision: (s.revision ?? 0) + 1,
        });
        return;
      }
    }
    const earlier = await db.attempts
      .where('[sessionId+questionId+vocabularyId]')
      .equals([sessionId, q.id, targetId])
      .count();
    const corrective = q.phase === 'corrective' || earlier > 0;
    const equivalent =
      !!correct &&
      !!q.equivalents?.some((e) => japanese(e, q.acceptKana) === japanese(answer, q.acceptKana));
    const attempt: Attempt = {
      id: uid(),
      sessionId,
      vocabularyId: targetId,
      questionId: q.id,
      exampleId: q.example && contextualExercise(q.exercise) ? q.example.id : undefined,
      contextKey: q.example && contextualExercise(q.exercise) ? contextKey(q.example) : undefined,
      exercise: q.exercise,
      progressionPolicy: 'skills-v1',
      preparationSupport: q.matchingSupportIds?.includes(targetId) || undefined,
      variant:
        q.exercise === 'mental'
          ? q.recallDirection
            ? `mental-${q.recallDirection}`
            : 'mental-meaning-reading'
          : q.exercise,
      recallDirection: q.exercise === 'mental' ? (q.recallDirection ?? 'meaning') : undefined,
      skill: q.skill,
      prompt: q.exercise === 'matching' ? target.japanese : q.prompt,
      expected: q.exercise === 'matching' ? target.meanings : q.expected,
      answer: q.choices.find((c) => c.id === answer)?.label ?? answer,
      targetReading: target.reading,
      result:
        q.exercise === 'mental'
          ? 'self-assessed'
          : q.exercise === 'introduction'
            ? 'studied'
            : (options.result ?? (correct ? 'correct' : 'incorrect')),
      automaticResult: self || options.result ? undefined : correct ? 'correct' : 'incorrect',
      hint: options.hint || s.hintedQuestionIds.includes(q.id),
      reveal: options.result === 'revealed',
      durationMs: Math.max(0, options.durationMs),
      timestamp: now(),
      phase:
        q.phase === 'introduction'
          ? 'introduction'
          : corrective
            ? 'corrective'
            : q.phase === 'followup'
              ? 'followup'
              : 'initial',
      readingAssisted,
      // Sessions interrupted before F02 may hold keys for meaning exercises; classify them
      // by the current rule like live playback.
      audioAssisted:
        audioIsAssistance(s, q, targetId) &&
        (!!s.audioAssistedKeys?.includes(readingKey(q.id, targetId)) ||
          (!protectedAnswers(s.config) &&
            !!options.audioAssisted &&
            (['word', 'sentence', 'option'] as const).some((kind) =>
              audioEligibility(s, q, targetId, kind),
            ))),
      contextualVariant:
        q.contextualVariant ??
        (['sentence-completion', 'sentence-choice'].includes(q.exercise)
          ? 'translation'
          : undefined),
      assessment: options.assessment,
      known: options.known,
      equivalent,
      ...(q.choices.length && !correct && !options.result ? { distractorId: answer } : {}),
    };
    const checkpoint = await answerCheckpoint(s, attempt.id);
    await db.attempts.add(attempt);
    const memberships = (await db.words.get(targetId))?.packIds ?? [];
    if (deferredExam(s.config)) await recordPackUnlocks(memberships, targetId);
    else await recordUnlocksForAttempt(attempt, memberships);
    const resolved =
      q.exercise !== 'matching' ||
      correct ||
      options.result ||
      (s.config.mode !== 'practice' && s.config.mode !== undefined)
        ? [...s.resolved, targetId]
        : s.resolved;
    let questions = s.questions;
    const initialTargets = plannedCount(
      questions.filter(
        (question) => question.phase !== 'corrective' && question.phase !== 'followup',
      ),
    );
    const addedTargets = plannedCount(
      questions.filter(
        (question) => question.phase === 'corrective' || question.phase === 'followup',
      ),
    );
    // A shared finite addition budget includes introduction follow-ups and correction.
    const additionAvailable = addedTargets < Math.ceil(initialTargets / 4);
    if (
      q.exercise === 'introduction' &&
      additionAvailable &&
      s.config.adaptive &&
      !s.config.preparation &&
      (!s.config.mode || s.config.mode === 'practice')
    ) {
      const position = s.index + (s.config.retryGap ?? 3) + 1;
      if (
        position < questions.length &&
        !questions.some((x) => x.phase === 'corrective' && x.targets[0].id === targetId)
      ) {
        const pool = [
          ...new Map(s.questions.flatMap((x) => x.targets).map((w) => [w.id, w])).values(),
        ];
        const preferred =
          options.known || !registry['ja-en-choice'].eligible(target, pool)
            ? s.config.objective === 'production'
              ? 'word-building'
              : 'ja-en-type'
            : 'ja-en-choice';
        // The follow-up check uses a selected exercise (AUD-01): the usual one when selected,
        // otherwise the first selected exercise this word can take, otherwise none.
        const permitted = permittedExercises(s.config).filter(
          (id) => id !== 'matching' && id !== 'introduction',
        );
        const id = permitted.includes(preferred)
          ? preferred
          : permitted.find((candidate) => exerciseEligible(candidate, target, pool, s.config, []));
        const followup =
          id &&
          registry[id].generate(
            target,
            id === 'word-building'
              ? eligibleTileWords(
                  pool,
                  new Set((await db.attempts.orderBy('vocabularyId').uniqueKeys()).map(String)),
                )
              : pool,
            seeded(s.seed + s.index),
            { ...s.config, mentalDirection: 'meaning' },
            1,
          );
        if (followup) {
          attachExample(followup, followup.targets[0], q.example ? [q.example] : []);
          followup.phase = 'followup';
          followup.retryOf = q.id;
          questions = [...questions.slice(0, position), followup, ...questions.slice(position)];
        }
      }
    }
    const retryable = s.config.mode === 'practice' || !s.config.mode;
    const isolated = isolatedSessionId(s.id);
    // Difficult practice retries failures, reveals and failed or partial Mental recall ratings;
    // a correct answer, assisted or not, never adds one.
    const needsRetry = isolated
      ? !attempt.preparationSupport &&
        (attempt.result === 'incorrect' ||
          attempt.result === 'revealed' ||
          (!!attempt.assessment && attempt.assessment !== 'knew'))
      : q.exercise !== 'matching' && difficulty(attempt);
    if (
      retryable &&
      additionAvailable &&
      q.exercise !== 'introduction' &&
      q.exercise !== 'en-ja-type' &&
      (isolated || q.exercise !== 'context-meaning') &&
      needsRetry &&
      (s.config.maxRetries ?? 0) > 0
    ) {
      const priorRetries = questions.filter(
        (x) => x.phase === 'corrective' && scoredTargets(x).some(({ id }) => id === targetId),
      ).length;
      const gap = s.config.retryGap ?? 3;
      const afterGap = s.index + gap + 1;
      const position = isolated ? Math.min(afterGap, questions.length) : afterGap;
      // Use the available gap near the end of difficult practice. Never insert an immediate
      // repeat or fabricate questions to create space after the last one.
      // Another failed pair of the same board joins its pending retry board instead of
      // repeating the board back to back (v0.15.3 review).
      const pendingBoard =
        q.exercise === 'matching'
          ? questions.findIndex((x, i) => i > s.index && x.retryOf === q.id)
          : -1;
      if (pendingBoard >= 0) {
        const board = questions[pendingBoard];
        if (board.matchingSupportIds?.includes(targetId))
          questions = questions.map((x, i) =>
            i === pendingBoard
              ? { ...x, matchingSupportIds: x.matchingSupportIds!.filter((id) => id !== targetId) }
              : x,
          );
      } else if (
        priorRetries < (s.config.maxRetries ?? 0) &&
        position > s.index + 1 &&
        (isolated || position < questions.length)
      ) {
        let retry = structuredClone(q);
        if (q.exercise === 'matching')
          retry.matchingSupportIds = q.targets
            .filter(({ id }) => id !== targetId)
            .map(({ id }) => id);
        if (q.exercise === 'sentence-completion' || q.exercise === 'sentence-choice') {
          // A retry is a new question, so it uses the current translation variant (A19).
          const config = { ...s.config, contextualVariant: 'translation' as const };
          const scope = await choiceScope(s, q.exercise, [target]);
          const alternatives = (
            await db.examples.where('vocabularyIds').equals(targetId).toArray()
          ).filter(
            (e) =>
              e.id !== q.example?.id &&
              (!scope.available || scope.available.has(e.id)) &&
              registry[q.exercise].eligible(target, scope.words, [e]),
          );
          if (alternatives.length)
            retry = registry[q.exercise].generate(
              target,
              scope.words,
              seeded(s.seed + s.index + 1),
              config,
              1,
              alternatives,
              scope.answers,
              scope.examples,
            );
          // Reusing the original sentence still makes a new translation question.
          else retry.contextualVariant = 'translation';
        }
        retry.id = uid();
        retry.phase = 'corrective';
        retry.retryOf = q.id;
        // Vary choice positions while retaining the authored answers and failed skill.
        if (retry.choices.length > 1) retry.choices = [...retry.choices.slice(1), retry.choices[0]];
        questions = [...questions.slice(0, position), retry, ...questions.slice(position)];
      }
    }
    const nextSession: Session = {
      ...s,
      resolved,
      feedback: attempt,
      questions,
      revision: (s.revision ?? 0) + 1,
      matchingChosenIds:
        q.exercise === 'matching' &&
        s.config.mode &&
        s.config.mode !== 'practice' &&
        !options.result
          ? [...(s.matchingChosenIds ?? []), answer]
          : s.matchingChosenIds,
      matchingResults:
        q.exercise === 'matching' && resolved.includes(targetId)
          ? {
              ...s.matchingResults,
              [targetId]: {
                choiceId: options.result ? undefined : answer,
                result: options.result ?? (correct ? 'correct' : 'incorrect'),
              },
            }
          : s.matchingResults,
      planned: plannedCount(questions),
    };
    // A partial matching board continues immediately. Persist only its final visible state.
    const continuingBoard =
      q.exercise === 'matching' &&
      options.result !== 'revealed' &&
      resolved.length < q.targets.length;
    if (continuingBoard) delete nextSession.feedback;
    await db.sessions.put(nextSession);
    const packId = packSessionId(s);
    if (packId) await touchPackActivity([packId]);
    const immediate =
      !continuingBoard &&
      (deferredExam(s.config) || q.exercise === 'mental' || q.exercise === 'introduction');
    const saved = immediate ? await advanceSaved(nextSession) : nextSession;
    if (checkpoint)
      await db.undoCheckpoints.put({
        ...checkpoint,
        expectedSession: saved ?? (await db.sessions.get(s.id)),
      });
    return attempt;
  });
}
export async function advance(sessionId: string, feedbackId?: string) {
  return db.transaction('rw', db.library, async () => {
    const s = await db.sessions.get(sessionId);
    if (!s || s.status !== 'active' || !s.feedback) return;
    if (feedbackId && feedbackId !== s.feedback.id) return;
    const saved = await advanceSaved(s);
    await sealSession(s, saved);
  });
}
/** Leaves the resolved current question: the next one, the next batch or the results. */
export async function advanceSaved(s: Session) {
  const q = s.questions[s.index];
  if (s.resolved.length < q.targets.length) {
    await db.sessions.update(s.id, { feedback: undefined });
    return;
  }
  if (isolatedSessionId(s.id) && !s.config.unlimited) {
    const { questions, recovery } = await difficultQueue(s);
    if (questions !== s.questions || recovery !== s.recovery) {
      s = { ...s, questions, recovery, planned: plannedCount(questions) };
      if (s.index + 1 >= questions.length) {
        // Nothing in scope is left to recover: the practice ends here (v0.16.5).
        await db.sessions.update(s.id, { questions, recovery, planned: s.planned });
        await finishSession(s.id);
        return;
      }
    }
  }
  if (s.index + 1 < s.questions.length) {
    let questions = s.questions;
    let next = questions[s.index + 1];
    if (s.config.preparation) {
      const savedPackWordIds = sessionWordIds(questions);
      const fullPack = (
        await db.words.where('packIds').equals(s.config.packIds[0]).toArray()
      ).filter((word) => !word.archived);
      const introduced = await sessionIntroductions(s.config);
      const packWords = introduced ? fullPack.filter((word) => introduced.has(word.id)) : fullPack;
      const members = new Map(packWords.map((word) => [word.id, word]));
      const eligible = packExerciseEligibility(fullPack);
      const available = packWords === fullPack ? eligible : packExerciseEligibility(packWords);
      const matchingWords = packWords.filter((word) => savedPackWordIds.has(word.id));
      const credits = await readCredits(db.metadata);
      const prefix = questions.slice(0, s.index + 1);
      const pending = questions.slice(s.index + 1);
      while (pending.length) {
        next = pending[0];
        const targets = next.targets.filter(
          (target) => !next.matchingSupportIds?.includes(target.id),
        );
        const ids = targets.map((target) => target.id);
        const [attempts, examples] = await Promise.all([
          db.attempts.where('vocabularyId').anyOf(ids).toArray(),
          db.examples.where('vocabularyIds').anyOf(ids).distinct().toArray(),
        ]);
        const grouped = groupAttempts(attempts);
        const authored = availablePackExamples(examples, fullPack, packWords);
        const entries = ids.flatMap((id) => {
          const word = members.get(id);
          if (!word) return [];
          const progress = preparationSkills(
            word,
            grouped.get(id) ?? [],
            examples,
            eligible,
            creditFor(credits, id),
          );
          const remaining = [...progress.remaining, ...progress.optional].filter(
            (id) =>
              available(id, word, authored) &&
              (id !== 'matching' || registry.matching.eligible(word, matchingWords)),
          );
          return remaining.length ? [{ word, remaining }] : [];
        });
        if (
          targets.length === entries.length &&
          entries.every((entry) =>
            entry.remaining.some((id) => id === replacementExercise(next.exercise)),
          )
        )
          break;
        pending.shift();
        // Keep still-pending targets from a partially obsolete matching round.
        if (next.exercise === 'matching') {
          const remaining = new Set(
            entries
              .filter((entry) => entry.remaining.includes('matching'))
              .map((entry) => entry.word.id),
          );
          const retained = next.targets.filter((target) => remaining.has(target.id));
          if (retained.length && next.targets.every((target) => members.has(target.id))) {
            const support = next.targets.filter((target) => !remaining.has(target.id));
            pending.unshift({ ...next, matchingSupportIds: support.map((target) => target.id) });
            break;
          }
        }
      }
      questions = await preparationRefill(s, [...prefix, ...pending]);
      next = questions[s.index + 1];
      if (!next) {
        await db.sessions.update(s.id, {
          questions,
          planned: plannedCount(questions),
        });
        await finishSession(s.id);
        return;
      }
    }
    if (
      s.config.adaptive &&
      // The queue above already follows a difficult-word practice's evidence.
      !isolatedSessionId(s.id) &&
      !s.config.preparation &&
      !s.config.guidedCheck &&
      next.exercise !== 'word-building' &&
      next.exercise !== 'en-ja-type' &&
      next.exercise !== 'context-meaning' &&
      (!s.config.mode || s.config.mode === 'practice') &&
      (next.phase === 'initial' || next.phase === 'introduction' || next.phase === 'followup') &&
      next.targets.length === 1
    ) {
      const target = next.targets[0];
      const history = await db.attempts.where('vocabularyId').equals(target.id).toArray();
      if (history.length) {
        const pool = [
          ...new Map(questions.flatMap((q) => q.targets).map((w) => [w.id, w])).values(),
        ];
        const examples = await db.examples.where('vocabularyIds').equals(target.id).toArray();
        // Only the selected exercises and only the current Mental recall (AUD-01, AUD-06).
        const adaptiveConfig: Config = {
          ...currentExercises(s.config),
          mentalDirection: 'meaning',
        };
        const candidates = permittedExercises(adaptiveConfig).filter(
          (id) => id !== 'matching' && id !== 'introduction',
        );
        const scope =
          examples.length && candidates.includes('sentence-choice')
            ? await choiceScope(s, 'sentence-choice', pool)
            : undefined;
        const permitted = candidates.filter((id) =>
          exerciseEligible(
            id,
            target,
            id === 'sentence-choice' && scope ? scope.words : pool,
            adaptiveConfig,
            id === 'sentence-choice' && scope?.available
              ? examples.filter((e) => scope.available!.has(e.id))
              : examples,
          ),
        );
        const chosen = permitted.length
          ? chooseAdaptive(
              target,
              permitted,
              adaptiveConfig,
              history,
              seeded(s.seed + s.index + 1),
              questions.slice(Math.max(0, s.index - 2), s.index + 1).map((q) => q.exercise),
            )
          : undefined;
        if (chosen && chosen !== next.exercise) {
          const words =
            chosen === 'word-building'
              ? eligibleTileWords(
                  pool,
                  new Set((await db.attempts.orderBy('vocabularyId').uniqueKeys()).map(String)),
                )
              : chosen === 'sentence-choice' && scope
                ? scope.words
                : pool;
          const replacement = registry[chosen].generate(
            target,
            words,
            seeded(s.seed + s.index + 1),
            adaptiveConfig,
            1,
            nextContextExamples(
              chosen,
              target,
              chosen === 'sentence-choice' && scope?.available
                ? examples.filter((e) => scope.available!.has(e.id))
                : examples,
              history,
              new Map(),
              words,
            ),
            // The same answer pool as the session's initial questions (AUD-12).
            chosen === 'reading' || chosen === 'ja-en-choice' || chosen === 'sentence-completion'
              ? words
              : await sessionAnswerWords(s.config, await libraryWords()),
            scope?.examples,
          );
          attachExample(replacement, target, examples);
          replacement.phase = next.phase === 'followup' ? 'followup' : 'initial';
          replacement.retryOf = next.retryOf;
          questions = [...questions];
          questions[s.index + 1] = replacement;
        }
      }
    }
    // All callers already hold the complete current session in this write transaction.
    // Avoid update's extra read and use this very snapshot to seal Undo.
    const saved: Session = {
      ...s,
      questions,
      planned: plannedCount(questions),
      index: s.index + 1,
      resolved: [],
      matchingChosenIds: [],
      matchingResults: {},
    };
    delete saved.feedback;
    await db.sessions.put(saved);
    return saved;
  }
  if (s.config.unlimited) {
    const [words, attempts, examples, credits, dismissals] = await Promise.all([
      libraryWords(),
      historyInTransaction(db),
      allRows(db.examples),
      readCredits(db.metadata),
      readDismissals(db.metadata),
    ]);
    const fullPack = scopedMembers(words, s.config) ?? [];
    const introduced = await sessionIntroductions(s.config, words);
    const packWords = introduced ? fullPack.filter((word) => introduced.has(word.id)) : fullPack;
    const pool = selectPool(
      introduced ? packWords : words,
      attempts,
      s.config,
      undefined,
      dismissals,
    );
    if (!pool.length) {
      await finishSession(s.id);
      return;
    }
    const rotation = rotatesPack(s.config);
    const savedPackWordIds =
      isPackPractice(s.config) && !rotation ? sessionWordIds(s.questions) : undefined;
    const usableIds = new Set(
      pool.filter((w) => !savedPackWordIds || savedPackWordIds.has(w.id)).map((w) => w.id),
    );
    // Only carry the unfinished coverage cycle into the next batch.
    const covered = new Set<string>();
    for (const question of s.questions)
      if (question.phase !== 'corrective' && question.phase !== 'followup')
        for (const w of question.targets) {
          if (!usableIds.has(w.id) || question.matchingSupportIds?.includes(w.id)) continue;
          if (covered.size === usableIds.size) covered.clear();
          covered.add(w.id);
        }
    try {
      const next = generateQuestions(
        pool,
        // An older client may have dropped the request flag; the session ID keeps it (D10).
        isolatedSessionId(s.id) ? { ...s.config, isolated: true } : s.config,
        s.seed + s.questions.length,
        q.targets.at(-1)?.id,
        {
          attempts,
          credits,
          dismissals,
          examples: introduced ? availablePackExamples(examples, fullPack, packWords) : examples,
          savedPackWordIds,
          ...(rotation ? sessionCoverage(s.questions) : { covered: [...covered] }),
          packWords: introduced || isPackPractice(s.config) ? packWords : undefined,
          matchingScope:
            introduced || isPackPractice(s.config)
              ? packWords
              : selectPool(words, [], { ...s.config, selection: 'random', weakSkill: undefined }),
          answerWords: answerWords(words, introduced, packWords),
        },
      );
      await db.sessions.update(s.id, {
        questions: [...s.questions, ...next],
        planned: plannedCount([...s.questions, ...next]),
        index: s.index + 1,
        resolved: [],
        matchingChosenIds: [],
        matchingResults: {},
        feedback: undefined,
      });
    } catch (error) {
      if (error instanceof Error && /eligible|matching|one-pair/i.test(error.message))
        await finishSession(s.id);
      else throw error;
    }
  } else {
    if (deferredExam(s.config)) await db.sessions.update(s.id, { feedback: undefined });
    await finishSession(s.id);
  }
}
/**
 * The pending questions of a difficult-word practice after each answer. A targeted practice
 * (issue #24) follows every skill: a question that can no longer advance a recovery leaves, also
 * as a scored matching pair (it stays only as a support pair), and its place goes to a question
 * that can, from the words of the session's scope. With none left the practice ends after the
 * current question. A pending retry stays while its own skill is still being recovered. A
 * practice with nothing to recover keeps its words while they are difficult (v0.16.5) and becomes
 * targeted once something can recover. Answered questions never change.
 */
async function difficultQueue(s: Session): Promise<Pick<Session, 'questions' | 'recovery'>> {
  const { questions, recovery } = s;
  const pending = questions.slice(s.index + 1);
  if (!pending.length) return { questions, recovery };
  const ids = [...new Set(pending.flatMap((question) => scoredTargets(question).map((w) => w.id)))];
  const [targets, history, dismissals] = await Promise.all([
    db.words.bulkGet(ids),
    db.attempts.where('vocabularyId').anyOf(ids).toArray(),
    readDismissals(db.metadata),
  ]);
  const grouped = groupAttempts(history);
  const current = new Map(
    targets.flatMap((word) =>
      word
        ? [
            [
              word.id,
              { word, metrics: wordMetrics(grouped.get(word.id) ?? [], dismissals.get(word.id)) },
            ] as const,
          ]
        : [],
    ),
  );
  const filtered = async (
    stays: (state: { word: Word; metrics: ReturnType<typeof wordMetrics> }, q: Question) => boolean,
    recoveryOnly: boolean,
  ) => {
    const prefix = questions.slice(0, s.index + 1);
    const { asked } = sessionCoverage(prefix);
    let freed = 0;
    const kept = pending.flatMap((question) => {
      const scored = scoredTargets(question);
      const remaining = scored.filter(({ id }) => {
        const state = current.get(id);
        if (!state || !stays(state, question)) return false;
        if (question.phase === 'corrective') return true;
        const used = asked.get(id) ?? new Set<ExerciseId>();
        if (used.has(question.exercise)) return false;
        asked.set(id, used.add(question.exercise));
        return true;
      });
      if (question.phase !== 'corrective') freed += scored.length - remaining.length;
      if (!remaining.length) return [];
      if (remaining.length === scored.length) return [question];
      const support = question.targets
        .filter((word) => !remaining.some((other) => other.id === word.id))
        .map((word) => word.id);
      return [{ ...question, matchingSupportIds: support }];
    });
    if (!freed && kept.length === pending.length) return questions;
    const last = kept.at(-1) ?? questions[s.index];
    const refill = freed
      ? await refillQuestions(s, freed, last, { isolated: true }, { recoveryOnly, asked })
      : [];
    return [...questions.slice(0, s.index + 1), ...kept, ...refill];
  };
  // An older client may have dropped the request flag; the session ID keeps it (D10).
  const permitted = permittedExercises({ ...s.config, isolated: true });
  if (
    recovery === 'targeted' ||
    [...current.values()].some(({ word, metrics }) =>
      permitted.some((id) => practicesDifficulty(word, id, metrics)),
    )
  ) {
    const next = await filtered(
      ({ word, metrics }, question) =>
        question.phase === 'corrective'
          ? practicesDifficulty(word, question.exercise, metrics)
          : recoveryExercises(word, permitted, metrics).includes(question.exercise),
      true,
    );
    if (recovery === 'targeted' || next.length > s.index + 1)
      return { questions: next, recovery: 'targeted' };
  }
  return {
    questions: await filtered(({ word, metrics }) => effectiveDifficulty(word, metrics), false),
    recovery,
  };
}
/** Further questions for a running session, from its own scope; none when nothing is left. */
async function refillQuestions(
  s: Session,
  count: number,
  last: Question,
  config: Partial<Config>,
  evidence: Pick<GenerationEvidence, 'asked' | 'recoveryOnly'>,
  /** A counted practice of a learned pack goes on with the rotation after these questions. */
  rotation?: Question[],
) {
  const [words, attempts, examples, credits, dismissals] = await Promise.all([
    libraryWords(),
    historyInTransaction(db),
    allRows(db.examples),
    readCredits(db.metadata),
    readDismissals(db.metadata),
  ]);
  const fullPack = scopedMembers(words, s.config) ?? [];
  const introduced = await sessionIntroductions(s.config, words);
  const packWords = introduced ? fullPack.filter((word) => introduced.has(word.id)) : fullPack;
  const scoped = !!introduced || isPackPractice(s.config);
  const refilled: Config = { ...s.config, ...config, count, unlimited: false };
  const pool = selectPool(scoped ? packWords : words, attempts, refilled, undefined, dismissals);
  if (!pool.length) return [];
  try {
    const seed = s.seed + s.questions.length;
    const previous = last.targets.at(-1)?.id;
    const scope: GenerationEvidence = {
      ...evidence,
      attempts,
      credits,
      dismissals,
      examples: introduced ? availablePackExamples(examples, fullPack, packWords) : examples,
      packWords: scoped ? packWords : undefined,
      requirementWords: refilled.preparation && introduced ? fullPack : undefined,
      matchingScope: scoped
        ? packWords
        : selectPool(words, [], { ...s.config, selection: 'random', weakSkill: undefined }),
      answerWords: answerWords(words, introduced, packWords),
    };
    if (!rotation) return generateQuestions(pool, refilled, seed, previous, scope);
    const asked = askedThisRound(
      s.config.packIds[0],
      pool,
      await sessionsInTransaction(db),
      attempts,
      s.id,
    );
    for (const { id } of rotation.flatMap(scoredTargets)) asked.add(id);
    if (pool.every(({ id }) => asked.has(id))) asked.clear();
    return rotationQuestions(pool, refilled, seed, previous, scope, asked);
  } catch (error) {
    if (error instanceof Error && /eligible|matching|one-pair|No words/i.test(error.message))
      return [];
    throw error;
  }
}

/**
 * Exam preparation that lost planned questions (completed elsewhere, edited or excluded) asks
 * others from the pack instead, so it keeps its length while the pack has open requirements
 * (issue #26). A group's practice keeps its own fixed plan.
 */
export async function preparationRefill(s: Session, questions: Question[]) {
  // A retired exercise in a session saved long ago leaves without a successor, as before.
  const length = (list: Question[]) =>
    plannedCount(list.filter((question) => question.exercise !== 'context-meaning'));
  const lost = length(s.questions) - length(questions);
  const last = questions.at(-1) ?? s.questions[s.index];
  const rotation = continuesRotation(s.config);
  if (lost <= 0 || !last || !(s.config.preparation || rotation) || s.config.preparationGroupId)
    return questions;
  const { asked } = sessionCoverage(questions);
  if (rotation) return [...questions, ...(await refillQuestions(s, lost, last, {}, {}, questions))];
  return [
    ...questions,
    ...(await refillQuestions(s, lost, last, { wordIds: undefined }, { asked })),
  ];
}
export async function revealReading(sessionId: string, questionId: string, targetId: string) {
  return db.transaction('rw', db.sessions, async () => {
    const s = await db.sessions.get(sessionId);
    if (!s || s.status !== 'active' || s.feedback) return;
    const q = s.questions[s.index];
    if (
      q.id !== questionId ||
      !q.targets.some((w) => w.id === targetId) ||
      !canShowReading(q, s.config)
    )
      return;
    await db.sessions.update(s.id, {
      readingRevealedKeys: [
        ...new Set([...(s.readingRevealedKeys ?? []), readingKey(q.id, targetId)]),
      ],
    });
  });
}
export function missedPractice(attempts: Attempt[], base: Config): Config {
  const missed = attempts.filter(difficulty);
  const wordIds = [...new Set(missed.map((a) => a.vocabularyId))];
  const preferredExercises: Record<string, ExerciseId> = {};
  for (const a of missed) {
    preferredExercises[a.vocabularyId] =
      a.exercise === 'matching'
        ? 'ja-en-choice'
        : a.exercise === 'context-meaning'
          ? 'ja-en-type'
          : replacementExercise(a.exercise);
  }
  return {
    ...base,
    selection: 'random',
    packIds: [],
    wordIds,
    weakSkill: undefined,
    adaptive: false,
    mode: 'practice',
    feedbackMode: 'immediate',
    unlimited: false,
    exercises: [
      ...new Set<ExerciseId>([...Object.values(preferredExercises), 'ja-en-type', 'word-building']),
    ],
    preferredExercises,
    // A missed directional Mental recall is practiced as the current Mental recall (AUD-06).
    preferredRecallDirections: undefined,
    count: Math.max(1, wordIds.length),
  };
}
export async function finishSession(id: string, status: 'completed' | 'abandoned' = 'completed') {
  await db.transaction('rw', db.library, async () => {
    const s = await db.sessions.get(id);
    if (!s) return;
    const checkpoint =
      status === 'completed' && s.status === 'active' && s.feedback && manuallyAccepted(s.feedback)
        ? await db.undoCheckpoints.get(undoScope(s))
        : undefined;
    const keepUndo = checkpoint?.session?.id === id && (await canUndo(checkpoint));
    // A sectioned exam finished from any path scores its saved responses exactly once (D14).
    if (status === 'completed' && s.status === 'active' && sectionedExam(s))
      return finalizeSectionedExam(s);
    const result: Partial<Session> = {};
    if (status === 'completed' && s.status === 'active' && !s.officialExam) {
      // Freeze the result with completion. Later edits, imports and marks must not rewrite it.
      const own = await db.attempts.where('sessionId').equals(id).toArray();
      const answered = new Set(own.map((a) => a.vocabularyId));
      const words = [
        ...new Map(
          s.questions
            .flatMap((q) => scoredTargets(q))
            .filter((w) => answered.has(w.id))
            .map((w) => [w.id, w]),
        ).values(),
      ];
      const [attempts, dismissals] = await Promise.all([
        s.difficultAtStart !== undefined
          ? historyInTransaction(db)
          : db.attempts
              .where('vocabularyId')
              .anyOf([...answered])
              .toArray(),
        readDismissals(db.metadata),
      ]);
      result.difficultyChanges = sessionRecoveryChanges(
        id,
        words,
        groupAttempts(attempts),
        dismissals,
      );
      // A paused session can span edits, other sessions and synchronized answers. Recount
      // its original scope once at completion instead of subtracting local corrections.
      if (s.difficultAtStart !== undefined) {
        const [current, examples, credits] = await Promise.all([
          libraryWords(),
          packSessionId(s) ? allRows(db.examples) : [],
          packSessionId(s) ? readCredits(db.metadata) : parseCredits([]),
        ]);
        result.difficultAtEnd = await difficultCount(s, {
          words: current,
          attempts,
          examples,
          credits,
          dismissals,
        });
      }
    }
    await db.sessions.update(id, { status, endedAt: now(), ...result });
    if (keepUndo) await sealSession(s);
  });
}
export function canAcceptManually(s: Session): s is Session & { feedback: Attempt } {
  const a = s.feedback;
  return (
    undoAllowed(s) &&
    !s.officialExam &&
    s.status === 'active' &&
    !!a &&
    !!a.answer.trim() &&
    ((a.result === 'incorrect' && registry[a.exercise].render === 'typing') ||
      (a.result === 'correct' &&
        a.equivalent === true &&
        !a.creditedEquivalent &&
        (a.exercise === 'word-building' || a.exercise === 'en-ja-type'))) &&
    s.questions[s.index]?.id === a.questionId
  );
}

/**
 * The vocabulary or example record a saved alternative changes. Meaning recall stores the answer
 * as one of the word's other accepted answers (v0.16.7, superseding the per-sense choice of
 * AUD-05). It never becomes a meaning, so it is accepted without being shown or prompted.
 */
async function alternativeRecords(
  s: Session,
  a: Attempt,
  value: string,
): Promise<{ word?: Word; example?: Example }> {
  const q = s.questions[s.index];
  if (a.exercise === 'context-meaning' || a.exercise === 'sentence-completion') {
    const example = q.example?.id ? await db.examples.get(q.example.id) : undefined;
    // Do not apply a historical prompt's acceptance to a sentence edited since generation.
    if (!example || JSON.stringify(example) !== JSON.stringify(q.example))
      throw new Error(
        'This example changed during practice. Edit its accepted answers on the Sentences page.',
      );
    const changes =
      a.exercise === 'context-meaning'
        ? { contextMeanings: [...new Set([...(example.contextMeanings ?? []), value])] }
        : {
            segments: example.segments.map((segment) =>
              segment.blank
                ? {
                    ...segment,
                    acceptedAnswers: [...new Set([...segment.acceptedAnswers, value])],
                  }
                : segment,
            ),
            distractors: example.distractors?.filter(
              (d) => japanese(d, true) !== japanese(value, true),
            ),
          };
    return { example: exampleSchema.parse({ ...example, ...changes }) };
  }
  const w = await db.words.get(a.vocabularyId);
  if (a.equivalent) {
    if (!w || w.japanese !== q.targets[0].japanese || w.reading !== q.targets[0].reading)
      throw new Error('The word changed. Check its accepted answers in Vocabulary.');
    const sense = meaningsOf(w).find(
      (item) => item.meaning === q.prompt && (!q.meaningId || item.id === q.meaningId),
    );
    if (!sense) throw new Error('The meaning changed. Check its accepted answers in Vocabulary.');
    if (w.meanings.length > 1 || sense.id) {
      const details = [...(w.meaningDetails ?? [])];
      const existing = details.find((d) => d.id === sense.id);
      const detail = existing ?? { id: uid(), meaning: sense.meaning, acceptedAnswers: [] };
      const next = {
        ...detail,
        acceptedJapanese: [...new Set([...(existing?.acceptedJapanese ?? []), value])],
      };
      if (existing) details[details.indexOf(existing)] = next;
      else details.push(next);
      return { word: { ...w, meaningDetails: details } };
    }
  }
  if (!w) return {};
  if (a.exercise !== 'ja-en-type')
    return {
      word: {
        ...w,
        ...(a.exercise === 'reading'
          ? { readings: [...new Set([...w.readings, value])] }
          : { acceptedJapanese: [...new Set([...w.acceptedJapanese, value])] }),
      },
    };
  // A word-level accepted answer (v0.16.7): entered once for the word, never a meaning or a
  // sense's answer, so sense details, prompts and sentence links are unchanged.
  if (meaningAnswers(w).some((answer) => english(answer) === english(value))) return {};
  const senses = (w.meaningDetails ?? []).filter((detail) => detail.id !== WORD_ANSWERS_ID);
  const meaningDetails = [...senses, ...wordAnswersDetail([...wordAnswers(w), value])];
  return { word: { ...w, meaningDetails } };
}

/**
 * Whether saving this alternative would make a current official exam result of an affected pack
 * outdated: accepted answers are part of the exam content (F03, A29).
 */
export async function alternativeOutdatesExam(sessionId: string, alternative: string) {
  const s = await db.sessions.get(sessionId);
  const value = alternative.trim();
  if (!s || !canAcceptManually(s) || !value) return false;
  const { word, example } = await alternativeRecords(s, s.feedback, value).catch(
    () => ({}) as Awaited<ReturnType<typeof alternativeRecords>>,
  );
  return outdatesCurrentExam({ word, example });
}

export async function acceptManually(sessionId: string, alternative?: string, feedbackId?: string) {
  await db.transaction('rw', db.library, async () => {
    const s = await db.sessions.get(sessionId);
    if (!s || !canAcceptManually(s)) return;
    const a = s.feedback;
    if (feedbackId && feedbackId !== a.id) return;
    const q = s.questions[s.index];
    const value = alternative?.trim();
    if (alternative !== undefined && value !== a.answer.trim()) return;
    const checkpoint = await db.undoCheckpoints.get(undoScope(s));
    const refreshGuard = value && checkpoint?.attemptId === a.id && (await canUndo(checkpoint));
    if (value) {
      const { word, example } = await alternativeRecords(s, a, value);
      if (example) await db.examples.put(example);
      if (word) await db.words.put({ ...word, updatedAt: now() });
    }

    // Keep the original automated verdict while granting ordinary practice credit.
    const updated: Attempt = {
      ...a,
      result: 'correct',
      ...(a.equivalent
        ? { creditedEquivalent: true as const }
        : { automaticResult: 'incorrect' as const }),
      progressionPolicy: 'skills-v1',
    };
    await db.attempts.put(updated);
    await recordUnlocksForAttempt(updated, (await db.words.get(a.vocabularyId))?.packIds ?? []);
    const questions = s.questions.filter(
      (question, i) =>
        i <= s.index ||
        question.phase !== 'corrective' ||
        question.retryOf !== q.id ||
        (!isolatedSessionId(s.id) && difficulty(updated)),
    );
    await db.sessions.update(s.id, {
      feedback: updated,
      questions,
      planned: plannedCount(questions),
    });
    // The explicit vocabulary edit remains saved when the answer itself is undone.
    if (refreshGuard)
      await db.undoCheckpoints.update(undoScope(s), { guard: await readUndoGuard() });
    await sealSession(s);
  });
}
