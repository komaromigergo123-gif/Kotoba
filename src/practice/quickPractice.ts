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
