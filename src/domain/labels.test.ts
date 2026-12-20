import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { familiarities, familiarityLabels, mentalRatingLabels, mentalRatings } from './labels';
import { assessmentLabels, outcomeLabel } from '../analytics/metrics';
import { actionLabel } from '../practice/shortcutPolicy';
import { familiaritySchema, type Attempt } from './models';

/** U01/U02 (D05): familiarity and Mental recall ratings each have one wording from one source. */
describe('shared learning labels', () => {
  it('cover every stored value in shortcut order', () => {
    expect([...familiarities].sort()).toEqual([...familiaritySchema.options].sort());
    expect(familiarities.map((value) => familiarityLabels[value])).toEqual([
      'Unfamiliar',
      'Partially familiar',
      'Already familiar',
    ]);
    expect(mentalRatings.map((value) => mentalRatingLabels[value])).toEqual([
      'Did not know',
      'Partially knew',
      'Knew it',
    ]);
  });

  it('are reused by statistics, outcomes and shortcut descriptions', () => {
    expect(assessmentLabels).toBe(mentalRatingLabels);
    expect(outcomeLabel({ assessment: 'partial' } as Attempt)).toBe('Partially knew');
    expect(actionLabel('unknown')).toBe('Unfamiliar / Did not know');
    // Flashcards rate Did not know or Knew it (v0.16.6); saved partial ratings keep their label
    // above, and the partial key now only rates Partially familiar.
    expect(actionLabel('partial')).toBe('Partially familiar');
    expect(actionLabel('known')).toBe('Already familiar / Knew it');
  });

  it('are not restated as literals elsewhere in the interface', () => {
    const files = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
        entry.isDirectory()
          ? files(join(dir, entry.name))
          : /\.tsx?$/.test(entry.name) && !entry.name.endsWith('.test.ts')
            ? [join(dir, entry.name)]
            : [],
      );
    const retired = /New to me|Already knew|Partly knew|Partially knew it|Did not know it/;
    const restated =
      /['">](Unfamiliar|Partially familiar|Already familiar|Partially knew|Knew it)['"<]/;
    const offenders = files('src').filter((file) => {
      if (file.endsWith(join('domain', 'labels.ts'))) return false;
      // Practice-setup word filters (<option>) select words, not a stored familiarity value.
      return readFileSync(file, 'utf8')
        .split('\n')
        .some((line) => retired.test(line) || (restated.test(line) && !line.includes('<option')));
    });
    expect(offenders).toEqual([]);
  });
});
