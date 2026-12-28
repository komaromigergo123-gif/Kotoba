import { it, expect } from 'vitest';
import { completionAnswers, sentenceForm } from './conjugation';
import { starterWords } from '../domain/starter';
it.each([
  ['急ぐ', 'いそぐ', '急いだ', 'いそいだ', 'past tense'],
  ['買う', 'かう', '買わない', 'かわない', 'negative form'],
  ['食べる', 'たべる', '食べます', 'たべます', 'polite form'],
  ['勉強する', 'べんきょうする', '勉強した', 'べんきょうした', 'past tense'],
  ['行く', 'いく', '行った', 'いった', 'past tense'],
  ['来る', 'くる', '来ない', 'こない', 'negative form'],
  ['寒い', 'さむい', '寒かった', 'さむかった', 'past tense'],
])('requires %s in its sentence form', (japanese, reading, text, kana, message) => {
  const word = { ...starterWords()[0], japanese, reading };
  expect(sentenceForm(word, text)?.message).toContain(message);
  const input = [text, japanese, reading, '別の答え'];
  const answers = completionAnswers(word, text, input);
  expect(answers).toEqual(expect.arrayContaining([text, kana, '別の答え']));
  expect(answers).not.toContain(japanese);
  expect(answers).not.toContain(reading);
  expect(input).toHaveLength(4);
});
it('leaves uncertain and literal forms alone', () => {
  expect(sentenceForm({ japanese: '足', reading: 'あし' }, '急いだ')).toBeUndefined();
});
