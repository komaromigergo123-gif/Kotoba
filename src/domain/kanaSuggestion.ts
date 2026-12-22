import type { Example, Word } from './models';

const kanaOnly = /^[\p{Script=Hiragana}\p{Script=Katakana}ー]*$/u;
const hiragana = (s: string) =>
  s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));

/** 来る changes its stem's reading with the ending: きた, こない, くれば. */
function irregularStem(ending: string) {
  if (/^(る|れ)/.test(ending)) return 'く';
  if (/^(な|ら|い|よ|さ|ず|ぬ)/.test(ending)) return 'こ';
  return 'き';
}

/**
 * The kana of an inflected form, from the word's own reading (v0.17.0, issue #22 30A):
 * 救う (すくう) read as 救った is すくった. It only replaces the word's kana ending, so it is
 * offered only when the kanji part is unchanged; otherwise there is no suggestion. The learner
 * confirms or edits it; nothing is stored from it alone.
 */
export function suggestKana(surface: string, word: Pick<Word, 'japanese' | 'reading'>) {
  if (!surface || kanaOnly.test(surface)) return undefined;
  const reading = hiragana(word.reading);
  if (surface === word.japanese) return reading;
  let shared = 0;
  while (shared < surface.length && surface[shared] === word.japanese[shared]) shared++;
  // Give kana shared by both back to the endings when the reading does not reach that far.
  const stem = surface.slice(0, shared);
  const ending = surface.slice(shared);
  const wordEnding = word.japanese.slice(shared);
  if (kanaOnly.test(stem) || !kanaOnly.test(ending) || !kanaOnly.test(wordEnding)) return undefined;
  if (!reading.endsWith(hiragana(wordEnding))) return undefined;
  if (/来$/.test(stem) && word.japanese.endsWith('来る') && reading.endsWith('くる'))
    return `${reading.slice(0, -2)}${irregularStem(ending)}${hiragana(ending)}`;
  const read = reading.slice(0, reading.length - wordEnding.length);
  return read ? read + hiragana(ending) : undefined;
}

/** A sentence whose blank has kanji but no kana answer, so only the exact kanji is accepted. */
export function missingKana(example: Example, word: Word | undefined) {
  const blank = (example.segments ?? []).filter((s) => s.blank);
  if (!word || blank.length !== 1 || example.targetVocabularyId !== word.id) return false;
  const { text, acceptedAnswers } = blank[0];
  if (!/\p{Script=Han}/u.test(text)) return false;
  // A literal blank already takes the word's reading.
  if (text.normalize('NFKC').trim() === word.japanese.normalize('NFKC').trim()) return false;
  return !acceptedAnswers.some((answer) => answer && kanaOnly.test(answer));
}
