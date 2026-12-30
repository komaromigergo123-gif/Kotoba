import { useLayoutEffect, useRef, type RefObject } from 'react';

/**
 * Live edit highlights and cues (v0.16.8, owner issue #20). While a field is edited, the content
 * it produces in the editor's preview gets a steady purple highlight: the specific item (one
 * meaning, one choice, the blank, the translation), never the whole card. Highlights are painted
 * with the CSS Custom Highlight API, so the preview's DOM, focus, caret and IME are untouched;
 * browsers without it mark the containing element instead.
 */
export type EditField =
  | 'japanese'
  | 'reading'
  | 'meaning'
  | 'answer'
  | 'sentence'
  | 'translation'
  | 'blank'
  | 'typed'
  | 'choice'
  | 'variant'
  | 'linked-meaning'
  | 'note'
  | 'word-note'
  /** One meaning's prompt hint (#26). */
  | 'prompt-hint'
  /** Hide note: focusing it alone does not show After answering (that would move it). */
  | 'hide-note';

export interface EditTarget {
  field: EditField;
  /** The literal text to find; without it the whole element is highlighted. */
  text?: string;
  /** Offsets in the sentence's text: the blank in a full sentence. */
  range?: [number, number];
}

/** The field being edited, read from `data-edit` and `data-edit-key` in the editor. */
export interface EditFocus {
  field: EditField;
  key?: string;
}

export function editFocusOf(element: Element | null): EditFocus | undefined {
  const field = element?.closest<HTMLElement>('[data-edit]')?.dataset.edit as EditField | undefined;
  if (!field) return undefined;
  const key = element?.closest<HTMLElement>('[data-edit-key]')?.dataset.editKey;
  return { field, key };
}

type Mode = 'text' | 'item' | 'whole' | 'range';
interface Place {
  selector: string;
  mode: Mode;
}

/** Where each field's content appears in the practice renderers a preview uses. */
const places: Record<EditField, Place[]> = {
  japanese: [
    { selector: '.question-prompt:not(.contextual-prompt)', mode: 'item' },
    { selector: '.match-card.japanese-card', mode: 'item' },
    { selector: '.answer-card', mode: 'item' },
    { selector: '.learning-reading', mode: 'item' },
  ],
  reading: [
    { selector: '.learning-reading', mode: 'item' },
    { selector: '.preview-summary dd[lang="ja"]', mode: 'item' },
  ],
  meaning: [
    { selector: '.question-prompt.english-prompt', mode: 'item' },
    { selector: '.answer-card', mode: 'item' },
    { selector: '.match-meaning', mode: 'item' },
    { selector: '.learning-meaning', mode: 'item' },
    { selector: '.preview-summary dd:not([lang])', mode: 'item' },
  ],
  answer: [{ selector: '.preview-summary dd:not([lang])', mode: 'item' }],
  sentence: [
    { selector: '.contextual-prompt .sentence-text', mode: 'whole' },
    { selector: '.learning-sentence .sentence-text', mode: 'whole' },
  ],
  translation: [
    { selector: '.context-translation', mode: 'whole' },
    { selector: '.sentence-translation', mode: 'whole' },
  ],
  blank: [
    { selector: '.contextual-prompt .sentence-text', mode: 'text' },
    { selector: '.learning-sentence .sentence-text', mode: 'range' },
  ],
  typed: [{ selector: '.preview-summary dd[lang="ja"]', mode: 'item' }],
  choice: [{ selector: '.answer-card', mode: 'item' }],
  variant: [{ selector: '.preview-summary dd[lang="ja"]', mode: 'item' }],
  'linked-meaning': [{ selector: '.learning-meaning', mode: 'whole' }],
  note: [{ selector: '.learning-note', mode: 'whole' }],
  'word-note': [{ selector: '.learning-word-note', mode: 'whole' }],
  'prompt-hint': [{ selector: '.prompt-hint', mode: 'whole' }],
  'hide-note': [],
};

/** The blank as practice shows it in a sentence exercise. */
export const BLANK_GAP = '＿＿＿';

const separators = [' / ', ' · ', ', '];

/**
 * Where `needle` stands in `text` as one whole item of a list such as “save / rescue” or
 * “救う · すくう” (so “save” never matches inside “save (someone)”); the first such occurrence.
 */
export function findItem(text: string, needle: string): [number, number] | undefined {
  if (!needle) return undefined;
  for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + 1)) {
    const end = at + needle.length;
    const before = text.slice(0, at);
    const after = text.slice(end);
    const startOk = !before.trim() || separators.some((s) => before.endsWith(s));
    const endOk = !after.trim() || separators.some((s) => after.startsWith(s));
    if (startOk && endOk) return [at, end];
  }
  return undefined;
}

const skipped = 'rt, rp, .sr-only, .learning-reading-actions, .prompt-audio';

/** The element's visible text nodes (readings over kanji excluded) with their offsets. */
function textNodes(element: Element) {
  const nodes: { node: Text; start: number }[] = [];
  let text = '';
  const walker = element.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) =>
      node.parentElement?.closest(skipped) && element.contains(node.parentElement!.closest(skipped))
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_ACCEPT,
  });
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    nodes.push({ node: node as Text, start: text.length });
    text += node.nodeValue ?? '';
  }
  return { nodes, text };
}

function rangeOf(element: Element, from: number, to: number) {
  const { nodes } = textNodes(element);
  const range = element.ownerDocument.createRange();
  const locate = (offset: number, end: boolean) => {
    for (const { node, start } of nodes) {
      const length = node.nodeValue?.length ?? 0;
      if (offset < start + length || (end && offset === start + length)) {
        return { node, offset: offset - start };
      }
    }
    return undefined;
  };
  const a = locate(from, false);
  const b = locate(to, true);
  if (!a || !b) return undefined;
  range.setStart(a.node, a.offset);
  range.setEnd(b.node, b.offset);
  return range;
}

/** The ranges of a target in a preview; empty when the preview does not show it. */
export function targetRanges(root: Element, target: EditTarget) {
  const ranges: { range: Range; element: Element }[] = [];
  for (const place of places[target.field]) {
    for (const element of root.querySelectorAll(place.selector)) {
      const { text } = textNodes(element);
      let span: [number, number] | undefined;
      if (place.mode === 'whole') span = text.trim() ? [0, text.length] : undefined;
      else if (place.mode === 'range')
        span = target.range && text.length >= target.range[1] ? target.range : undefined;
      else if (place.mode === 'text') {
        const needle = target.field === 'blank' ? BLANK_GAP : (target.text ?? '');
        const at = needle ? text.indexOf(needle) : -1;
        span = at >= 0 ? [at, at + needle.length] : undefined;
      } else span = findItem(text, target.text ?? '');
      if (!span || span[0] === span[1]) continue;
      const range = rangeOf(element, span[0], span[1]);
      if (range) ranges.push({ range, element });
    }
  }
  return ranges;
}

const NAME = 'kotoba-editing';
type HighlightRegistry = {
  set: (name: string, value: unknown) => void;
  delete: (name: string) => void;
};
const registry = () =>
  (globalThis.CSS as unknown as { highlights?: HighlightRegistry } | undefined)?.highlights;
const HighlightClass = () =>
  (globalThis as unknown as { Highlight?: new (...ranges: Range[]) => unknown }).Highlight;

function clear(root: Element | null) {
  registry()?.delete(NAME);
  root
    ?.querySelectorAll('[data-editing]')
    .forEach((element) => element.removeAttribute('data-editing'));
}

/**
 * Scroll `root` itself (a compact preview with its own scroll, v0.16.9) so `rect` is inside it;
 * the page and the dialog never scroll.
 */
export function revealWithin(root: Element, rect: DOMRect) {
  const box = root.getBoundingClientRect();
  if (root.scrollHeight <= root.clientHeight) return;
  if (rect.bottom > box.bottom) root.scrollTop += rect.bottom - box.bottom + 8;
  else if (rect.top < box.top) root.scrollTop -= box.top - rect.top + 8;
}

/** Paint the target's highlight in `root`; false when the preview does not show it. */
export function paintHighlight(root: Element, target: EditTarget) {
  const found = targetRanges(root, target);
  const highlights = registry();
  const Highlight = HighlightClass();
  root
    .querySelectorAll('[data-editing]')
    .forEach((element) => element.removeAttribute('data-editing'));
  if (highlights && Highlight) {
    if (found.length) highlights.set(NAME, new Highlight(...found.map(({ range }) => range)));
    else highlights.delete(NAME);
  } else for (const { element } of found) element.setAttribute('data-editing', '');
  if (found.length) revealWithin(root, found[0].range.getBoundingClientRect());
  return found.length > 0;
}

/**
 * Keep the target highlighted in the preview at `ref` while the preview changes (the draft, the
 * exercise, readings arriving); `onMissing` runs when the shown exercise cannot show it.
 */
export function useEditHighlight(
  ref: RefObject<HTMLElement | null>,
  target: EditTarget | undefined,
  scope: string,
  onMissing?: () => void,
) {
  const missing = useRef(onMissing);
  missing.current = onMissing;
  const key = target ? JSON.stringify(target) : '';
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root || !target) return clear(root);
    let frame = 0;
    const paint = () => {
      frame = 0;
      return paintHighlight(root, target);
    };
    if (!paint()) missing.current?.();
    const observer = new MutationObserver(() => {
      if (!frame) frame = requestAnimationFrame(paint);
    });
    observer.observe(root, { subtree: true, childList: true, characterData: true });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      clear(root);
    };
  }, [key, scope, ref]);
}

/** What a cue's ring and a finger need around a control. */
const CLEARANCE = 12;

/**
 * Scroll an editor so `element` is fully clear of what is pinned over it: the header, the compact
 * phone preview and the action bar (v0.17.0). A taller element keeps its start in view, a text
 * area its caret's line. Outside an editor the browser's own scrolling is enough.
 */
export function keepInView(element: HTMLElement, smooth = false) {
  const behavior = smooth ? 'smooth' : 'instant';
  const content = element.closest<HTMLElement>('.dialog-content');
  // Pinned controls are always in view.
  if (content && element.closest('.dialog-header, .editor-actions, .editor-side')) return;
  if (!content) return element.scrollIntoView({ block: 'nearest', behavior });
  const frame = element.closest('.editor-frame');
  const pinned = [
    content.querySelector('.dialog-header'),
    frame?.getAttribute('data-preview') === 'feedback' &&
    window.matchMedia('(max-width: 880px)').matches
      ? frame.querySelector('.editor-side')
      : null,
  ];
  const box = content.getBoundingClientRect();
  const height = window.visualViewport?.height ?? window.innerHeight;
  const top = Math.max(
    box.top,
    ...pinned.map((node) => (node ? node.getBoundingClientRect().bottom : 0)),
  );
  const actions = frame?.querySelector<HTMLElement>('.editor-actions');
  const sticky = actions && getComputedStyle(actions).position === 'sticky';
  const bottom = Math.min(
    box.bottom,
    height,
    sticky ? actions.getBoundingClientRect().top : Number.POSITIVE_INFINITY,
  );
  let { top: from, bottom: to } = element.getBoundingClientRect();
  if (element instanceof HTMLTextAreaElement && to - from > bottom - top - 2 * CLEARANCE) {
    const line = parseFloat(getComputedStyle(element).lineHeight) || 24;
    const before = element.value.slice(0, element.selectionEnd).split('\n').length;
    to = Math.min(to, from + before * line + CLEARANCE - element.scrollTop);
    from = Math.max(from, to - line - CLEARANCE);
  }
  const below = to + CLEARANCE - bottom;
  const above = top + CLEARANCE - from;
  const by = above > 0 ? -above : below > 0 ? Math.min(below, -above) : 0;
  if (by) content.scrollBy({ top: by, behavior });
}

/**
 * A required next action: bring `element` into view, clear of anything pinned over it, and pulse
 * it gently in purple twice (a static outline with reduced motion). The class is removed when the
 * cue ends.
 */
export function pulse(element: Element | null | undefined) {
  if (!(element instanceof HTMLElement)) return;
  const reduced =
    window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
    document.documentElement.dataset.motion === 'off';
  keepInView(element, !reduced);
  element.classList.remove('cue-pulse');
  void element.offsetWidth;
  element.classList.add('cue-pulse');
  const done = () => element.classList.remove('cue-pulse');
  // Two pulses (or the static outline for as long).
  window.setTimeout(done, 1500);
}
