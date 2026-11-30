import {
  PREPARATION_SELECTION,
  weightedPreparation,
  RECOGNITION_CAP,
} from '../progression/weights';
import type { Config, ExerciseId, Objective, Skill, Word, Attempt } from '../domain/models';
import { dimension, wordMetrics, effectiveDifficulty } from '../analytics/metrics';
import { registry, seeded, type Random } from './exercises';

// Engineering hypotheses, not an optimized or validated memory model.
export const OBJECTIVE_POLICY: Record<Objective, Record<Skill, number>> = {
  comprehension: {
    recognition: 2,
    meaning: 6,
    reading: 4,
    understanding: 4,
    production: 0,
    contextual: 0,
    recall: 0,
    context: 0,
  },
  production: {
    recognition: 0.25,
    meaning: 1,
    reading: 3,
    understanding: 0.5,
    production: 8,
    contextual: 5,
    recall: 0,
    context: 0,
  },
  balanced: {
    recognition: 1,
    meaning: 5,
    reading: 3,
    understanding: 3,
    production: 5,
    contextual: 3,
    recall: 0,
    context: 0,
  },
};
export function permittedExercises(config: Config): ExerciseId[] {
  const ids: ExerciseId[] =
    config.preparation || !config.adaptive || (config.mode && config.mode !== 'practice')
      ? config.exercises
      : [
          'introduction',
          'ja-en-choice',
          'ja-en-type',
          'en-ja-type',
          'reading',
          'context-meaning',
          'sentence-completion',
        ];
  return config.weakSkill
    ? ids.filter((id) =>
        id === 'mental'
          ? (config.mentalDirection ?? 'meaning') === config.weakSkill
          : registry[id].skill === config.weakSkill && id !== 'introduction',
      )
    : ids;
}
export function chooseAdaptive(
  w: Word,
  ids: ExerciseId[],
  config: Config,
  attempts: Attempt[],
  random?: Random,
): ExerciseId {
  if (config.preparation && (!config.mode || config.mode === 'practice')) {
    const progress = weightedPreparation(attempts).percent;
    const weighted = ids.map((id) => {
      const skill = registry[id].skill;
      const sample = attempts.filter((a) => dimension(a) === skill).slice(-20);
      const failures = sample.filter(
        (a) =>
          a.result === 'incorrect' || a.assessment === 'partial' || a.assessment === 'did-not-know',
      ).length;
      const recognition = skill === 'recognition';
      const need =
        recognition && progress >= RECOGNITION_CAP
          ? 0.25
          : 1 + failures / Math.max(1, sample.length);
      return { id, weight: (PREPARATION_SELECTION[id] ?? 0) * need };
    });
    const rng = random ?? seeded(attempts.length + 17);
    let draw = rng() * weighted.reduce((sum, item) => sum + item.weight, 0);
    return weighted.find((item) => (draw -= item.weight) < 0)?.id ?? ids[0];
  }
  const m = wordMetrics(attempts);
  const available = ids.filter((id) => id !== 'introduction');
  const familiar =
    w.familiarity === 'familiar' ||
    attempts.some(
      (a) => a.known || a.assessment === 'knew' || (a.result === 'correct' && !a.equivalent),
    );
  if (
    !attempts.length &&
    (!w.familiarity || w.familiarity === 'unfamiliar') &&
    ids.includes('introduction')
  )
    return 'introduction';
  const restricted = config.weakSkill
    ? available.filter((id) => registry[id].skill === config.weakSkill)
    : available;
  if (config.weakSkill && restricted.length) ids = restricted;
  else ids = available;
  if (!ids.length) return 'introduction';
  if (!config.weakSkill && !familiar && ids.includes('ja-en-choice')) return 'ja-en-choice';
  const policy = OBJECTIVE_POLICY[config.objective ?? 'balanced'];
  const ordered = [...attempts].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  // Sampling across skills avoids multiplying a skill's weight by its renderer count.
  const skills = [...new Set(ids.map((id) => registry[id].skill))];
  const weighted = skills.map((skill) => {
    const sample = ordered.filter((a) => dimension(a) === skill).slice(-20);
    const profile = m.profiles[skill];
    const self = sample.filter(
      (a) =>
        a.assessment &&
        a.readingAssisted === false &&
        !a.audioAssisted &&
        !a.hint &&
        a.phase !== 'corrective' &&
        a.phase !== 'followup',
    );
    const selfRate = self.length
      ? self.filter((a) => a.assessment === 'knew').length / self.length
      : 0;
    const confidence =
      profile.checked >= 2 ? (profile.accuracy ?? 0) : self.length >= 2 ? selfRate * 0.7 : 0;
    const need = m.weakSkills[skill] ? 2 : 1 - confidence * 0.75;
    return { skill, weight: policy[skill] * need };
  });
  // Stable fallback supports pure deterministic callers; sessions supply their seeded RNG.
  const hash = [...w.id].reduce((n, c) => (Math.imul(n, 31) + c.charCodeAt(0)) | 0, 17);
  const rng = random ?? seeded(hash + attempts.length);
  const total = weighted.reduce((n, x) => n + x.weight, 0);
  let draw = rng() * total;
  const selected = total ? weighted.find((x) => (draw -= x.weight) < 0)?.skill : skills[0];
  return ids.find((id) => registry[id].skill === (selected ?? skills.at(-1))) ?? ids[0];
}
export function vocabularyWeight(
  w: Word,
  m: ReturnType<typeof wordMetrics> | undefined,
  config: Config,
) {
  if (config.selection !== 'mixed') return 1;
  if (effectiveDifficulty(w, m) || w.familiarity === 'unfamiliar') return 4;
  if (!m?.count && w.familiarity !== 'familiar')
    return config.mixedNew === 'less' ? 1 : config.mixedNew === 'more' ? 5 : 2;
  if (m?.profiles.meaning.checked === 0 && w.familiarity !== 'familiar') return 2.5;
  if (w.familiarity === 'familiar' || m?.status === 'Strong') return 1;
  return 1.5;
}
