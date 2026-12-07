import type { z } from 'zod';
import type { Attempt, familiaritySchema } from './models';

type Familiarity = z.infer<typeof familiaritySchema>;

/** Mental recall ratings in shortcut order (unknown, partial, known); one wording everywhere (U02). */
export const mentalRatings = ['did-not-know', 'partial', 'knew'] as const;
export const mentalRatingLabels: Record<NonNullable<Attempt['assessment']>, string> = {
  'did-not-know': 'Did not know',
  partial: 'Partially knew',
  knew: 'Knew it',
};

/** Self-reported familiarity in shortcut order; introductions use the same labels (U01, D05). */
export const familiarities = ['unfamiliar', 'partial', 'familiar'] as const;
export const familiarityLabels: Record<Familiarity, string> = {
  unfamiliar: 'Unfamiliar',
  partial: 'Partially familiar',
  familiar: 'Already familiar',
};
