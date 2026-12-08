import type { Config } from '../domain/models';
import { currentExercises } from './exercises';

export function quickPractice(config: Config): Config {
  return {
    ...currentExercises(config),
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
 * Library or selected-pack difficult-word practice (D10) with the learner's practice settings.
 * Selected packs are limited to their introduced words (`introducedInPacks`); the session engine
 * enforces the same limit for any isolated launch, so no path can bypass it. Without packs the
 * practice stays library-wide.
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
    unlimited: false,
    isolated: true,
    introducedOnly: packIds.length ? true : undefined,
  };
}
