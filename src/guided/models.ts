import { z } from 'zod';

export const guidedPreferencesSchema = z.object({
  groupSize: z.union([z.literal(5), z.literal(10), z.literal(15)]).default(10),
  objective: z.enum(['comprehension', 'production', 'balanced']).default('balanced'),
  retrieval: z.enum(['mental', 'typed', 'mixed']).default('mixed'),
  includePrevious: z.boolean().default(false),
  /**
   * Questions per readiness practice session (D34 option A, v0.16.4). Optional and never
   * defaulted on read, so libraries without it stay byte-identical; `readinessQuestionCount`
   * reads the default. An older client's schema strips it (back to 10 there).
   */
  questionCount: z.number().int().min(1).max(10000).optional(),
  /**
   * Questions per session once the final exam is passed (issue #27 phase 5). Absent means
   * Unlimited, as before; an older client's schema strips it, which returns it to Unlimited there.
   */
  learnedQuestionCount: z.number().int().min(1).max(10000).optional(),
});
export type GuidedPreferences = z.infer<typeof guidedPreferencesSchema>;
export const DEFAULT_READINESS_QUESTIONS = 10;
export const readinessQuestionCount = (preferences?: Partial<GuidedPreferences>) =>
  preferences?.questionCount ?? DEFAULT_READINESS_QUESTIONS;
export const learningGroupSchema = z.object({
  id: z.string().min(1),
  wordIds: z.array(z.string().min(1)).min(1).max(15),
  introduced: z.record(
    z.string(),
    z.object({
      source: z.enum(['discovered', 'shared']),
      familiarity: z.enum(['unfamiliar', 'partial', 'familiar']).optional(),
    }),
  ),
  revealedWordId: z.string().optional(),
  phase: z.enum(['discover', 'practice', 'check', 'complete']),
  sessionIds: z.array(z.string()),
  checkSkipped: z.boolean().default(false),
  finishedEarly: z.boolean().default(false),
  deferred: z.literal(true).optional(),
  nextGroupUnlocked: z.literal(true).optional(),
  resumeSessionId: z.string().optional(),
});
export type LearningGroup = z.infer<typeof learningGroupSchema>;
export const packLearningSchema = z.object({
  version: z.literal(1),
  packId: z.string().min(1),
  preferences: guidedPreferencesSchema,
  completedCollection: z.boolean().default(false),
  packDeleted: z.boolean().default(false),
  deletedVocabularyIds: z.array(z.string()).default([]),
  groups: z.array(learningGroupSchema),
});
export type PackLearning = z.infer<typeof packLearningSchema>;

export function retainGroupUnlocks(target: PackLearning, observed?: PackLearning): PackLearning {
  const unlocked = new Set(
    observed?.groups.filter((group) => group.nextGroupUnlocked).map((group) => group.id),
  );
  if (!target.groups.some((group) => unlocked.has(group.id) && !group.nextGroupUnlocked))
    return target;
  return {
    ...target,
    groups: target.groups.map((group) =>
      unlocked.has(group.id) ? { ...group, nextGroupUnlocked: true } : group,
    ),
  };
}
