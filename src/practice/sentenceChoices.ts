import { japanese, type Example, type Word } from '../domain/models';
import { meaningAnswers, translationReviewKey } from '../domain/meanings';
import type { Random } from './random';

/**
 * The wrong choices of Sentence completion (multiple choice) (v0.17.1, issue #23, D47). One policy
 * for sessions, preparation, retries, edits and editor previews.
 *
 * A sentence with its own wrong choices (`distractors`, the learner's or a pack author's) uses
 * exactly those. Every other sentence is automatic: the choices are other words of the session's
 * scope, only when nothing local suggests one could also be right. No conjugation is invented: an
 * inflected blank takes the inflected forms other sentences of the scope already contain, and
 * otherwise plain dictionary forms.
 */
export const MAX_WRONG_CHOICES = 3;

export interface WrongChoice {
  id: string;
  label: string;
}

const fold = (text: string) => japanese(text, true);
const kana = /^[\p{Script=Hiragana}\p{Script=Katakana}ー]+$/u;

export const singleBlank = (example: Example) => {
  const blanks = example.segments.filter((segment) => segment.blank);
  return blanks.length === 1 && blanks[0].acceptedAnswers.length ? blanks[0] : undefined;
};

/** The learner's or author's own wrong choices replace the automatic ones. */
export const manualChoices = (example: Example) => !!example.distractors?.length;

/** Every written form or reading that answers the blank, folded to hiragana. */
function correctForms(word: Word, example: Example) {
  const blank = singleBlank(example);
  if (!blank) return new Set<string>();
  const forms = [blank.text, ...blank.acceptedAnswers];
  // The word's other spellings and readings answer a blank that is the word as written.
  if (
    [word.japanese, ...word.acceptedJapanese, word.reading].some(
      (f) => fold(f) === fold(blank.text),
    )
  )
    forms.push(word.japanese, ...word.acceptedJapanese, word.reading, ...word.readings);
  return new Set(forms.map(fold));
}

/** Own wrong choices that really are wrong; an equivalent of a correct answer is never offered. */
export function validManualChoices(word: Word, example: Example) {
  const correct = correctForms(word, example);
  const seen = new Set<string>();
  return (example.distractors ?? []).filter((label) => {
    const key = fold(label);
    if (!key || correct.has(key) || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// —— What the choice policy reads of a word, computed once per word object. ——
interface Traits {
  forms: Set<string>;
  answers: Set<string>;
  tokens: Set<string>;
  /** The content words of each meaning. */
  meanings: string[][];
  verb: boolean;
}
const traits = new WeakMap<Word, Traits>();
const FUNCTION_WORDS = new Set(
  'a an and as at be by for from in into is it of off on or out over sb so someone something somebody sth that the their then this to up with one ones oneself etc very'.split(
    ' ',
  ),
);
/** Crude and symmetrical, so it only ever finds more words related, never fewer. */
const stem = (token: string) => {
  let s = token.replace(/(?:'s|’s)$/, '');
  if (s.length > 4) s = s.replace(/(?:ing|ied|ies|ed|es|er|ly|s|e|y)$/, '');
  else if (s.length > 3) s = s.replace(/(?:s|e|y)$/, '');
  return s.replace(/(.)\1$/, '$1');
};
function contentTokens(text: string) {
  return text
    .normalize('NFKC')
    .toLocaleLowerCase('en')
    .split(/[^\p{L}\p{N}'’]+/u)
    .filter((token) => token && !FUNCTION_WORDS.has(token))
    .map(stem);
}
function traitsOf(word: Word): Traits {
  let own = traits.get(word);
  if (!own) {
    const answers = meaningAnswers(word);
    const meanings = answers.map(contentTokens);
    traits.set(
      word,
      (own = {
        forms: new Set(
          [word.japanese, ...word.acceptedJapanese, word.reading, ...word.readings].map(fold),
        ),
        answers: new Set(answers.map(translationReviewKey)),
        tokens: new Set(meanings.flat()),
        meanings,
        verb: word.meanings.some((meaning) => /^to\s/i.test(meaning.trim())),
      }),
    );
  }
  return own;
}
const intersects = <T>(a: Set<T>, b: Set<T>) => {
  for (const value of b) if (a.has(value)) return true;
  return false;
};

const formIndices = new WeakMap<Word[], Map<string, Word[]>>();
function byForm(pool: Word[]) {
  let index = formIndices.get(pool);
  if (!index) {
    index = new Map();
    for (const word of pool)
      for (const form of traitsOf(word).forms) {
        const list = index.get(form);
        if (list) list.push(word);
        else index.set(form, [word]);
      }
    formIndices.set(pool, index);
  }
  return index;
}

/** Whether `other` may stand in the blank as a wrong choice under this label. */
function safeTest(word: Word, example: Example, pool: Word[], answerPool: Word[]) {
  const target = traitsOf(word);
  const correct = correctForms(word, example);
  const blank = fold(singleBlank(example)!.text);
  const sentence = fold(example.japanese);
  const translation = new Set(contentTokens(example.translation));
  const linked = new Set(example.vocabularyIds);
  const related = (other: Word) => {
    const own = traitsOf(other);
    return (
      intersects(target.answers, own.answers) ||
      intersects(target.tokens, own.tokens) ||
      // The translation names it, so it may fit the sentence as well.
      own.meanings.some((tokens) => tokens.length > 0 && tokens.every((t) => translation.has(t)))
    );
  };
  return (other: Word, label: string) => {
    const key = fold(label);
    if (
      !key ||
      other.id === word.id ||
      other.archived ||
      linked.has(other.id) ||
      correct.has(key) ||
      sentence.includes(key) ||
      key.includes(blank) ||
      blank.includes(key) ||
      intersects(target.forms, traitsOf(other).forms) ||
      related(other)
    )
      return false;
    // A homograph of the label can still mean the same as the tested word.
    return ![...(byForm(pool).get(key) ?? []), ...(byForm(answerPool).get(key) ?? [])].some(
      (same) => same.id !== word.id && related(same),
    );
  };
}

/** What a blank adds to the word's written form: 救う → 救った ends in った. */
function inflection(word: Word, text: string) {
  if (fold(text) === fold(word.japanese)) return undefined;
  let shared = 0;
  while (shared < text.length && text[shared] === word.japanese[shared]) shared++;
  const tail = text.slice(shared);
  return shared && kana.test(tail) ? tail : undefined;
}
const softened = (ending: string) => ending.replace(/だ$/, 'た').replace(/で$/, 'て');

const contextIndices = new WeakMap<Example[], Map<string, string[]>>();
/** The forms the scope's sentences already practice, by word. */
function contextForms(context: Example[]) {
  let index = contextIndices.get(context);
  if (!index) {
    index = new Map();
    for (const example of context) {
      const blank = example.targetVocabularyId && singleBlank(example);
      if (!blank) continue;
      const list = index.get(example.targetVocabularyId!);
      if (list) list.push(blank.text);
      else index.set(example.targetVocabularyId!, [blank.text]);
    }
    contextIndices.set(context, index);
  }
  return index;
}
const scriptOf = (text: string) =>
  /\p{Script=Han}/u.test(text) ? 'kanji' : /\p{Script=Katakana}/u.test(text) ? 'kata' : 'hira';

/** A stable order that changes with the draw but never with the rest of the pool. */
function order(draw: number, id: string) {
  let hash = (Math.floor(draw * 2 ** 32) ^ 0x9e3779b9) | 0;
  for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 0x01000193);
  hash = Math.imul(hash ^ (hash >>> 15), 0x85ebca6b);
  return (hash ^ (hash >>> 13)) >>> 0;
}

/** Every safe automatic choice of a sentence with how well it fits the blank's form. */
export function automaticCandidates(
  word: Word,
  example: Example,
  pool: Word[],
  answerPool: Word[] = pool,
  context: Example[] = [],
) {
  const blank = singleBlank(example);
  if (!blank) return [];
  const safe = safeTest(word, example, pool, answerPool);
  const ending = inflection(word, blank.text);
  const forms = contextForms(context);
  const { verb } = traitsOf(word);
  return pool.flatMap((other) => {
    const own = ending
      ? (forms.get(other.id) ?? []).flatMap((form) => {
          const tail = inflection(other, form);
          return tail && safe(other, form) ? [{ form, tail: softened(tail) }] : [];
        })
      : [];
    const same = own.find(({ tail }) => tail === softened(ending!));
    const similar = own.find(({ tail }) => tail.at(-1) === softened(ending!).at(-1));
    if (same) return [{ word: other, label: same.form, fit: 4 }];
    if (similar) return [{ word: other, label: similar.form, fit: 3 }];
    if (!safe(other, other.japanese)) return [];
    const alike =
      other.japanese.at(-1) === word.japanese.at(-1) ||
      other.tags.some((tag) => word.tags.includes(tag)) ||
      scriptOf(other.japanese) === scriptOf(word.japanese);
    const fit = traitsOf(other).verb !== verb ? 0 : alike ? 2 : 1;
    return [{ word: other, label: other.japanese, fit }];
  });
}

/** Whether the sentence can be asked with choices: its own, or at least one safe automatic one. */
export function hasSentenceChoices(word: Word, example: Example, pool: Word[]) {
  if (!singleBlank(example)) return false;
  if (manualChoices(example)) return validManualChoices(word, example).length > 0;
  const safe = safeTest(word, example, pool, pool);
  return pool.some((other) => safe(other, other.japanese));
}

/**
 * The wrong choices for a new question. Automatic ones differ between draws (the caller's seed),
 * prefer the best-fitting forms and are fixed once the question is saved.
 */
export function wrongChoices(
  word: Word,
  example: Example,
  pool: Word[],
  rng: Random,
  answerPool: Word[] = pool,
  context: Example[] = [],
): WrongChoice[] {
  if (manualChoices(example))
    return validManualChoices(word, example)
      .slice(0, MAX_WRONG_CHOICES)
      .map((label, i) => ({ id: `distractor:${example.id}:${i}`, label }));
  const draw = rng();
  const wide = automaticCandidates(word, example, pool, answerPool, context);
  // Eligibility knows the session's scope only; the library beyond it just narrows the choice.
  const ranked = (wide.length ? wide : automaticCandidates(word, example, pool, pool, context))
    .map((item) => ({ ...item, at: order(draw, item.word.id) }))
    .sort((a, b) => b.fit - a.fit || a.at - b.at);
  const chosen: typeof ranked = [];
  for (const item of ranked) {
    if (chosen.length === MAX_WRONG_CHOICES) break;
    // Two spellings of one word, or two words that read alike, are not two choices.
    if (chosen.some((c) => intersects(traitsOf(c.word).forms, traitsOf(item.word).forms))) continue;
    if (chosen.some((c) => fold(c.label) === fold(item.label))) continue;
    chosen.push(item);
  }
  return chosen.map(({ word: other, label }) => ({ id: `word:${other.id}`, label }));
}

/** The choices in a stable order: an edit that keeps an option keeps its place. */
export function orderedChoices(choices: WrongChoice[], rng: Random) {
  const draw = rng();
  return [...choices].sort((a, b) => order(draw, a.id) - order(draw, b.id));
}

/** Every wrong choice a saved question of this sentence may keep after an edit. */
export function sentenceOptions(
  word: Word,
  example: Example,
  pool: Word[],
  answerPool: Word[],
  context: Example[],
): WrongChoice[] {
  if (manualChoices(example))
    return validManualChoices(word, example).map((label, i) => ({
      id: `distractor:${example.id}:${i}`,
      label,
    }));
  const safe = singleBlank(example) && safeTest(word, example, pool, answerPool);
  return automaticCandidates(word, example, pool, answerPool, context).flatMap(
    ({ word: other, label }) => [
      { id: `word:${other.id}`, label },
      // A saved dictionary form stays offered when a better-fitting form appears later.
      ...(safe && label !== other.japanese && safe(other, other.japanese)
        ? [{ id: `word:${other.id}`, label: other.japanese }]
        : []),
    ],
  );
}
