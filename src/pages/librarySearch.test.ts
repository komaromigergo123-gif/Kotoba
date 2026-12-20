import { expect, it } from 'vitest';
import { starterWords } from '../domain/starter';
import { searchIndex, searchQuery, matchesQuery, selectPage } from './librarySearch';
it('finds explicit readings through romaji without semantic or answer fuzziness', () => {
  const word = {
    ...starterWords()[0],
    japanese: '装備',
    reading: 'そうび',
    readings: ['ソウビ'],
    meanings: ['equipment'],
  };
  const index = searchIndex([word]).get(word.id)!;
  for (const query of ['soubi', 'SOUBI', 'そうび', '装備', 'equipment'])
    expect(matchesQuery(index, searchQuery(query))).toBe(true);
  expect(matchesQuery(index, searchQuery('gear'))).toBe(false);
});
it('selects and deselects the visible page without dropping selections from other pages', () => {
  const first = Array.from({ length: 50 }, (_, i) => String(i)),
    second = ['50', '51'];
  expect(selectPage(first, second, true)).toHaveLength(52);
  expect(selectPage([...first, ...second], first, false)).toEqual(second);
  expect(selectPage(first, first, true)).toHaveLength(50);
});
it("Overview's Search words matches written form, kana, meanings and accepted alternatives, not notes", () => {
  const word = {
    ...starterWords()[0],
    japanese: '救う',
    reading: 'すくう',
    readings: [],
    meanings: ['save (someone)'],
    meaningDetails: [
      { id: 'sense-1', meaning: 'save (someone)', acceptedAnswers: ['rescue', 'to save'] },
    ],
    notes: 'appears in chapter three',
  };
  const index = searchIndex([word], false).get(word.id)!;
  for (const query of ['救', 'すくう', 'sukuu', 'save', 'RESCUE', ' to save '])
    expect(matchesQuery(index, searchQuery(query))).toBe(true);
  expect(matchesQuery(index, searchQuery('chapter'))).toBe(false);
  // Vocabulary keeps searching notes.
  expect(matchesQuery(searchIndex([word]).get(word.id)!, searchQuery('chapter'))).toBe(true);
});
