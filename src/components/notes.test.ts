import { describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { exampleSchema, wordSchema, type Example } from '../domain/models';
import { contextualAnswers } from '../domain/meanings';
import { initialHidden, legacyNoteShown, shownNote, storedHidden } from '../domain/notes';
import { VocabularyFeedback } from '../practice/VocabularyFeedback';
import { registry } from '../practice/exercises';
import { draftFromExample, exampleFromDraft } from './sentenceDraft';
import { draftFromWord, renameMeaning, wordFromDraft } from './wordDraft';
import { liveDraft } from './WordEditor';
import { sentencePreviews, wordNeed, wordPreviews } from './previews';

// The sentence's furigana renderer needs the app's library; the sentence text is enough here.
vi.mock('../furigana/SentenceText', () => ({
  SentenceText: ({ text }: { text: string }) => text,
}));

// v0.16.9 (owner issue #21): explicit Hide note choices, the word's own meanings as the feedback
// definition, live previews of pending edits and missing-configuration guidance. Synthetic data.

const t = '2024-01-01T00:00:00.000Z';
const word = (id: string, japanese: string, reading: string, meanings: string[], extra = {}) =>
  wordSchema.parse({
    id,
    japanese,
    reading,
    meanings,
    createdAt: t,
    updatedAt: t,
    ...extra,
  });
const shiren = word('shiren', '試練', 'しれん', ['trial', 'ordeal', 'test'], {
  meaningDetails: [
    { id: 's-trial', meaning: 'trial', acceptedAnswers: [] },
    { id: 's-ordeal', meaning: 'ordeal', acceptedAnswers: ['hardship (accepted only)'] },
  ],
});
const NOTE = '試練（しれん）— trial......................';
const sentence: Example = exampleSchema.parse({
  id: 'ex-shiren',
  japanese: '旅人は厳しい試練を乗り越えた。',
  translation: 'The traveler overcame a severe trial.',
  vocabularyIds: ['shiren'],
  targetVocabularyId: 'shiren',
  targetSurface: '試練',
  contextMeanings: ['hardship'],
  segments: [
    { text: '旅人は厳しい', blank: false, acceptedAnswers: [] },
    { text: '試練', blank: true, acceptedAnswers: ['試練', 'しれん'] },
    { text: 'を乗り越えた。', blank: false, acceptedAnswers: [] },
  ],
  explanation: NOTE,
});
const html = (props: Parameters<typeof VocabularyFeedback>[0]) =>
  renderToStaticMarkup(createElement(VocabularyFeedback, props));

describe('note visibility (D43)', () => {
  it('reproduces the filtered dictionary-like note, then shows it exactly when unhidden', () => {
    // The earlier filter treated it as a restatement: an older note stays hidden on first use.
    expect(legacyNoteShown(NOTE, shiren, shiren.meanings)).toBeUndefined();
    expect(shownNote(NOTE, undefined, shiren, shiren.meanings)).toBeUndefined();
    expect(initialHidden(NOTE, undefined, shiren, shiren.meanings)).toBe(true);
    // The learner's explicit choice is applied exactly, punctuation included.
    expect(shownNote(NOTE, false, shiren, shiren.meanings)).toBe(NOTE);
    expect(shownNote(NOTE, true, shiren, shiren.meanings)).toBeUndefined();
    expect(shownNote('   ', false, shiren, shiren.meanings)).toBeUndefined();
  });

  it('keeps an already visible older note visible and checks Hide note for new notes', () => {
    const tip = 'Often used for hardships that build character.';
    expect(shownNote(tip, undefined, shiren, shiren.meanings)).toBe(tip);
    expect(initialHidden(tip, undefined, shiren, shiren.meanings)).toBe(false);
    expect(initialHidden('', undefined, shiren, shiren.meanings)).toBe(true);
    expect(initialHidden(undefined, undefined, undefined, [])).toBe(true);
    expect(initialHidden(tip, true, shiren, shiren.meanings)).toBe(true);
  });

  it('stores a choice only when the note or its checkbox changes', () => {
    const original = { text: NOTE, hidden: undefined, initial: true };
    expect(storedHidden(NOTE, true, original)).toBeUndefined();
    expect(storedHidden(NOTE, false, original)).toBe(false);
    expect(storedHidden(`${NOTE}!`, true, original)).toBe(true);
    expect(storedHidden('', false, original)).toBeUndefined();
    expect(storedHidden('', true, undefined)).toBeUndefined();
    expect(storedHidden('New tip', true, undefined)).toBe(true);
  });

  it('round-trips the sentence note choice without changing the text (Cancel stores nothing)', () => {
    const draft = draftFromExample(sentence, 'shiren', shiren);
    expect(draft.explanationHidden).toBe(true);
    const options = { wordId: 'shiren', target: shiren, initial: draft };
    // Untouched: stored exactly as before, without a choice.
    expect(exampleFromDraft(draft, sentence, options)).toStrictEqual(sentence);
    const shown = exampleFromDraft({ ...draft, explanationHidden: false }, sentence, options);
    expect(shown.explanation).toBe(NOTE);
    expect(shown.explanationHidden).toBe(false);
    const edited = exampleFromDraft(
      { ...draft, explanationHidden: false, explanation: '試練（しれん）— trial!' },
      sentence,
      options,
    );
    expect(edited.explanation).toBe('試練（しれん）— trial!');
    // Reopened: the stored choice is the checkbox.
    expect(draftFromExample(shown, 'shiren', shiren).explanationHidden).toBe(false);
    const hiddenAgain = exampleFromDraft(
      { ...draftFromExample(shown, 'shiren', shiren), explanationHidden: true },
      shown,
      { wordId: 'shiren', target: shiren },
    );
    expect(hiddenAgain.explanationHidden).toBe(true);
    expect(hiddenAgain.explanation).toBe(NOTE);
    // Grading data and context meanings are kept exactly.
    expect(hiddenAgain.segments).toStrictEqual(sentence.segments);
    expect(hiddenAgain.contextMeanings).toEqual(['hardship']);
  });

  it('round-trips the word note choice independently of the sentence note', () => {
    const withNote = { ...shiren, notes: NOTE };
    const draft = draftFromWord(withNote);
    expect(draft.notesHidden).toBe(true);
    expect(wordFromDraft(draft, withNote, { id: 'shiren' })).toStrictEqual(withNote);
    const shown = wordFromDraft({ ...draft, notesHidden: false }, withNote, { id: 'shiren' });
    expect(shown.notesHidden).toBe(false);
    expect(shown.notes).toBe(NOTE);
    expect(draftFromWord(shown).notesHidden).toBe(false);
    // Older data and older backups parse without the choice; newer ones keep it.
    expect(wordSchema.parse(withNote).notesHidden).toBeUndefined();
    expect(wordSchema.parse(shown).notesHidden).toBe(false);
    expect(exampleSchema.parse({ ...sentence, explanationHidden: true }).explanationHidden).toBe(
      true,
    );
    // Backups and synchronization validate words with the same schema (src/backup/snapshot.ts).
    const backup = wordSchema.array().parse(JSON.parse(JSON.stringify([shown])));
    expect(backup[0].notesHidden).toBe(false);
  });

  it('shows a visible note exactly, once, and never an empty note block', () => {
    const visible = { ...sentence, explanationHidden: false };
    const both = html({
      word: { ...shiren, notes: NOTE, notesHidden: false },
      example: visible,
      contextual: true,
      readOnly: true,
    });
    expect(both.match(/learning-note/g)).toHaveLength(1);
    expect(both).not.toContain('learning-word-note');
    expect(both).toContain('trial......................');
    const hidden = html({ word: shiren, example: sentence, contextual: true, readOnly: true });
    expect(hidden).not.toContain('learning-note');
    const word = html({
      word: { ...shiren, notes: 'A word tip.', notesHidden: false },
      example: { ...sentence, explanationHidden: true },
      readOnly: true,
    });
    expect(word).toContain('learning-word-note');
    expect(word).not.toContain('class="learning-note"');
  });
});

describe('the feedback definition is the word’s own meanings (D44)', () => {
  it('ignores stale context meanings, linked-sense answers and accepted-only answers', () => {
    const linked = { ...sentence, meaningId: 's-ordeal' };
    expect(contextualAnswers(shiren, linked)).toContain('hardship (accepted only)');
    for (const example of [sentence, linked]) {
      const out = html({ word: shiren, example, contextual: true, readOnly: true });
      expect(out).toContain('<p class="learning-meaning">trial / ordeal / test</p>');
      expect(out).not.toContain('hardship');
    }
    // Grading is unchanged: the sentence's context answers are still what context grading uses.
    expect(contextualAnswers(shiren, sentence)).toEqual(['hardship']);
  });

  it('follows a renamed meaning in previews and feedback', () => {
    const draft = renameMeaning(draftFromWord(shiren), 's-trial', 'trial (hardship)');
    const renamed = wordFromDraft(draft, shiren, { id: 'shiren' });
    const out = html({ word: renamed, example: sentence, contextual: true, readOnly: true });
    expect(out).toContain('trial (hardship) / ordeal / test');
    const previews = wordPreviews(renamed, [renamed], [sentence]);
    const typing = previews.find((entry) => entry.id === 'ja-en-type')!.question!;
    expect(registry['ja-en-type'].evaluate(typing, 'trial (hardship)')).toBe(true);
    expect(previews.at(-1)).toEqual({ id: 'after-answering', label: 'After answering' });
  });

  it('keeps the rule against repeating a visible prompt', () => {
    const out = html({ word: shiren, prompt: 'trial / ordeal / test', readOnly: true });
    expect(out).not.toContain('learning-meaning');
  });
});

describe('live previews of pending edits', () => {
  const draft = draftFromWord(shiren);
  it('includes text typed but not added, and chip edits not committed', () => {
    const typed = liveDraft(draft, { meaningInput: 'challenge' });
    expect(typed.senses.map((sense) => sense.meaning)).toEqual([
      'trial',
      'ordeal',
      'test',
      'challenge',
    ]);
    const edited = liveDraft(draft, { chipEdit: { key: 's-trial', value: 'trial run' } });
    expect(edited.senses[0].meaning).toBe('trial run');
    expect(liveDraft(draft, { answerInput: 'tribulation' }).wordAnswers).toEqual(['tribulation']);
    expect(liveDraft(draft, { variantInput: 'しれん' }).variants).toEqual(['しれん']);
    expect(liveDraft(draft, { readingInput: 'しれ' }).readings).toEqual(['しれ']);
    // Refused values are left out of the preview; the draft itself never changes.
    expect(liveDraft(draft, { meaningInput: 'ordeal' })).toBe(draft);
    expect(liveDraft(draft, {})).toBe(draft);
    expect(draft.senses).toHaveLength(3);
  });
});

describe('missing-configuration guidance', () => {
  const matsu = word('matsu', '待つ', 'まつ', ['to wait']);
  const wait: Example = exampleSchema.parse({
    id: 'ex-matsu',
    japanese: 'ここでしばらく待っていてくれ。',
    translation: 'Wait here for a while.',
    vocabularyIds: ['matsu'],
    targetVocabularyId: 'matsu',
    targetSurface: '待って',
    segments: [
      { text: 'ここでしばらく', blank: false, acceptedAnswers: [] },
      { text: '待って', blank: true, acceptedAnswers: ['待って', 'まって'] },
      { text: 'いてくれ。', blank: false, acceptedAnswers: [] },
    ],
  });
  const exampleOnly: Example = { ...wait, id: 'ex-plain', segments: [], targetSurface: undefined };
  delete (exampleOnly as Partial<Example>).targetVocabularyId;

  it('names the sentence a word preview needs, under its normal name', () => {
    expect(wordNeed('sentence-choice', matsu, [])).toEqual({ needs: 'sentence' });
    expect(wordNeed('sentence-choice', matsu, [exampleOnly])).toEqual({
      needs: 'blank',
      sentences: ['ex-plain'],
    });
    expect(wordNeed('sentence-choice', matsu, [wait, exampleOnly])).toEqual({
      needs: 'choices',
      sentences: ['ex-matsu'],
    });
    expect(wordNeed('sentence-completion', matsu, [wait])).toBeUndefined();
    const second = { ...wait, id: 'ex-2' };
    expect(wordNeed('sentence-choice', matsu, [wait, second])?.sentences).toEqual([
      'ex-matsu',
      'ex-2',
    ]);
    const choice = wordPreviews(matsu, [matsu], [wait]).find((e) => e.id === 'sentence-choice')!;
    expect(choice).toEqual({
      id: 'sentence-choice',
      label: 'Sentence choice',
      needs: 'choices',
      sentences: ['ex-matsu'],
    });
    // One wrong choice: a working question in both paths, without saving or reselecting.
    const withChoice = { ...wait, distractors: ['すぐ'] };
    expect(
      wordPreviews(matsu, [matsu], [withChoice]).find((e) => e.id === 'sentence-choice')!.question,
    ).toBeDefined();
    expect(sentencePreviews(matsu, [matsu], withChoice)[2].question).toBeDefined();
    // Removing the final choice returns to the guidance, not an error.
    expect(sentencePreviews(matsu, [matsu], { ...withChoice, distractors: [] })[2].needs).toBe(
      'choices',
    );
  });
});
