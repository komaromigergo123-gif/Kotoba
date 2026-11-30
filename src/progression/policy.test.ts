import { describe, it, expect } from 'vitest';
import { preparation, examResult, packContents } from './policy';
import { defaultConfig, type Attempt, type Session } from '../domain/models';
import { starterWords } from '../domain/starter';
const attempt = (changes: Partial<Attempt> = {}): Attempt => ({
  id: 'a',
  sessionId: 's',
  vocabularyId: 'word',
  questionId: 'q',
  exercise: 'ja-en-type',
  variant: '',
  skill: 'recall',
  prompt: '',
  expected: ['answer'],
  answer: 'answer',
  result: 'correct',
  hint: false,
  reveal: false,
  durationMs: 1,
  timestamp: new Date().toISOString(),
  ...changes,
});
describe('pack preparation', () => {
  it('requires both recall directions and separate sessions without waiting', () => {
    expect(preparation([attempt({ exercise: 'ja-en-choice', skill: 'recognition' })]).percent).toBe(
      25,
    );
    const meaning = attempt();
    const production = attempt({ exercise: 'en-ja-type' });
    expect(preparation([meaning, production]).percent).toBe(75);
    expect(preparation([meaning, { ...production, sessionId: 'other' }]).percent).toBe(100);
  });
  it('never credits assisted, self-rated, revealed, skipped, incorrect or corrective answers', () => {
    for (const changes of [
      { hint: true },
      { readingAssisted: true },
      { audioAssisted: true },
      { result: 'self-assessed' },
      { result: 'revealed' },
      { result: 'skipped' },
      { result: 'incorrect' },
      { phase: 'corrective' },
      { equivalent: true },
    ]) {
      expect(preparation([attempt(changes as Partial<Attempt>)]).percent).toBe(0);
    }
  });
});
it('scores all planned targets and never completes an unanswered exam', () => {
  const word = starterWords()[0];
  const session = {
    id: 's',
    config: defaultConfig,
    status: 'completed',
    questions: [
      { id: 'q', targets: [word] },
      { id: 'unanswered', targets: [word] },
    ],
  } as Session;
  const result = examResult(session, [attempt({ vocabularyId: word.id })]);
  expect(result).toMatchObject({
    score: 50,
    correct: 1,
    unanswered: 1,
    complete: false,
    grade: 'F',
  });
});
it('distinguishes edited contents while ignoring pack word order', () => {
  const words = starterWords().slice(0, 2);
  expect(packContents(words)).toBe(packContents([...words].reverse()));
  expect(packContents(words)).not.toBe(
    packContents([{ ...words[0], meanings: ['Changed'] }, words[1]]),
  );
});
