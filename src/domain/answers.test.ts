import { describe, it, expect } from 'vitest';
import { english, japanese, defaultConfig as adaptiveDefaults } from './models';
import { starterWords } from './starter';
import { registry, seeded, distractors } from '../practice/exercises';
const defaultConfig = { ...adaptiveDefaults, adaptive: false, maxRetries: 0 };
const words = starterWords();
describe('answer policies', () => {
  it('normalizes English Unicode, whitespace and case without fuzzy acceptance', () => {
    expect(english('  ＷＡＴＥＲ  ')).toBe('water');
    expect(english('To   EAT')).toBe('to eat');
    const q = registry['ja-en-type'].generate(words[18], words, seeded(1), defaultConfig, 1);
    expect(registry['ja-en-type'].evaluate(q, ' EAT ')).toBe(true);
    expect(registry['ja-en-type'].evaluate(q, 'eating')).toBe(false);
    expect(registry['ja-en-type'].evaluate(q, 'I eat')).toBe(false);
  });
  it('preserves meaningful Japanese characters and explicitly controls kana policy', () => {
    expect(japanese(' タベル ', true)).toBe('たべる');
    expect(japanese('タベル', false)).toBe('タベル');
    expect(japanese('食べる!', true)).toBe('食べる!');
    const q = registry['en-ja-type'].generate(
      words[18],
      words,
      seeded(1),
      { ...defaultConfig, acceptKana: false },
      1,
    );
    expect(registry['en-ja-type'].evaluate(q, 'たべる')).toBe(false);
    expect(registry['en-ja-type'].evaluate(q, '食べる')).toBe(true);
    const kana = { ...q, acceptKana: true, expected: [...q.expected, 'たべる'] };
    expect(registry['en-ja-type'].evaluate(kana, 'タベル')).toBe(true);
  });
  it('accepts explicit alternate readings and excludes kana-only reading prompts', () => {
    const w = { ...words[10], readings: ['あす'] };
    const q = registry.reading.generate(w, words, seeded(1), defaultConfig, 1);
    expect(registry.reading.evaluate(q, 'アス')).toBe(true);
    expect(registry.reading.eligible(words[34], words)).toBe(false);
  });
  it('excludes overlapping meanings and identical reverse choices', () => {
    const a = words[0];
    const b = { ...words[1], meanings: ['WATER', 'liquid'] };
    const c = { ...words[2], japanese: a.japanese };
    expect(distractors(a, [a, b, c], true)).toHaveLength(0);
    const q = registry['ja-en-choice'].generate(a, words, seeded(5), defaultConfig, 1);
    expect(q.choices).toHaveLength(4);
    expect(q.choices.filter((c) => c.id === a.id)).toHaveLength(1);
  });
  it('matching avoids both meaning and visual ambiguity', () => {
    const q = registry.matching.generate(
      words[0],
      [...words, { ...words[0], id: 'duplicate' }],
      seeded(3),
      defaultConfig,
      6,
    );
    expect(q.targets).toHaveLength(6);
    expect(new Set(q.targets.map((w) => w.japanese)).size).toBe(6);
    expect(new Set(q.choices.map((w) => w.label)).size).toBe(6);
  });
});
