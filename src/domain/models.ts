import { z } from 'zod';
export const exerciseIds = [
  'matching',
  'ja-en-choice',
  'en-ja-choice',
  'ja-en-type',
  'en-ja-type',
  'reading',
] as const;
export type ExerciseId = (typeof exerciseIds)[number];
export const skillSchema = z.enum(['recognition', 'recall', 'reading', 'context']);
export type Skill = z.infer<typeof skillSchema>;
const strings = z.array(z.string());
export const wordSchema = z.object({
  id: z.string().min(1),
  japanese: z.string().trim().min(1),
  reading: z.string().trim().min(1),
  readings: strings.default([]),
  meanings: z.array(z.string().trim().min(1)).min(1),
  acceptedJapanese: strings.default([]),
  partOfSpeech: z.string().default(''),
  jlpt: z
    .string()
    .regex(/^(N[1-5])?$/)
    .default(''),
  notes: z.string().default(''),
  source: z.string().default(''),
  tags: strings.default([]),
  packIds: strings.default([]),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  archived: z.boolean().default(false),
});
export type Word = z.infer<typeof wordSchema>;
export const packSchema = z.object({
  id: z.string(),
  name: z.string().trim().min(1),
  description: z.string(),
  starter: z.boolean().default(false),
});
export type Pack = z.infer<typeof packSchema>;
export const exampleSchema = z.object({
  id: z.string(),
  japanese: z.string(),
  translation: z.string(),
  vocabularyIds: strings,
  segments: z.array(z.object({ text: z.string(), blank: z.boolean(), acceptedAnswers: strings })),
  tiles: strings.optional(),
});
export type Example = z.infer<typeof exampleSchema>;
export const configSchema = z.object({
  packIds: strings,
  selection: z.enum(['random', 'unpracticed', 'weak', 'mixed']),
  count: z.number().int().min(1).max(500),
  unlimited: z.boolean(),
  exercises: z.array(z.enum(exerciseIds)).min(1),
  furigana: z.boolean(),
  acceptKana: z.boolean(),
  timer: z.boolean(),
  wordIds: strings.optional(),
});
export type Config = z.infer<typeof configSchema>;
export const defaultConfig: Config = {
  packIds: [],
  selection: 'mixed',
  count: 12,
  unlimited: false,
  exercises: [...exerciseIds],
  furigana: true,
  acceptKana: true,
  timer: false,
};
export const questionSchema = z.object({
  id: z.string(),
  exercise: z.enum(exerciseIds),
  skill: skillSchema,
  targets: z.array(wordSchema).min(1),
  prompt: z.string(),
  expected: strings,
  choices: z.array(z.object({ id: z.string(), label: z.string() })),
  acceptKana: z.boolean(),
});
export type Question = z.infer<typeof questionSchema>;
export const attemptSchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  vocabularyId: z.string(),
  questionId: z.string(),
  exercise: z.enum(exerciseIds),
  variant: z.string(),
  skill: skillSchema,
  prompt: z.string(),
  expected: strings,
  answer: z.string(),
  result: z.enum(['correct', 'incorrect', 'skipped', 'revealed', 'manual']),
  automaticResult: z.enum(['correct', 'incorrect']).optional(),
  hint: z.boolean(),
  reveal: z.boolean(),
  durationMs: z.number().nonnegative(),
  timestamp: z.iso.datetime(),
  distractorId: z.string().optional(),
});
export type Attempt = z.infer<typeof attemptSchema>;
export const sessionSchema = z.object({
  id: z.string(),
  config: configSchema,
  seed: z.number(),
  startedAt: z.iso.datetime(),
  endedAt: z.iso.datetime().optional(),
  status: z.enum(['active', 'completed', 'abandoned']),
  questions: z.array(questionSchema),
  index: z.number().int().nonnegative(),
  resolved: strings,
  hintedQuestionIds: strings.default([]),
  feedback: attemptSchema.optional(),
  planned: z.number().int().nonnegative(),
});
export type Session = z.infer<typeof sessionSchema>;
export const settingsSchema = z.object({
  id: z.literal('user'),
  theme: z.enum(['dark', 'light', 'system']),
  furigana: z.boolean(),
  animations: z.boolean(),
  config: configSchema,
});
export type Settings = z.infer<typeof settingsSchema>;
export const defaultSettings: Settings = {
  id: 'user',
  theme: 'dark',
  furigana: true,
  animations: true,
  config: defaultConfig,
};
export const uid = () => crypto.randomUUID();
export const now = () => new Date().toISOString();
export const english = (value: string) =>
  value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en');
export const japanese = (value: string, kana = false) => {
  const s = value.normalize('NFKC').trim();
  return kana ? s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60)) : s;
};
export const independent = (a: Attempt) => a.result === 'correct' && !a.hint && !a.reveal;
