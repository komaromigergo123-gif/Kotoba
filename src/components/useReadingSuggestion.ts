import { useEffect, useState, useSyncExternalStore } from 'react';
import { analyzedTokens, requestAnalysis, subscribeAnalyzer } from '../furigana/analyzer';

const kana = /^[\p{Script=Hiragana}\p{Script=Katakana}ー]+$/u;
const japaneseText = /^[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}ー々〆ヶ]+$/u;
const hiragana = (s: string) =>
  s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));

/**
 * A reading to offer for a new word (v0.17.0, issue #22 32A): the word itself when it is kana,
 * otherwise the bundled dictionary's reading once it is available. It is offered, never filled
 * in: homographs and names read in other ways, so the learner accepts it.
 */
export function useReadingSuggestion(text: string, enabled: boolean) {
  const [settled, setSettled] = useState('');
  useEffect(() => {
    if (!enabled) return;
    // Wait for a pause in typing before asking the analyzer.
    const timer = setTimeout(() => setSettled(text.trim()), 400);
    return () => clearTimeout(timer);
  }, [text, enabled]);
  const tokens = useSyncExternalStore(subscribeAnalyzer, () => analyzedTokens(settled));
  useEffect(() => {
    if (enabled && settled && !kana.test(settled) && japaneseText.test(settled))
      requestAnalysis(settled);
  }, [settled, enabled]);
  if (!enabled || !settled || settled !== text.trim()) return undefined;
  if (kana.test(settled)) return settled;
  if (!tokens?.length || tokens.map(({ surface }) => surface).join('') !== settled)
    return undefined;
  const parts = tokens.map(({ surface, reading }) =>
    kana.test(surface) ? surface : reading && hiragana(reading),
  );
  return parts.every((part) => part && kana.test(part)) ? parts.join('') : undefined;
}
