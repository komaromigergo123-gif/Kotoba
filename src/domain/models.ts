import { z } from 'zod';
import { canBuild, characters } from './characters';
import { shortcutSchema } from '../practice/shortcutPolicy';
export const exerciseIds = [
  'matching',
  'ja-en-choice',
  'en-ja-choice',
  'ja-en-type',
  'en-ja-type',
  'word-building',
  'reading',
  'mental',
  'context-meaning',
  'sentence-completion',
  'sentence-choice',
  'introduction',
] as const;
export type ExerciseId = (typeof exerciseIds)[number];
export const dimensions = [
  'recognition',
  'meaning',
  'production',
  'construction',
  'reading',
  'understanding',
  'contextual',
] as const;
// Legacy skills remain valid in immutable v0.1 snapshots.
export const skillSchema = z.enum([...dimensions, 'recall', 'context']);
export type Skill = z.infer<typeof skillSchema>;
// Plain task names for skill streaks (v0.16.2). Several exercises can share one skill and its
// streak: choices and matching (recognition), Type the meaning and meaning Flashcards (meaning),
// Type the reading and reading Flashcards (reading). Identifiers are unchanged.
export const skillLabels: Record<Skill, string> = {
  recognition: 'Recognizing words',
  meaning: 'Recalling the meaning',
  production: 'Recalling the Japanese',
  construction: 'Building words',
  reading: 'Recalling the reading',
  understanding: 'Understanding sentences',
  contextual: 'Completing sentences',
  recall: 'Legacy recall',
  context: 'Legacy context',
};
const strings = z.array(z.string());
export const objectives = ['comprehension', 'production', 'balanced'] as const;
export type Objective = (typeof objectives)[number];
export const recallDirections = ['meaning', 'production', 'reading'] as const;
export type RecallDirection = (typeof recallDirections)[number];
export const familiaritySchema = z.enum(['familiar', 'partial', 'unfamiliar']);
export const meaningDetailSchema = z.object({
  id: z.string().min(1),
  meaning: z.string().trim().min(1),
  acceptedAnswers: z.array(z.string().trim().min(1)),
  acceptedJapanese: z.array(z.string().trim().min(1)).optional(),
  /** The learner's clarification of this meaning as a prompt (v0.18.0): `promptHint`. */
  promptHint: z.string().trim().min(1).optional(),
});
export const wordSchema = z.object({
  id: z.string().min(1),
  japanese: z.string().trim().min(1),
  reading: z.string().trim().min(1),
  readings: strings.default([]),
  meanings: z.array(z.string().trim().min(1)).min(1),
  meaningDetails: z.array(meaningDetailSchema).optional(),
  acceptedJapanese: strings.default([]),
  notes: z.string().default(''),
  /** The learner's Hide note choice (v0.16.9, D43); absent on older data: `noteVisibility`. */
  notesHidden: z.boolean().optional(),
  source: z.string().default(''),
  tags: strings.default([]),
  packIds: strings.default([]),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  archived: z.boolean().default(false),
  familiarity: familiaritySchema.optional(),
  manuallyDifficult: z.boolean().optional(),
  difficultyRecovery: z.object({ enabled: z.boolean(), markedAt: z.iso.datetime() }).optional(),
});
export type Word = z.infer<typeof wordSchema>;
export const packFolderSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1),
});
export type PackFolder = z.infer<typeof packFolderSchema>;
export const packSchema = z.object({
  folderId: z.string().min(1).optional(),
  lastLearningAt: z.iso.datetime().optional(),
  id: z.string(),
  name: z.string().trim().min(1),
  description: z.string(),
  starter: z.boolean().default(false),
  wordOrder: strings.optional(),
});
export type Pack = z.infer<typeof packSchema>;
export const exampleSchema = z
  .object({
    id: z.string(),
    japanese: z.string(),
    translation: z.string(),
    vocabularyIds: strings,
    segments: z.array(z.object({ text: z.string(), blank: z.boolean(), acceptedAnswers: strings })),
    tiles: strings.optional(),
    meaningId: z.string().min(1).optional(),
    targetVocabularyId: z.string().optional(),
    targetSurface: z.string().optional(),
    contextMeanings: strings.optional(),
    distractors: strings.optional(),
    explanation: z.string().optional(),
    /** The learner's Hide note choice for `explanation` (v0.16.9, D43). */
    explanationHidden: z.boolean().optional(),
    japaneseOnly: z.boolean().optional(),
  })
  .superRefine((e, ctx) => {
    const error = (message: string) => ctx.addIssue({ code: 'custom', message });
    if (e.meaningId && !e.targetVocabularyId) error('A meaning-specific example needs a target.');
    if (e.targetVocabularyId && !e.vocabularyIds.includes(e.targetVocabularyId))
      error('Target must be in vocabulary references.');
    if (
      e.targetVocabularyId &&
      (!e.meaningId || e.targetSurface || e.segments.length) &&
      (!e.targetSurface?.trim() || !e.japanese.includes(e.targetSurface))
    )
      error('Target surface must occur in the sentence.');
    if (
      e.targetVocabularyId &&
      e.segments.length &&
      e.segments.map((s) => s.text).join('') !== e.japanese
    )
      error('Segments must exactly reconstruct the Japanese sentence.');
    if (
      e.targetVocabularyId &&
      e.segments.some(
        (s) =>
          s.blank &&
          (!s.text.trim() || !s.acceptedAnswers.length || s.acceptedAnswers.some((a) => !a.trim())),
      )
    )
      error('Every blank needs text and explicit accepted answers.');
    if (
      e.targetVocabularyId &&
      e.segments.some((s) => s.blank) &&
      (e.segments.filter((s) => s.blank).length !== 1 ||
        e.segments.find((s) => s.blank)?.text !== e.targetSurface)
    )
      error('Contextual completion requires one blank matching the target surface.');
    if (e.distractors?.some((d) => !d.trim())) error('Distractors must contain text.');
    if (e.targetVocabularyId && e.distractors?.length) {
      const fold = (s: string) =>
        s
          .normalize('NFKC')
          .trim()
          .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
      const choices = e.distractors.map(fold);
      const answers = e.segments.flatMap((s) => (s.blank ? s.acceptedAnswers.map(fold) : []));
      if (new Set(choices).size !== choices.length || choices.some((c) => answers.includes(c)))
        error('Distractors must be distinct and cannot overlap accepted blank answers.');
    }
  });
export type Example = z.infer<typeof exampleSchema>;
export const readingDisplaySchema = z.enum(['hidden', 'introductions', 'always']);
export type ReadingDisplay = z.infer<typeof readingDisplaySchema>;
export const inputCategories = ['production', 'reading', 'completion'] as const;
export type InputCategory = (typeof inputCategories)[number];
export const configSchema = z.object({
  packIds: strings,
  selection: z.enum(['random', 'unpracticed', 'weak', 'mixed', 'familiar', 'unfamiliar']),
  count: z.number().int().min(1).max(10000),
  unlimited: z.boolean(),
  exercises: z.array(z.enum(exerciseIds)).min(1),
  furigana: z.boolean(),
  readingDisplay: readingDisplaySchema.optional(),
  contextualVariant: z.enum(['translation', 'japanese-only']).optional(),
  preferredExercises: z.record(z.string(), z.enum(exerciseIds)).optional(),
  preferredRecallDirections: z.record(z.string(), z.enum(recallDirections)).optional(),
  acceptKana: z.boolean(),
  timer: z.boolean(),
  wordIds: strings.optional(),
  objective: z.enum(['comprehension', 'production', 'balanced']).optional(),
  adaptive: z.boolean().optional(),
  preparation: z.boolean().optional(),
  introducedOnly: z.boolean().optional(),
  preparationGroupId: z.string().min(1).optional(),
  packActivity: z.enum(['preparation', 'practice', 'difficult', 'exam']).optional(),
  mode: z.enum(['practice', 'exam', 'assessment']).optional(),
  feedbackMode: z.enum(['immediate', 'deferred']).optional(),
  autoAdvanceMs: z.number().int().min(0).max(10000).optional(),
  retryGap: z.number().int().min(2).max(20).optional(),
  maxRetries: z.number().int().min(0).max(3).optional(),
  weakSkill: z.enum(dimensions).optional(),
  retrieval: z.enum(['typed', 'mental', 'mixed']).optional(),
  mentalDirection: z.enum(recallDirections).optional(),
  mixedNew: z.enum(['less', 'balanced', 'more']).optional(),
  assessmentKind: z.enum(['objective', 'self-assessed']).optional(),
  guidedCheck: z.boolean().optional(),
  /**
   * Requests dedicated difficult-word practice (D10). The session it starts carries the
   * classification in its ID (`isolatedSessionId`); read it from there, not from this field.
   */
  isolated: z.literal(true).optional(),
});
export type Config = z.infer<typeof configSchema>;
export const defaultConfig: Config = {
  packIds: [],
  selection: 'mixed',
  count: 10,
  unlimited: false,
  exercises: ['matching', 'ja-en-choice', 'en-ja-choice', 'ja-en-type', 'word-building', 'reading'],
  furigana: false,
  readingDisplay: 'introductions',
  contextualVariant: 'translation',
  acceptKana: true,
  timer: false,
  objective: 'balanced',
  adaptive: true,
  mode: 'practice',
  feedbackMode: 'immediate',
  autoAdvanceMs: 0,
  retryGap: 3,
  maxRetries: 1,
  retrieval: 'mixed',
  mentalDirection: 'meaning',
  mixedNew: 'balanced',
};
export const questionSchema = z
  .object({
    id: z.string(),
    exercise: z.enum(exerciseIds),
    skill: skillSchema,
    targets: z.array(wordSchema).min(1),
    prompt: z.string(),
    expected: strings,
    choices: z.array(
      z.object({ id: z.string(), label: z.string(), reading: z.string().optional() }),
    ),
    acceptKana: z.boolean(),
    tiles: z.array(z.string().refine((tile) => characters(tile).length === 1)).optional(),
    example: exampleSchema.optional(),
    phase: z.enum(['initial', 'corrective', 'introduction', 'followup']).optional(),
    contextualVariant: z.enum(['translation', 'japanese-only']).optional(),
    retryOf: z.string().optional(),
    equivalents: strings.optional(),
    meaningId: z.string().optional(),
    otherMeanings: strings.optional(),
    /**
     * Tells the word apart from others written alike (v0.17.0): its reading where only the meaning
     * is asked, or the other words' readings where the reading itself is asked. Optional: a client
     * without it shows the plain prompt.
     */
    disambiguation: z
      .object({
        reading: z.string().optional(),
        notReadings: strings.optional(),
        notWords: strings.optional(),
      })
      .optional(),
    matchingSupportIds: strings.optional(),
    recallDirection: z.enum(recallDirections).optional(),
  })
  .refine(
    (q) =>
      q.exercise !== 'word-building' ||
      (q.skill === 'construction' &&
        q.targets.length === 1 &&
        q.choices.length === 0 &&
        !!q.tiles &&
        q.expected.length > 0 &&
        q.expected.every((answer) => canBuild(q.tiles!, japanese(answer)))),
    'Word building needs a buildable answer and a valid tile arrangement.',
  );
export type Question = z.infer<typeof questionSchema>;
/** Scored targets of a question: matching support pairs are practice, not planned questions. */
export const scoredTargets = (question: Question) =>
  question.targets.filter((target) => !question.matchingSupportIds?.includes(target.id));
/** The planned question count: every scored target counts once, support never does. */
export const plannedCount = (questions: Question[]) =>
  questions.reduce((n, question) => n + scoredTargets(question).length, 0);
export const attemptSchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  vocabularyId: z.string(),
  questionId: z.string(),
  exampleId: z.string().optional(),
  contextKey: z.string().optional(),
  exercise: z.enum(exerciseIds),
  variant: z.string(),
  skill: skillSchema,
  prompt: z.string(),
  expected: strings,
  answer: z.string(),
  targetReading: z.string().optional(),
  result: z.enum([
    'correct',
    'incorrect',
    'skipped',
    'revealed',
    'manual',
    'self-assessed',
    'studied',
  ]),
  progressionPolicy: z.enum(['weighted-v1', 'skills-v1']).optional(),
  preparationSupport: z.boolean().optional(),
  automaticResult: z.enum(['correct', 'incorrect']).optional(),
  hint: z.boolean(),
  reveal: z.boolean(),
  durationMs: z.number().nonnegative(),
  timestamp: z.iso.datetime(),
  distractorId: z.string().optional(),
  phase: z.enum(['initial', 'corrective', 'introduction', 'followup']).optional(),
  readingAssisted: z.boolean().optional(),
  audioAssisted: z.boolean().optional(),
  contextualVariant: z.enum(['translation', 'japanese-only']).optional(),
  assessment: z.enum(['did-not-know', 'partial', 'knew']).optional(),
  known: z.boolean().optional(),
  equivalent: z.boolean().optional(),
  creditedEquivalent: z.literal(true).optional(),
  recallDirection: z.enum(recallDirections).optional(),
});
export type Attempt = z.infer<typeof attemptSchema>;
export const manuallyAccepted = (
  a: Pick<Attempt, 'result' | 'automaticResult' | 'creditedEquivalent'>,
) => a.result === 'correct' && (a.automaticResult === 'incorrect' || !!a.creditedEquivalent);
/**
 * An official exam response saved before final submission (D14, format 15). Responses are drafts:
 * they never count as attempts until the exam is submitted, when each is scored exactly once.
 * `skip` is an explicit Skip; a question without a response is unanswered.
 */
export const examResponseSchema = z.object({
  kind: z.enum(['answer', 'skip']),
  answer: z.string(),
  /** Word building: the selected tile positions, so the arrangement is restored exactly. */
  tiles: z.array(z.number().int().nonnegative()).optional(),
  durationMs: z.number().nonnegative(),
  updatedAt: z.iso.datetime(),
});
export type ExamResponse = z.infer<typeof examResponseSchema>;
/** Timed official attempts require format 16. An absent timer preserves earlier exams. */
const budget = z.object({ policy: z.literal('shared-v1'), limitMs: z.number().int().positive() });
const examTimingSchema = z
  .discriminatedUnion('state', [
    budget.extend({ state: z.literal('running'), deadline: z.number().int().positive() }),
    budget.extend({ state: z.literal('paused'), remainingMs: z.number().int().positive() }),
    budget.extend({
      state: z.literal('finished'),
      elapsedMs: z.number().int().nonnegative(),
      expired: z.boolean(),
    }),
  ])
  .refine((t) =>
    t.state === 'paused'
      ? t.remainingMs <= t.limitMs
      : t.state === 'running' ||
        (t.elapsedMs <= t.limitMs && t.expired === (t.elapsedMs === t.limitMs)),
  );
export type ExamTiming = z.infer<typeof examTimingSchema>;
export const examStateSchema = z.object({
  timing: examTimingSchema.optional(),
  policy: z.literal('sections-v1'),
  /** Consecutive sections in question order. */
  sections: z
    .array(z.object({ exercise: z.enum(exerciseIds), count: z.number().int().positive() }))
    .min(1),
  /** Saved responses by question ID. */
  responses: z.record(z.string(), examResponseSchema),
  /** Section indexes whose transition screen the learner has passed. */
  entered: z.array(z.number().int().nonnegative()),
});
export type ExamState = z.infer<typeof examStateSchema>;
export const sessionSchema = z.object({
  id: z.string(),
  guided: z
    .object({
      packId: z.string(),
      groupId: z.string(),
      phase: z.enum(['practice', 'check', 'difficult']),
    })
    .optional(),
  officialExam: z
    .object({
      packId: z.string(),
      contents: z.string(),
      configuration: z.literal('word-building-v1').optional(),
    })
    .optional(),
  exam: examStateSchema.optional(),
  config: configSchema,
  seed: z.number(),
  startedAt: z.iso.datetime(),
  endedAt: z.iso.datetime().optional(),
  status: z.enum(['active', 'completed', 'abandoned']),
  // Explicit historical references to entries permanently removed from the library.
  deletedVocabularyIds: strings.optional(),
  questions: z.array(questionSchema),
  index: z.number().int().nonnegative(),
  resolved: strings,
  hintedQuestionIds: strings.default([]),
  formGuidance: z.object({ questionId: z.string(), message: z.string() }).optional(),
  mentalRevealedIds: strings.optional(),
  readingRevealedKeys: strings.optional(),
  audioAssistedKeys: strings.optional(),
  matchingChosenIds: strings.optional(),
  matchingResults: z
    .record(
      z.string(),
      z.object({
        choiceId: z.string().optional(),
        result: z.enum(['correct', 'incorrect', 'skipped', 'revealed']),
      }),
    )
    .optional(),
  revision: z.number().int().nonnegative().optional(),
  feedback: attemptSchema.optional(),
  planned: z.number().int().nonnegative(),
  /** Which practice activity started it (v0.17.1); absent on earlier sessions. */
  activity: z.enum(['quick', 'custom']).optional(),
  /**
   * Difficult words in the session's scope when it started (v0.17.1), for the change its results
   * show. Absent on earlier sessions, whose results show no change.
   */
  difficultAtStart: z.number().int().nonnegative().optional(),
  difficultAtEnd: z.number().int().nonnegative().optional(),
  difficultyChanges: z
    .array(
      z.object({
        word: wordSchema,
        cleared: z.boolean(),
        newlyDifficult: z.boolean().optional(),
        remaining: strings,
        steps: z.array(
          z.object({
            reason: z.union([skillSchema, z.literal('manual')]),
            label: z.string(),
            before: z.number(),
            after: z.number(),
            status: z.enum(['new', 'recovered', 'progress', 'reset']),
          }),
        ),
      }),
    )
    .optional(),
  /**
   * What a difficult-word practice does (issue #24): `targeted` asks only what can advance a
   * recovery; `practice` had nothing that can recover and only repeats the words. Absent on
   * earlier sessions, which become targeted at their next question when something can recover.
   */
  recovery: z.enum(['targeted', 'practice']).optional(),
});
export type Session = z.infer<typeof sessionSchema>;
export const pronunciationSchema = z.object({
  provider: z.enum(['neural', 'local']).optional(),
  neuralVoice: z.enum(['ja-JP-NanamiNeural', 'ja-JP-KeitaNeural']).optional(),
  enabled: z.boolean().default(true),
  voiceURI: z.string().default(''),
  rate: z.number().min(0.6).max(1.3).default(1),
  autoWord: z.boolean().default(false),
  autoSentence: z.boolean().default(false),
});
export type PronunciationPreferences = z.infer<typeof pronunciationSchema>;
export const defaultPronunciation = pronunciationSchema.parse({});
/** Optional personal daily study reference (v0.14.6); never an obligation or a score. */
export const dailyGoalSchema = z.object({
  enabled: z.boolean(),
  minutes: z.number().int().min(1).max(1440),
});
export type DailyGoal = z.infer<typeof dailyGoalSchema>;
/** Libraries without the preference (every earlier backup and account) read this default. */
export const defaultDailyGoal: DailyGoal = { enabled: true, minutes: 20 };
export const familiarityPolicySchema = z.object({
  auto: z.array(z.enum(exerciseIds)),
  recheck: z.array(z.enum(exerciseIds)),
});
export const settingsSchema = z.object({
  familiarityPolicy: familiarityPolicySchema.optional(),
  id: z.literal('user'),
  theme: z.enum(['dark', 'light', 'system']),
  furigana: z.boolean(),
  readingDisplay: readingDisplaySchema.optional(),
  kanaInput: z
    .object({
      production: z.boolean(),
      reading: z.boolean(),
      completion: z.boolean(),
    })
    .optional(),
  animations: z.boolean(),
  shortcuts: shortcutSchema.optional(),
  lastCapturePackId: z.string().optional(),
  vocabularyTags: strings.optional(),
  automaticBackups: z
    .object({
      enabled: z.boolean().default(false),
      frequencyHours: z.union([z.literal(1), z.literal(24), z.literal(168)]).default(24),
      retain: z.number().int().min(1).max(100).default(14),
    })
    .optional(),
  pronunciation: pronunciationSchema.optional(),
  officialExam: z.object({ packId: z.string(), contents: z.string() }).optional(),
  dailyGoal: dailyGoalSchema.optional(),
  config: configSchema,
});
export type Settings = z.infer<typeof settingsSchema>;
export const defaultSettings: Settings = {
  id: 'user',
  theme: 'dark',
  furigana: false,
  readingDisplay: 'introductions',
  kanaInput: { production: true, reading: true, completion: true },
  animations: true,
  config: defaultConfig,
};
export const uid = () => crypto.randomUUID();
export const now = () => new Date().toISOString();
/** Text the normalization below leaves as it is, recognized without normalizing (v0.17.7). */
const plainEnglish = /^[!-@[-~]+(?: [!-@[-~]+)*$/;
const plainJapanese = /^[\u3041-\u3096\u30fc\u4e00-\u9fff]+$/;
export const english = (value: string) =>
  plainEnglish.test(value)
    ? value
    : value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en');
export const japanese = (value: string, kana = false) => {
  if (plainJapanese.test(value)) return value;
  const s = value.normalize('NFKC').trim();
  return kana ? s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60)) : s;
};
/**
 * Isolated difficult-word practice (D10) is identified by its session ID. IDs are kept verbatim by
 * every client version, backup and synchronization, whereas a field unknown to an older client is
 * dropped when it restores or uploads a library, which would silently turn the practice into
 * ordinary evidence.
 */
export const ISOLATED_SESSION_PREFIX = 'isolated-';
export const isolatedSessionId = (sessionId: string) =>
  sessionId.startsWith(ISOLATED_SESSION_PREFIX);
/** Whether an attempt may count as learning evidence: isolated practice never does (D10). */
export const progressionEvidence = (a: Attempt) => !isolatedSessionId(a.sessionId);
/** The session's own results report isolated attempts as ordinary checks (accuracy only). */
export const ownSessionView = (a: Attempt): Attempt =>
  isolatedSessionId(a.sessionId)
    ? { ...a, sessionId: a.sessionId.slice(ISOLATED_SESSION_PREFIX.length) }
    : a;
export const initialRetrieval = (a: Attempt) =>
  progressionEvidence(a) &&
  !a.preparationSupport &&
  (!a.phase || a.phase === 'initial') &&
  a.exercise !== 'introduction';
export const eligibleIndependent = (a: Attempt) =>
  initialRetrieval(a) &&
  (a.result === 'correct' || a.result === 'incorrect') &&
  !a.hint &&
  !a.reveal &&
  !a.readingAssisted &&
  !a.audioAssisted &&
  !a.assessment &&
  a.known === undefined &&
  !a.equivalent &&
  a.exercise !== 'mental';
// Preparation can credit a deliberate override without making the equivalent independent.
export const creditedAnswer = (a: Attempt) =>
  independent(a) ||
  (!!a.equivalent &&
    !!a.creditedEquivalent &&
    a.result === 'correct' &&
    initialRetrieval(a) &&
    !a.hint &&
    !a.reveal &&
    !a.audioAssisted &&
    !a.readingAssisted);
export const independent = (a: Attempt) => eligibleIndependent(a) && a.result === 'correct';
