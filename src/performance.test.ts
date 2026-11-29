import { it } from 'vitest';
import { performance } from 'node:perf_hooks';
import { mkdirSync, writeFileSync } from 'node:fs';
import { starterWords } from './domain/starter';
import { defaultConfig, type Attempt } from './domain/models';
import { selectPool, generateQuestions } from './practice/engine';
import { metricsByWord } from './analytics/metrics';
import { learningDashboard } from './analytics/dashboard';
import { guidedPreferencesSchema } from './guided/models';
import { guidedConfig, planGuidedQuestions } from './guided/policy';

// Explicit synthetic fixtures, never written to the application database.
it('measures 5,000 words and 50,000 attempts', () => {
  if (!process.env.KOTOBA_BENCHMARK) return;
  const base = starterWords()[0];
  const words = Array.from({ length: 5000 }, (_, i) => ({
    ...base,
    id: `fixture-${i}`,
    japanese: `語${i}`,
    meanings: [`fixture meaning ${i}`],
  }));
  const attempts: Attempt[] = Array.from({ length: 50000 }, (_, i) => ({
    id: `fixture-${i}`,
    vocabularyId: words[i % words.length].id,
    sessionId: `s${Math.floor(i / 5000)}`,
    questionId: `q${i}`,
    exercise: 'ja-en-type',
    variant: 'ja-en-type',
    skill: 'recall',
    prompt: 'fixture',
    expected: ['fixture'],
    answer: 'fixture',
    result: i % 4 ? 'correct' : 'incorrect',
    hint: false,
    reveal: false,
    durationMs: 1,
    timestamp: new Date(1700000000000 + i).toISOString(),
  }));
  const measure = (fn: () => unknown) => {
    const start = performance.now();
    fn();
    return Math.round((performance.now() - start) * 100) / 100;
  };
  const metrics = metricsByWord(attempts);
  const result = {
    fixture: 'Synthetic, memory only; 5,000 words / 50,000 attempts',
    node: process.version,
    selectionMs: measure(() => selectPool(words, attempts, defaultConfig)),
    analyticsMs: measure(() => metricsByWord(attempts)),
    dashboardMs: measure(() => learningDashboard(words, attempts, metrics, 'all')),
    generation12Ms: measure(() =>
      generateQuestions(
        words,
        { ...defaultConfig, adaptive: false, exercises: ['ja-en-choice', 'ja-en-type', 'reading'] },
        42,
      ),
    ),
    adaptiveGeneration12Ms: measure(() =>
      generateQuestions(words, defaultConfig, 42, undefined, { attempts }),
    ),
    guidedGroupWith4990EarlierWordsMs: measure(() => {
      const preferences = guidedPreferencesSchema.parse({});
      planGuidedQuestions(
        words.slice(0, 10),
        words.slice(10),
        attempts,
        [],
        preferences,
        guidedConfig(
          preferences,
          'synthetic-pack',
          words.map((w) => w.id),
        ),
        42,
      );
    }),
  };
  mkdirSync('artifacts', { recursive: true });
  writeFileSync(
    `artifacts/performance-${process.env.KOTOBA_BENCHMARK}.json`,
    JSON.stringify(result, null, 2),
  );
  console.log(JSON.stringify(result));
}, 240000);
