// Audit diagnostic (2026-12-10): "Accept & save alternative meaning" on Meaning recall.
// The confirmation dialog says "Add “X” as an accepted answer?". Observed: the answer becomes a new
// primary meaning (a new sense), not an accepted answer of an existing sense.
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../../../src/db/database';
import { defaultConfig, defaultSettings, type Config } from '../../../src/domain/models';
import { meaningsOf } from '../../../src/domain/meanings';
import { starterWords } from '../../../src/domain/starter';
import { acceptManually, startSession, submitAnswer } from '../../../src/practice/engine';
import { registry, seeded } from '../../../src/practice/exercises';
import { currentExamContents, packContents } from '../../../src/progression/policy';

const words = starterWords()
  .slice(0, 12)
  .map((w) => ({ ...w, packIds: [] as string[] }));
// A word saved through the vocabulary form always carries meaningDetails (one per meaning).
const target = {
  ...words[0],
  meaningDetails: words[0].meanings.map((meaning, i) => ({
    id: `sense-${i}`,
    meaning,
    acceptedAnswers: [],
  })),
};
const manual: Config = {
  ...defaultConfig,
  adaptive: false,
  exercises: ['ja-en-type'],
  maxRetries: 0,
  count: 1,
};

beforeEach(async () => {
  await db.delete();
  await db.open();
  await db.words.bulkPut([target, ...words.slice(1)]);
  await db.settings.put(defaultSettings);
});

describe('AUD: saved alternative meaning', () => {
  it('adds a new sense that becomes an English production prompt and outdates exam content', async () => {
    const before = (await db.words.get(target.id))!;
    const fingerprint = packContents([before], []);
    const s = await startSession({ ...manual, wordIds: [target.id] });
    const answer = 'a loosely related synonym';
    await submitAnswer(s.id, target.id, answer, { hint: false, durationMs: 20 });
    await acceptManually(s.id, answer);
    const after = (await db.words.get(target.id))!;
    console.log('meanings before:', before.meanings, 'after:', after.meanings);
    console.log(
      'senses after:',
      meaningsOf(after).map((s) => [s.meaning, s.id ?? '(no id)', s.acceptedAnswers]),
    );
    expect(after.meanings).toContain(answer);
    // Not stored as an accepted answer of any authored sense.
    expect(after.meaningDetails?.some((d) => d.acceptedAnswers.includes(answer))).toBe(false);
    // Production exercises pick among senses: the saved answer is now shown as an English prompt.
    const prompts = new Set<string>();
    for (let seed = 1; seed <= 60; seed++)
      prompts.add(
        registry['en-ja-type'].generate(after, [after, ...words.slice(1)], seeded(seed), manual, 1)
          .prompt,
      );
    console.log('English→Japanese prompts generated:', [...prompts]);
    expect(prompts.has(answer)).toBe(true);
    // Any official exam taken before the acceptance is no longer current for this content.
    expect(currentExamContents(fingerprint, [after], [])).toBe(false);
  });
});
