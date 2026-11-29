import { z } from 'zod';
import { attemptSchema, sessionSchema, wordSchema, questionSchema } from '../domain/models';
import { packLearningSchema } from '../guided/models';

export const checkpointSchema = z.object({
  scope: z.string(),
  session: sessionSchema.optional(),
  expectedSession: sessionSchema.optional(),
  learning: packLearningSchema.optional(),
  expectedLearning: packLearningSchema.optional(),
  word: wordSchema.optional(),
  expectedWord: wordSchema.optional(),
  attemptId: z.string().optional(),
  createdSessions: z.array(sessionSchema).default([]),
  guard: z.string(),
});
export type UndoCheckpoint = z.infer<typeof checkpointSchema>;
export const correctionSchema = z.object({
  id: z.string(),
  attempt: attemptSchema,
  question: questionSchema.optional(),
  undoneAt: z.iso.datetime(),
});
export type Correction = z.infer<typeof correctionSchema>;
