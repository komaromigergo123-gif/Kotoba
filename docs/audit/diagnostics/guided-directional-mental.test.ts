// Audit diagnostic (2026-12-10): guided practice with the default "Mixed" practice interaction
// still schedules directional Mental recall ("Recall the Japanese word." / "Recall the reading."),
// and a "Knew it" rating on those questions earns no preparation credit (skillProgress skips them).
import { describe, expect, it } from 'vitest';
import { guidedFixture } from '../../../src/guided/fixture';
import { guidedPreferencesSchema } from '../../../src/guided/models';
import { guidedConfig, planGuidedQuestions } from '../../../src/guided/policy';
import { skillProgress } from '../../../src/progression/skills';
import { attempt } from '../../../src/test-fixtures';

describe('AUD: guided directional Mental recall', () => {
  it('plans directional Mental recall that cannot earn preparation credit', () => {
    const words = guidedFixture(10, false).words.map((w) => ({
      ...w,
      familiarity: 'unfamiliar' as const,
    }));
    // Default preferences: retrieval "mixed", objective "balanced".
    const preferences = guidedPreferencesSchema.parse({});
    expect(preferences.retrieval).toBe('mixed');
    const config = guidedConfig(
      preferences,
      'guided-pack',
      words.map((w) => w.id),
    );
    const counts: Record<string, number> = {};
    let scored = 0;
    for (let seed = 0; seed < 50; seed++)
      for (const q of planGuidedQuestions(words, [], [], [], preferences, config, seed)) {
        if (q.phase === 'corrective' || q.phase === 'followup') continue;
        scored++;
        const key =
          q.exercise === 'mental' ? `mental:${q.recallDirection ?? 'meaning+reading'}` : q.exercise;
        counts[key] = (counts[key] ?? 0) + 1;
      }
    console.log(`scored questions over 50 plans: ${scored}`, counts);
    const directional = (counts['mental:production'] ?? 0) + (counts['mental:reading'] ?? 0);
    expect(directional).toBeGreaterThan(0);

    // A clean "Knew it" on a directional Mental recall completes no preparation requirement.
    for (const recallDirection of ['production', 'reading', undefined] as const) {
      const rating = attempt(1, {
        exercise: 'mental',
        skill: recallDirection ?? 'meaning',
        recallDirection,
        assessment: 'knew',
        result: 'self-assessed',
        readingAssisted: false,
        progressionPolicy: 'skills-v1',
      });
      console.log(`Knew it, direction ${recallDirection ?? 'meaning+reading'} →`, [
        ...skillProgress([rating]),
      ]);
    }
    const production = attempt(1, {
      exercise: 'mental',
      skill: 'production',
      recallDirection: 'production',
      assessment: 'knew',
      result: 'self-assessed',
      readingAssisted: false,
      progressionPolicy: 'skills-v1',
    });
    expect([...skillProgress([production])]).toEqual([]);
  });
});
