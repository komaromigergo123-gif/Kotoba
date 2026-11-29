import { z } from 'zod';

export const guidedPreferencesSchema = z.object({
  groupSize: z.union([z.literal(5), z.literal(10), z.literal(15)]).default(10),
  objective: z.enum(['comprehension', 'production', 'balanced']).default('balanced'),
  retrieval: z.enum(['mental', 'typed', 'mixed']).default('mixed'),
  includePrevious: z.boolean().default(true),
});
export type GuidedPreferences = z.infer<typeof guidedPreferencesSchema>;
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
