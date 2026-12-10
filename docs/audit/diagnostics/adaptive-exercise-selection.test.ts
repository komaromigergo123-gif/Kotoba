// Audit diagnostic (2026-12-10): Custom practice with "Choose exercises adaptively" checked
// (the default) ignores the Exercises checkboxes.
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../../../src/db/database';
import { defaultConfig, defaultSettings, type Config } from '../../../src/domain/models';
import { starterWords } from '../../../src/domain/starter';
import { generateQuestions } from '../../../src/practice/engine';
import { attempt } from '../../../src/test-fixtures';

const words = starterWords();

beforeEach(async () => {
  await db.delete();
  await db.open();
  await db.words.bulkAdd(words);
  await db.settings.put(defaultSettings);
});

describe('AUD: adaptive custom practice and the selected exercises', () => {
  it('generates exercises the learner did not select when adaptive is on (default)', () => {
    // The learner keeps only "Matching pairs" checked and leaves "Choose exercises adaptively" on.
    const config: Config = { ...defaultConfig, exercises: ['matching'], count: 40 };
    // Give every word some history so the adaptive choice is not "introduction".
    const history = words
      .slice(0, 40)
      .map((w, i) =>
        attempt(i, { vocabularyId: w.id, exercise: 'ja-en-choice', skill: 'recognition' }),
      );
    const seen = new Set<string>();
    for (let seed = 1; seed <= 20; seed++)
      for (const q of generateQuestions(words.slice(0, 40), config, seed, undefined, {
        attempts: history,
      }))
        seen.add(q.exercise);
    // Documented here as observed behaviour, not as the intended one.
    expect([...seen].sort()).not.toEqual(['matching']);
    console.log('exercises generated with only Matching selected:', [...seen].sort().join(', '));
  });

  it('respects the selection only when adaptive is unchecked', () => {
    const config: Config = {
      ...defaultConfig,
      adaptive: false,
      exercises: ['matching'],
      count: 40,
    };
    const seen = new Set<string>();
    for (let seed = 1; seed <= 20; seed++)
      for (const q of generateQuestions(words.slice(0, 40), config, seed)) seen.add(q.exercise);
    expect([...seen]).toEqual(['matching']);
  });

  it('turns unselected typed recall into self-assessed Mental recall about half the time', () => {
    // Learner selects Kanji reading only; retrieval defaults to "mixed".
    const config: Config = { ...defaultConfig, exercises: ['reading'], count: 60 };
    const kanji = words.filter((w) => /\p{Script=Han}/u.test(w.japanese)).slice(0, 60);
    const history = kanji.map((w, i) =>
      attempt(i, { vocabularyId: w.id, exercise: 'reading', skill: 'reading' }),
    );
    const counts: Record<string, number> = {};
    for (let seed = 1; seed <= 10; seed++)
      for (const q of generateQuestions(kanji, config, seed, undefined, { attempts: history }))
        counts[q.exercise] = (counts[q.exercise] ?? 0) + 1;
    console.log('Kanji-reading-only selection produced:', JSON.stringify(counts));
    expect(counts.mental ?? 0).toBeGreaterThan(0);
  });
});
