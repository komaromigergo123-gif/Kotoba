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
  it('keeps checked failures in the recent window despite later non-evidence (A40)', () => {
    const reading = { exercise: 'reading', skill: 'reading' } as const;
    const base = [
      ...[1, 2, 3, 4].map((i) => attempt(i, { sessionId: String(i) })),
      ...[5, 6].map((i) => attempt(i, { sessionId: String(i), skill: 'recognition' })),
      attempt(7, { ...reading, result: 'incorrect' }),
      attempt(8, { ...reading, result: 'incorrect' }),
    ];
    const history = [
      ...base,
      ...Array.from({ length: 20 }, (_, i) => attempt(10 + i, { ...reading, phase: 'corrective' })),
      attempt(31, { ...reading, phase: 'followup', result: 'incorrect' }),
      attempt(32, { ...reading, preparationSupport: true, result: 'incorrect' }),
      attempt(33, { ...reading, equivalent: true }),
      attempt(34, { ...reading, result: 'manual' }),
      attempt(35, { exercise: 'introduction', phase: 'introduction' }),
    ];
    const result = wordMetrics(history);
    expect(result.status).toBe('Familiar');
    expect(result.accuracy).toBe(0.75);
    expect(result.bySkill.reading).toEqual(base.slice(-2));
    expect(result.profiles.reading).toEqual(wordMetrics(base).profiles.reading);
    expect(result.weakSkills.reading).toBe(true);
    expect(result.weak).toBe(true);
  });

  it('recovers the affected skill only after three independent successes', () => {
    const reading = { exercise: 'reading', skill: 'reading' } as const;
    const history = [
      attempt(1, { ...reading, result: 'skipped' }),
      attempt(2, { ...reading, result: 'revealed', reveal: true }),
      attempt(3, { ...reading, result: 'correct', hint: true }),
      ...[4, 5, 6].map((i) => attempt(i, { skill: 'recognition' })),
      attempt(7, { ...reading, phase: 'corrective' }),
      attempt(8, reading),
      attempt(9, { ...reading, result: 'correct', automaticResult: 'incorrect' }),
      attempt(10, { ...reading, equivalent: true }),
    ];
    expect(wordMetrics(history).weakSkills.reading).toBe(true);
    expect(wordMetrics(history).profiles.reading).toMatchObject({ checked: 2, difficulties: 3 });
    const recovered = wordMetrics([...history, attempt(11, reading)]);
    expect(recovered.weakSkills.reading).toBe(false);
    expect(recovered.weak).toBe(false);
    expect(recovered.recoveryStartedAt).toBe(history[7].timestamp);
  });

  it('keeps historical ratings separate from checks and excludes follow-up ratings', () => {
    const mental = { exercise: 'mental', result: 'revealed', reveal: true } as const;
    const metrics = wordMetrics([
      attempt(1, { ...mental, assessment: 'knew' }),
      attempt(2, { ...mental, assessment: 'partial' }),
      attempt(3, { ...mental, assessment: 'did-not-know' }),
      ...Array.from({ length: 20 }, (_, i) =>
        attempt(4 + i, { ...mental, assessment: 'knew', phase: 'followup' }),
      ),
    ]);
    expect(metrics.accuracy).toBeNull();
    expect(metrics.self).toMatchObject({ known: 1, partial: 1, unknown: 1 });
    expect(metrics.profiles.meaning.difficulties).toBe(2);
    expect(metrics.weakSkills.meaning).toBe(true);
  });
});
