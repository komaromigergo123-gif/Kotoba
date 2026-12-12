import { Fragment } from 'react';
import { useApp } from '../app/context';
import { annotate, type ReadingWord, type RubyPart } from './annotate';

// Annotated sentences by library array, so a render never analyzes a sentence again.
const results = new WeakMap<readonly ReadingWord[], Map<string, RubyPart[]>>();

export function sentenceRuby(
  text: string,
  words: readonly ReadingWord[],
  referenced: readonly string[] = [],
  conceal?: string,
) {
  let cache = results.get(words);
  if (!cache) results.set(words, (cache = new Map()));
  const key = [text, conceal ?? '', ...referenced].join('\u0000');
  let parts = cache.get(key);
  if (!parts) {
    const hidden: [number, number][] = [];
    if (conceal)
      for (let at = text.indexOf(conceal); at >= 0; at = text.indexOf(conceal, at + 1))
        hidden.push([at, at + conceal.length]);
    parts = annotate(text, words, new Set(referenced), hidden);
    cache.set(key, parts);
  }
  return parts;
}

/**
 * A Japanese sentence with furigana over the kanji the library's authored readings account for
 * (v0.14.9, D22). `conceal` keeps a tested word as written; text without readings renders as is.
 */
export function SentenceText({
  text,
  referenced,
  conceal,
}: {
  text: string;
  referenced?: readonly string[];
  conceal?: string;
}) {
  const { words } = useApp();
  return (
    <>
      {sentenceRuby(text, words, referenced, conceal).map((part, i) =>
        part.reading ? (
          <ruby key={i} className="sentence-ruby">
            {part.text}
            <rt>{part.reading}</rt>
          </ruby>
        ) : (
          <Fragment key={i}>{part.text}</Fragment>
        ),
      )}
    </>
  );
}
