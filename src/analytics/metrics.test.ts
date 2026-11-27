import { describe, it, expect } from 'vitest';
import { wordMetrics, rate } from './metrics';
import { type Attempt } from '../domain/models';
export function attempt(i: number, overrides: Partial<Attempt> = {}): Attempt {
  return {
    id: String(i),
    sessionId: 's',
    vocabularyId: 'w',
    questionId: 'q',
    exercise: 'ja-en-type',
    variant: 'ja-en-type',
    skill: 'recall',
    prompt: '水',
    expected: ['water'],
    answer: 'water',
    result: 'correct',
    hint: false,
    reveal: false,
    durationMs: 20,
    timestamp: new Date(2020, 0, 1, 0, 0, i).toISOString(),
    ...overrides,
  };
}
describe('conservative performance categories', () => {
  it('keeps untested skills unknown and lucky answers Learning', () => {
    expect(wordMetrics([]).status).toBe('Unpracticed');
    const m = wordMetrics([attempt(1)]);
    expect(m.status).toBe('Learning');
    expect(rate(m.bySkill.reading)).toBeNull();
  });
  it('never makes recognition-only success Strong', () => {
    const data = Array.from({ length: 40 }, (_, i) =>
      attempt(i, { skill: 'recognition', exercise: 'en-ja-choice' }),
    );
    expect(wordMetrics(data).status).toBe('Familiar');
  });
  it('requires sufficient independent recall and skill coverage', () => {
    const data = Array.from({ length: 12 }, (_, i) =>
      attempt(i, { sessionId: `session-${i}`, skill: i < 6 ? 'recall' : 'recognition' }),
    );
    expect(wordMetrics(data).status).toBe('Strong');
    expect(wordMetrics(data.map((a) => ({ ...a, hint: true }))).status).not.toBe('Strong');
  });
  it('separates overrides, hints, reveals, skips and errors from independent correctness', () => {
    const data = [
      attempt(1),
      attempt(2, { result: 'manual' }),
      attempt(3, { hint: true }),
      attempt(4, { result: 'revealed', reveal: true }),
      attempt(5, { result: 'skipped' }),
    ];
    expect(rate(data)).toBe(1);
  });
  it('prioritizes repeated errors and uses last 20 per skill without time decay', () => {
    const bad = Array.from({ length: 4 }, (_, i) => attempt(i, { result: 'incorrect' }));
    expect(wordMetrics(bad).status).toBe('Struggling');
    const data = [...bad, ...Array.from({ length: 20 }, (_, i) => attempt(i + 10))];
    expect(wordMetrics(data).accuracy).toBe(1);
    expect(
      wordMetrics(data.map((a) => ({ ...a, timestamp: a.timestamp.replace('2020', '2040') })))
        .status,
    ).toBe(wordMetrics(data).status);
  });
});
