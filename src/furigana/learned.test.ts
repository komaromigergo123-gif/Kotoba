import { describe, expect, it } from 'vitest';
import { AttemptHistory } from '../analytics/attemptHistory';
import { groupAttempts } from '../analytics/metrics';
import type { Attempt, Word } from '../domain/models';
import { guidedFixture } from '../guided/fixture';
import { registry } from '../practice/exercises';
import { packExercises } from '../progression/skills';
import { learnedForms, learnedWords } from './learned';

const fixture = guidedFixture(3, false);
const [first, second, third] = fixture.words;
let order = 0;
const success = (word: Word, exercise: Attempt['exercise'], changes: Partial<Attempt> = {}) =>
  ({
    id: `a${order++}`,
    sessionId: 's',
    vocabularyId: word.id,
    questionId: 'q',
    exercise,
    variant: '',
    skill: registry[exercise].skill,
    prompt: '',
    expected: ['answer'],
    answer: 'answer',
    result: 'correct',
    hint: false,
    reveal: false,
    durationMs: 1,
    timestamp: new Date(Date.UTC(2026, 0, 1, 0, order)).toISOString(),
    ...(exercise === 'mental'
      ? { assessment: 'knew', result: 'self-assessed', readingAssisted: false, reveal: true }
      : {}),
    ...changes,
  }) as Attempt;
const all = (word: Word, changes: Partial<Attempt> = {}) =>
  packExercises.map((id) => success(word, id, changes));

describe('fully learned words for sentence furigana (v0.14.11)', () => {
  it('skips pool eligibility until there is evidence for the always-required Flashcard', () => {
    const evidence = groupAttempts(all(first).filter((a) => a.exercise !== 'mental'));
    const untouched = {
      ...first,
      get meanings(): string[] {
        throw new Error('unnecessary pool scan');
      },
    };
    expect(registry.mental.eligible(first, [first], [])).toBe(true);
    expect(learnedWords([untouched], [], evidence).size).toBe(0);
    expect(learnedWords([first], [], groupAttempts(all(first))).has(first.id)).toBe(true);
  });

  it('requires 100% individual progression', () => {
    const attempts = [...all(first), success(second, 'mental')];
    const learned = learnedWords(fixture.words, [], groupAttempts(attempts));
    expect([...learned]).toEqual([first.id]);
    // Progress that later reaches 100% follows the new evidence.
    const more = [...attempts, ...all(second)];
    expect(learnedWords(fixture.words, [], groupAttempts(more)).has(second.id)).toBe(true);
    // Undo or deletion of the evidence takes the status back.
    expect(learnedWords(fixture.words, [], groupAttempts(attempts.slice(1))).size).toBe(0);
  });

  it('reads the saved skills of a history without decoding its answers', () => {
    const attempts = [...all(first), success(second, 'mental')];
    const history = AttemptHistory.of(attempts);
    expect(learnedWords(fixture.words, [], history.skills)).toEqual(
      learnedWords(fixture.words, [], groupAttempts(attempts)),
    );
    const saved = new Map([...history.words].map(([id, entry]) => [id, entry.skills.value]));
    expect([...learnedWords(fixture.words, [], saved)]).toEqual([first.id]);
  });

  it('holds across packs, independent of the pack studied and its exam', () => {
    const other = { ...first, packIds: [...first.packIds, 'pack-02'] };
    const fresh = { ...third, packIds: ['pack-02'] };
    const words = [other, second, fresh];
    const learned = learnedWords(words, [], groupAttempts(all(first)));
    expect(learned.has(first.id)).toBe(true);
    expect(learned.has(fresh.id)).toBe(false);
  });

  it('ignores isolated difficult-word practice and archived words', () => {
    const isolated = all(first, { sessionId: 'isolated-1' });
    expect(learnedWords(fixture.words, [], groupAttempts(isolated)).size).toBe(0);
    const archived = [{ ...first, archived: true }, second, third];
    expect(learnedWords(archived, [], groupAttempts(all(first))).size).toBe(0);
  });
});

describe('learned forms', () => {
  it('leaves a shared written form and reading plain only when every word is learned', () => {
    const twin = { ...first, id: 'twin' };
    expect(learnedForms([first, twin], new Set([first.id]))).toEqual([]);
    expect(learnedForms([first, twin], new Set([first.id, 'twin']))).toEqual([first]);
    // An archived homograph does not keep the reading.
    expect(learnedForms([first, { ...twin, archived: true }], new Set([first.id]))).toEqual([
      first,
    ]);
  });
});
