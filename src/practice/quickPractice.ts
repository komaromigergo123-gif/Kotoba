import { defaultConfig, type Config, type ExerciseId } from '../domain/models';
import { currentExercises, exercises } from './exercises';

export const DIFFICULT_PRACTICE_COUNT = 10;

/** The exercises a learner can choose for ordinary and difficult-word practice. */
export const PRACTICE_EXERCISES: readonly ExerciseId[] = exercises
  .map(({ id }) => id)
  .filter((id) => id !== 'en-ja-type' && id !== 'introduction' && id !== 'context-meaning');

/** The exercise list adaptive practice saved by default before v0.16.1. */
const FORMER_DEFAULT: readonly ExerciseId[] = [
  'matching',
  'ja-en-choice',
  'en-ja-choice',
  'ja-en-type',
  'word-building',
  'reading',
];

/**
 * Automatic exercises (v0.16.1): adaptive selection over every practice exercise. Eligibility,
 * weak skills and the learning focus still decide which exercise each word receives.
 */
export const automaticExercises = (config: Config): Config => ({
  ...config,
  adaptive: true,
  exercises: [...PRACTICE_EXERCISES],
});

/** Whether a configuration uses automatic exercises rather than an explicit restriction. */
export const usesAutomaticExercises = (config: Config) =>
  !!config.adaptive && PRACTICE_EXERCISES.every((id) => config.exercises.includes(id));

/**
 * Saved preferences read as automatic exercises when they hold no exercise the learner can
 * choose (an empty or retired-only list) or, with adaptive selection, exactly the list saved by
 * default before v0.16.1, which no learner chose. Any other selection is an intentional
 * restriction and is kept. Only the read is repaired; nothing is written until the learner saves.
 */
export function exercisePreferences(config: Config): Config {
  const current = currentExercises(config);
  const chosen = current.exercises.filter((id) => PRACTICE_EXERCISES.includes(id));
  const formerDefault =
    !!current.adaptive &&
    chosen.length === FORMER_DEFAULT.length &&
    FORMER_DEFAULT.every((id) => chosen.includes(id));
  if (!chosen.length || formerDefault) return automaticExercises(current);
  return { ...current, exercises: chosen };
}

/** Quick practice's question count unless the learner saves another one (v0.17.1, issue #23). */
export const QUICK_PRACTICE_COUNT = defaultConfig.count;
/** The default installed until v0.17.0; new installations have always started with it unsaved. */
const FORMER_DEFAULT_COUNT = 12;

/**
 * Whether the saved preferences are exactly the ones an earlier version installed: Kotoba has
 * written automatic exercises with every saved choice since v0.16.1, so the former default list
 * with everything else untouched was never chosen. Any other 12 may be the learner's own count
 * and is kept; Practice → Preferences changes it.
 */
function installedDefault(config: Config) {
  const { count, exercises: list, ...rest } = config;
  const { count: _count, exercises: _list, ...defaults } = defaultConfig;
  return (
    count === FORMER_DEFAULT_COUNT &&
    list.length === FORMER_DEFAULT.length &&
    FORMER_DEFAULT.every((id, i) => list[i] === id) &&
    Object.entries({ ...defaults, ...rest }).every(
      ([key, value]) =>
        JSON.stringify(value) === JSON.stringify(defaults[key as keyof typeof defaults]),
    )
  );
}

export function quickPractice(config: Config): Config {
  return {
    ...exercisePreferences(config),
    ...(installedDefault(config) ? { count: QUICK_PRACTICE_COUNT } : {}),
    wordIds: undefined,
    weakSkill: undefined,
    preferredExercises: undefined,
    preferredRecallDirections: undefined,
    preparation: undefined,
    introducedOnly: undefined,
    packActivity: undefined,
    guidedCheck: undefined,
    isolated: undefined,
    mode: 'practice',
  };
}

/**
 * Library or selected-pack difficult-word practice (D10). Without an explicit setup it uses
 * automatic exercises (v0.16.1), never the Quick practice restriction or pack scope, so the
 * one-click action always covers every flagged eligible word. Selected packs are limited to their
 * introduced words (`introducedInPacks`); the session engine enforces the same limit for any
 * isolated launch, so no path can bypass it. Without packs the practice stays library-wide.
 */
export function difficultPracticeConfig(
  base: Config,
  packIds: string[],
  wordIds?: string[],
): Config {
  return {
    ...quickPractice(base),
    packIds,
    wordIds,
    selection: 'weak',
    count: DIFFICULT_PRACTICE_COUNT,
    unlimited: false,
    maxRetries: Math.max(1, base.maxRetries ?? 1),
    isolated: true,
    introducedOnly: packIds.length ? true : undefined,
  };
}

/** The global Difficult words action and its setup start from automatic exercises (v0.16.1). */
export const globalDifficultConfig = (base: Config, packIds: string[] = []) =>
  difficultPracticeConfig(automaticExercises(base), packIds);
