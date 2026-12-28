import {
  Fragment,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type FocusEvent,
  type PointerEvent,
} from 'react';
import { useApp } from '../app/context';
import { lexicalGroups, wordReadings, type IdentityWord } from './identity';
import { readRevealed, subscribeRevealed, toggleRevealed, useFuriganaMode } from './mode';
import { learnedForms, useLearnedWords } from './learned';
import { annotate, type ReadingWord, type RubyPart } from './annotate';
import { analyzedTokens, analyzerState, requestAnalysis, subscribeAnalyzer } from './analyzer';
import { contextRuby, type AnalyzedToken } from './context';

const kanji = /[㐀-䶿一-鿿豈-﫿々〆ヶ]/u;

// The sentence's own vocabulary, by library array and references, for stable annotate indexes.
const ownWords = new WeakMap<readonly ReadingWord[], Map<string, ReadingWord[]>>();
function referencedWords(words: readonly ReadingWord[], referenced: readonly string[]) {
  let byKey = ownWords.get(words);
  if (!byKey) ownWords.set(words, (byKey = new Map()));
  const key = referenced.join('\u0000');
  let list = byKey.get(key);
  if (!list) {
    const ids = new Set(referenced);
    byKey.set(key, (list = words.filter((w) => ids.has(w.id))));
  }
  return list;
}

/** Every occurrence of the concealed surface. */
function hiddenRanges(text: string, conceal?: string) {
  const hidden: [number, number][] = [];
  if (conceal)
    for (let at = text.indexOf(conceal); at >= 0; at = text.indexOf(conceal, at + 1))
      hidden.push([at, at + conceal.length]);
  return hidden;
}

/** Whether the sentence has kanji outside the concealed ranges, so it can take readings. */
export function readable(text: string, conceal?: string) {
  const hidden = hiddenRanges(text, conceal);
  return [...text].some((c, i) => kanji.test(c) && !hidden.some(([a, b]) => i >= a && i < b));
}

// Ruby parts by library array, so a render never computes a sentence again.
const results = new WeakMap<readonly ReadingWord[], Map<string, RubyPart[]>>();
const analyzed = new WeakMap<readonly AnalyzedToken[], Map<string, RubyPart[]>>();

/**
 * Ruby parts for a sentence: the analyzer's contextual readings with the sentence's own
 * vocabulary read as authored where it applies (v0.14.9, D22), or, without `tokens` (loading or
 * unavailable), the library's authored readings alone. `conceal` is never read.
 */
export function sentenceRuby(
  text: string,
  words: readonly ReadingWord[],
  referenced: readonly string[] = [],
  conceal?: string,
  tokens?: readonly AnalyzedToken[],
) {
  let cache = results.get(words);
  if (!cache) results.set(words, (cache = new Map()));
  const key = [text, conceal ?? '', ...referenced].join('\u0000');
  let library = cache.get(key);
  const hidden = hiddenRanges(text, conceal);
  if (!library) {
    library = annotate(text, words, new Set(referenced), hidden);
    cache.set(key, library);
  }
  if (!tokens) return library;
  let byTokens = analyzed.get(tokens);
  if (!byTokens) analyzed.set(tokens, (byTokens = new Map()));
  const contextual = [key, words.length].join('\u0000');
  let parts = byTokens.get(contextual);
  if (!parts) {
    const own = referencedWords(words, referenced);
    const authored = annotate(text, own, new Set(referenced), hidden);
    parts = contextRuby(text, tokens, { own, authored, library, hidden });
    byTokens.set(contextual, parts);
  }
  return parts;
}

type ShownPart = RubyPart & { pending?: boolean; known?: boolean; shown?: boolean; group?: number };

/** Placeholder ruby for kanji still waiting for readings, so their arrival moves no line. */
function withPlaceholders(parts: ShownPart[], hidden: [number, number][]) {
  const out: ShownPart[] = [];
  let at = 0;
  for (const part of parts) {
    const pieces = part.reading ? [part.text] : (part.text.match(runs) ?? []);
    for (const piece of pieces) {
      const end = at + piece.length;
      const open = !hidden.some(([a, b]) => at < b && end > a);
      out.push(part.reading ? part : { text: piece, pending: open && kanji.test(piece) });
      at = end;
    }
  }
  return out;
}

/** Keyboard focus only: a tap or click focuses the word too, but toggles it by itself. */
function focusVisible(element: Element) {
  try {
    return element.matches(':focus-visible');
  } catch {
    return true;
  }
}

const runs = /[㐀-䶿一-鿿豈-﫿々〆ヶ]+|[^㐀-䶿一-鿿豈-﫿々〆ヶ]+/gu;

/**
 * A Japanese sentence with furigana over its kanji (v0.14.9, D22). Readings come from the bundled
 * analyzer in context, with the sentence's own vocabulary read as authored; while the analyzer
 * loads, or when it is unavailable, the library's readings show. `conceal` keeps a tested word as
 * written. Text without readings renders as is.
 */
export function SentenceText({
  text,
  referenced,
  conceal,
  readingShown,
}: {
  text: string;
  referenced?: readonly string[];
  conceal?: string;
  /**
   * Words whose reading is already shown beside the sentence (feedback, introductions, answer
   * reviews): their readings in the sentence are redundant and stay plain (v0.14.11).
   */
  readingShown?: readonly IdentityWord[];
}) {
  const { words } = useApp();
  const mode = useFuriganaMode();
  // Only adaptive readings need the library's preparation and history.
  const learned = useLearnedWords(mode === 'unlearned');
  const owner = `${useId()}\u0000${text}`;
  const tapped = useSyncExternalStore(subscribeRevealed, readRevealed, readRevealed);
  const [hovered, setHovered] = useState<{ text: string; group: number }>();
  const [focused, setFocused] = useState<{ text: string; group: number }>();
  const pointer = useRef('');
  const tokens = useSyncExternalStore(subscribeAnalyzer, () => analyzedTokens(text));
  const failed = useSyncExternalStore(subscribeAnalyzer, () => analyzerState() === 'failed');
  const wanted = readable(text, conceal);
  useEffect(() => {
    if (wanted && !tokens) requestAnalysis(text);
  }, [text, wanted, tokens, failed]);
  const pending = wanted && !tokens && !failed;
  const parts = sentenceRuby(text, words, referenced, conceal, tokens);
  // Hidden readings (v0.14.12): every reading on demand; with Unlearned words, readings of fully
  // learned words and of words read beside the sentence (v0.14.11); none when always visible.
  const known = useMemo(() => {
    if (mode === 'always') return parts.map(() => false);
    if (mode === 'on-demand') return parts.map((part) => !!part.reading);
    const forms = learnedForms(words, learned);
    const own = (referenced ?? []).flatMap((id) => {
      const word = learned.has(id) ? words.find((w) => w.id === id) : undefined;
      return word && !forms.includes(word) ? [word] : [];
    });
    const sets = [forms, [...own, ...(readingShown ?? [])]].map((list) =>
      wordReadings(text, parts, list, tokens),
    );
    return parts.map((_, i) => sets.some((set) => set[i]));
  }, [mode, text, parts, words, learned, referenced, readingShown, tokens]);
  const groups = useMemo(() => lexicalGroups(text, parts, tokens), [text, parts, tokens]);
  // One word's reading at a time: the hovered (mouse), focused (keyboard) or tapped word.
  const open = new Set(
    [
      hovered?.text === text ? hovered.group : undefined,
      focused?.text === text ? focused.group : undefined,
      tapped?.owner === owner ? tapped.group : undefined,
    ].filter((group) => group !== undefined),
  );
  const marked: ShownPart[] = parts.map((part, i) =>
    part.reading && known[i]
      ? { ...part, known: true, shown: open.has(groups[i]), group: groups[i] }
      : part,
  );
  const shown = pending ? withPlaceholders(marked, hiddenRanges(text, conceal)) : marked;
  const reveal = (group: number) => ({
    tabIndex: 0,
    onPointerDown: (event: PointerEvent) => (pointer.current = event.pointerType),
    onPointerEnter: (event: PointerEvent) => {
      if (event.pointerType === 'mouse') setHovered({ text, group });
    },
    onPointerLeave: (event: PointerEvent) => {
      if (event.pointerType === 'mouse') setHovered(undefined);
    },
    // A tap or pen toggles the word; a mouse shows it while hovering only.
    onClick: () => {
      if (pointer.current !== 'mouse') toggleRevealed(owner, group);
      pointer.current = '';
    },
    onFocus: (event: FocusEvent) => {
      if (focusVisible(event.currentTarget)) setFocused({ text, group });
    },
    onBlur: () => setFocused(undefined),
  });
  return (
    <span
      className="sentence-text"
      data-furigana={pending ? 'pending' : tokens ? 'context' : 'library'}
    >
      {shown.map((part, i) =>
        part.reading && part.known ? (
          <ruby
            key={i}
            className="sentence-ruby"
            data-known=""
            data-shown={part.shown ? '' : undefined}
            {...reveal(part.group!)}
          >
            {part.text}
            <rt>{part.reading}</rt>
          </ruby>
        ) : part.reading ? (
          <ruby key={i} className="sentence-ruby">
            {part.text}
            <rt>{part.reading}</rt>
          </ruby>
        ) : part.pending ? (
          <ruby key={i} className="sentence-ruby">
            {part.text}
            <rt aria-hidden="true">{' '}</rt>
          </ruby>
        ) : (
          <Fragment key={i}>{part.text}</Fragment>
        ),
      )}
    </span>
  );
}
