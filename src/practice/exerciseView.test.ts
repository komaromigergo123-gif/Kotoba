import { describe, expect, it, vi } from 'vitest';
import { createElement, createRef, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { defaultConfig, defaultSettings, type ExerciseId, type Question } from '../domain/models';
import { exampleSchema, wordSchema } from '../domain/models';
import { starterWords } from '../domain/starter';
import { exercises, registry, seeded } from './exercises';
import {
  ChoiceOptions,
  MatchingBoard,
  QuestionPrompt,
  TypedAnswer,
  WordPrompt,
} from './ExerciseView';
import { modeRules, sessionMode, type ExerciseMode } from './exerciseMode';
import { PracticeFeedback, type Observation } from './PracticeFeedback';
import { RecallCard } from './RecallCard';
import { WordBuilding } from './WordBuilding';
import { AcceptAnswer } from './AcceptAnswer';

// v0.17.0 (issue #22, 77B): introductions, practice, editor previews, assessments and exams show
// a question with the same renderers; every difference is a rule of its mode.

vi.mock('../furigana/SentenceText', () => ({ SentenceText: ({ text }: { text: string }) => text }));
vi.mock('../components/DifficultyButton', () => ({ DifficultyButton: () => null }));
vi.mock('./ExerciseFooter', () => ({
  FooterSlot: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('../app/context', () => ({ useApp: () => ({ settings: defaultSettings, words: [] }) }));

const t = '2024-01-01T00:00:00.000Z';
const target = wordSchema.parse({
  id: 'sukuu',
  japanese: '救う',
  reading: 'すくう',
  meanings: ['save (someone)', 'rescue'],
  createdAt: t,
  updatedAt: t,
});
const example = exampleSchema.parse({
  id: 'e',
  japanese: '彼を救った。',
  translation: 'I saved him.',
  vocabularyIds: ['sukuu'],
  targetVocabularyId: 'sukuu',
  targetSurface: '救った',
  segments: [
    { text: '彼を', blank: false, acceptedAnswers: [] },
    { text: '救った', blank: true, acceptedAnswers: ['救った', 'すくった'] },
    { text: '。', blank: false, acceptedAnswers: [] },
  ],
  distractors: ['笑った'],
});
const pool = [target, ...starterWords()];
const question = (id: ExerciseId): Question => ({
  ...registry[id].generate(target, pool, seeded(1), defaultConfig, 5, [example]),
  id: 'q',
  example,
});
const html = (node: ReactNode) =>
  renderToStaticMarkup(createElement(MemoryRouter, null, node)).replace(/ id="[^"]*"/g, '');
const noop = () => {};

/** The question as a mode shows it: before answering, or after with its outcome. */
function shown(q: Question, mode: ExerciseMode, result?: 'correct' | 'incorrect' | 'revealed') {
  const render = registry[q.exercise].render;
  const answered = !!result;
  const wrong = q.choices.find((choice) => choice.id !== target.id)?.id;
  if (render === 'introduction') return html(createElement(WordPrompt, { word: target }));
  if (render === 'matching')
    return html(
      createElement(MatchingBoard, {
        question: q,
        mode,
        selected: '',
        leftResolved: () => (result ? { result } : undefined),
        rightResolved: () => (result ? { result } : undefined),
        disabled: answered,
        onSelect: noop,
        onMatch: noop,
      }),
    );
  return html([
    createElement(QuestionPrompt, { key: 'p', question: q, mode, answered }),
    render === 'choice'
      ? createElement(ChoiceOptions, {
          key: 'a',
          question: q,
          mode,
          answered,
          chosen: result === 'incorrect' ? wrong : undefined,
          disabled: answered,
          onChoose: noop,
        })
      : render === 'typing'
        ? createElement(TypedAnswer, {
            key: 'a',
            question: q,
            mode,
            inputRef: createRef<HTMLInputElement>(),
            value: answered ? 'answer' : '',
            submitted: answered,
            result,
            disabled: answered,
            kana: true,
            onValueChange: noop,
            onSubmit: noop,
          })
        : null,
  ]);
}
// Markers that only tell the page's own keyboard handling which field is the session's.
const plain = (markup: string) => markup.replace(/ data-practice-answer="true"/g, '');

describe('one renderer for every mode', () => {
  const all = exercises.map(({ id }) => id);
  it('covers every active exercise, both sentence types included', () => {
    expect(all).toEqual(
      expect.arrayContaining(['matching', 'word-building', 'mental', 'introduction']),
    );
    expect(all).toEqual(expect.arrayContaining(['sentence-completion', 'sentence-choice']));
  });

  it.each(all)('%s: initial, correct, incorrect and revealed match practice in a preview', (id) => {
    const q = question(id);
    const before = JSON.stringify(q);
    for (const result of [undefined, 'correct', 'incorrect', 'revealed'] as const)
      expect(plain(shown(q, 'preview', result))).toBe(plain(shown(q, 'practice', result)));
    expect(plain(shown(q, 'assessment'))).toBe(plain(shown(q, 'practice')));
    expect(JSON.stringify(q)).toBe(before);
  });

  it.each(all)('%s: exams ask the same question and never show an outcome', (id) => {
    const q = question(id);
    expect(plain(shown(q, 'exam'))).toBe(plain(shown(q, 'practice')));
    const neutral = shown(q, 'exam', 'correct');
    expect(shown(q, 'exam', 'incorrect')).toBe(neutral);
    expect(neutral).not.toMatch(/correct-choice|incorrect|matched|data-result|Correct pair/);
    // The Final exam names the exercise in its section header instead of the instruction line.
    expect(shown(q, 'final-exam')).not.toMatch(/<p class="muted">Type the/);
  });

  it('shares Word building, Flashcards and introductions with the same controls', () => {
    const tiles = question('word-building').tiles!;
    const building = (submitted?: string[]) =>
      html(
        createElement(WordBuilding, {
          tiles,
          selected: [0],
          submitted,
          result: 'correct',
          disabled: !!submitted,
          onSelect: noop,
          onRemove: noop,
          onClear: noop,
          onCheck: noop,
          submitLabel: 'Check answer',
        }),
      );
    expect(building()).toContain('Check answer');
    expect(building(['救'])).toContain('data-result="correct"');
    const card = (readOnly: boolean, revealed: boolean) =>
      html(
        createElement(RecallCard, {
          word: target,
          example,
          revealed,
          onReveal: noop,
          onRate: noop,
          readOnly,
        }),
      );
    for (const revealed of [false, true]) expect(card(true, revealed)).toBe(card(false, revealed));
    expect(card(true, false)).not.toContain('rescue');
    expect(card(true, true)).toContain('Knew it');
  });

  it('gives a preview the practice feedback, with its actions left to practice', () => {
    const q = question('sentence-completion');
    const feedback = (result: Observation['result'], readOnly: boolean) =>
      html(
        createElement(PracticeFeedback, {
          feedback: { result, expected: q.expected },
          question: q,
          word: target,
          target,
          promptTranslation: true,
          readOnly,
        }),
      );
    for (const result of ['correct', 'incorrect', 'revealed'] as const)
      expect(feedback(result, true)).toBe(feedback(result, false));
    expect(feedback('correct', true)).toContain('save (someone) / rescue');
    expect(feedback('revealed', true)).toContain('Answer revealed');
    // The prompt already shows the translation.
    expect(feedback('incorrect', true)).not.toContain('I saved him.');
  });

  it('offers lookup only for incorrect typed submissions outside protected questions', () => {
    const q = question('reading');
    for (const mode of ['practice', 'preview'] as const) {
      expect(shown(q, mode, 'incorrect')).toContain('Look up answer');
      for (const result of [undefined, 'correct', 'revealed'] as const)
        expect(shown(q, mode, result)).not.toContain('Look up');
    }
    for (const mode of ['assessment', 'exam', 'final-exam'] as const)
      expect(shown(q, mode, 'incorrect')).not.toContain('Look up');
  });

  it('states every restriction as a rule of the mode', () => {
    expect(modeRules.preview.records).toBe(false);
    expect(modeRules.preview.audio).toBe(false);
    for (const mode of ['exam', 'final-exam'] as const)
      expect(modeRules[mode]).toMatchObject({ outcome: false, reveal: false, correct: false });
    expect(modeRules.assessment).toMatchObject({ reveal: false, correct: false });
    expect(sessionMode(defaultConfig)).toBe('practice');
    expect(sessionMode({ ...defaultConfig, guidedCheck: true })).toBe('assessment');
    expect(sessionMode({ ...defaultConfig, mode: 'exam', feedbackMode: 'deferred' })).toBe('exam');
  });
});

describe('Accept once and Always accept name their scope (28A)', () => {
  const accept = (id: ExerciseId, onOnce?: () => void) =>
    html(
      createElement(AcceptAnswer, {
        question: question(id),
        answer: ' save ',
        onOnce,
        onAlways: noop,
      }),
    ).replace(/<[^>]+>/g, '');
  it('names the word for a typed meaning', () => {
    expect(accept('ja-en-type', noop)).toContain('Accept once');
    expect(accept('ja-en-type', noop)).toContain('Always accept “save”');
    expect(accept('ja-en-type', noop)).toContain('Always accept applies to 救う.');
  });
  it('names the blank for a sentence', () => {
    expect(accept('sentence-completion', noop)).toContain(
      'Always accept applies to this blank: 彼を救った。',
    );
  });
  it('offers no correction of an attempt in a preview', () => {
    expect(accept('ja-en-type')).not.toContain('Accept once');
  });
});
