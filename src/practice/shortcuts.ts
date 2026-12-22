import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { useApp } from '../app/context';
import {
  bindingMatch,
  bindings,
  eventBinding,
  answerInputBinding,
  dispatchableBinding,
  submitTakesPriority,
  shortcutLabel,
  type Shortcuts,
} from './shortcutPolicy';

export type ShortcutHandlers = Record<string, (() => void) | undefined>;
interface Registration {
  handlers: ShortcutHandlers;
  settings?: Shortcuts;
  dialog?: boolean;
  composing?: () => boolean;
  settling?: () => boolean;
}
const registrations = new Set<RefObject<Registration>>();
const editedAnswers = new WeakSet<HTMLInputElement>();
const recordEdit = (e: Event) => {
  if (e.target instanceof HTMLInputElement && e.target.hasAttribute('data-practice-answer'))
    editedAnswers.add(e.target);
};
let compositionTarget: EventTarget | null = null;
/** When Enter or Space last acted, and how long another press can belong to the same action. */
let primaryHandledAt = -Infinity;
const REPEAT_MS = 1500;
const start = (e: CompositionEvent) => {
  compositionTarget = e.target;
};
const end = (e: Event) => {
  if (compositionTarget === e.target) compositionTarget = null;
};
/** A click or tap in between makes the next Enter or Space a new decision. */
const pointer = () => {
  primaryHandledAt = -Infinity;
};
function dispatch(e: KeyboardEvent) {
  if (
    e.defaultPrevented ||
    e.isComposing ||
    e.keyCode === 229 ||
    e.target === compositionTarget ||
    e.getModifierState('AltGraph')
  )
    return;
  const element = e.target;
  if (!(element instanceof HTMLElement)) return;
  const answer =
    element instanceof HTMLInputElement && element.hasAttribute('data-practice-answer');
  const editable =
    answer || element.isContentEditable || !!element.closest('input,textarea,select');
  if (editable && !answer) return;
  const key = eventBinding(e);
  // Desktop autofocus can land on the next answer before the learner asks to undo
  // the previous one. Preserve browser undo after any edit, even if it cleared the input.
  const emptyAnswerUndo =
    answer && key === 'Ctrl+KeyZ' && !element.value && !editedAnswers.has(element);
  if (answer && key === 'Ctrl+KeyZ' && !emptyAnswerUndo) return;
  // The dispatcher handles keyboard submission; the form still handles button and mobile submits.
  if (answer && e.key === 'Enter') e.preventDefault();
  const primary = submitTakesPriority(key);
  if (e.repeat && primary && element.closest('[data-practice-primary], .practice-active button')) {
    e.preventDefault();
    return;
  }
  const dialog = !!document.querySelector('[role="dialog"]');
  const found = [...registrations].flatMap(({ current: entry }) => {
    if (entry.composing?.() || (dialog && !entry.dialog)) return [];
    return Object.entries(entry.handlers).flatMap(([action, handler]) => {
      if (
        !handler ||
        !dispatchableBinding(action, key) ||
        (answer && !answerInputBinding(action, key) && !(action === 'undo' && emptyAnswerUndo)) ||
        (emptyAnswerUndo && action !== 'undo')
      )
        return [];
      const rank = bindingMatch(bindings(entry.settings, action), e);
      return rank ? [{ action, handler, rank }] : [];
    });
  });
  // The key itself decides before a position saved by an earlier version.
  const best = Math.max(0, ...found.map(({ rank }) => rank));
  let matches = found
    .filter(({ rank }) => rank === best)
    .map(({ action, handler }) => [action, handler] as const);
  // Shared primary keys submit in typing context; reveal remains available on other keys.
  if (primary && matches.some(([action]) => action === 'submit'))
    matches = matches.filter(([action]) => action !== 'reveal');
  if (matches.length !== 1) return;
  const [action, handler] = matches[0];
  // A second Enter or Space meant for the last question must not reveal, or leave, the one that
  // has just replaced it (v0.17.0, 75B). Other keys, later presses and an Enter that follows a
  // rating or a click act as usual.
  if (
    primary &&
    performance.now() - primaryHandledAt < REPEAT_MS &&
    ['reveal', 'next', 'submit'].includes(action) &&
    // A key pressed on the new question's own focused button is meant for it.
    !element.closest('button[data-practice-primary]') &&
    [...registrations].some(({ current: entry }) => entry.settling?.())
  ) {
    e.preventDefault();
    return;
  }
  if (e.repeat) {
    e.preventDefault();
    return;
  }
  if (
    primary &&
    element.closest('button') &&
    !element.closest('[data-practice-primary]') &&
    // A focused character tile (clicked or tabbed to) must not swallow Check answer: the key
    // checks the answer instead of activating the tile again.
    !(action === 'submit' && element.closest('.word-building-tiles, .word-building-answer-tiles'))
  )
    return;
  e.preventDefault();
  // A key in between, such as a rating, makes the next Enter or Space a new decision.
  primaryHandledAt = primary ? performance.now() : -Infinity;
  handler?.();
}
export function useShortcutLabel() {
  const { settings } = useApp();
  return (action: string) => shortcutLabel(settings.shortcuts, action);
}
/** How long a newly shown question ignores a leftover Enter or Space. */
export const QUESTION_SETTLE_MS = 400;
/**
 * Whether the question shown under `key` has just appeared. An answer already edited is a
 * deliberate one, so the caller leaves it out.
 */
export function useSettling(key: string) {
  const shown = useRef({ key: '', at: 0 });
  useLayoutEffect(() => {
    shown.current = { key, at: performance.now() };
  }, [key]);
  return () => performance.now() - shown.current.at < QUESTION_SETTLE_MS;
}
/** One dispatcher resolves all currently active actions, including audio and undo. */
export function useShortcuts(
  handlers: ShortcutHandlers,
  options: { dialog?: boolean; composing?: () => boolean; settling?: () => boolean } = {},
) {
  const { settings } = useApp();
  const entry = useRef<Registration>({ handlers, settings: settings.shortcuts, ...options });
  // Update at commit, before the browser can deliver a key for the newly rendered state
  // (a passive effect could still dispatch the previous render's handlers).
  useLayoutEffect(() => {
    entry.current = { handlers, settings: settings.shortcuts, ...options };
  });
  useEffect(() => {
    if (!registrations.size) {
      window.addEventListener('keydown', dispatch);
      window.addEventListener('pointerdown', pointer, true);
      window.addEventListener('input', recordEdit, true);
      window.addEventListener('compositionstart', start);
      window.addEventListener('compositionend', end);
      window.addEventListener('focusout', end);
    }
    registrations.add(entry);
    return () => {
      registrations.delete(entry);
      if (!registrations.size) {
        window.removeEventListener('keydown', dispatch);
        window.removeEventListener('pointerdown', pointer, true);
        window.removeEventListener('input', recordEdit, true);
        window.removeEventListener('compositionstart', start);
        window.removeEventListener('compositionend', end);
        window.removeEventListener('focusout', end);
        compositionTarget = null;
      }
    };
  }, []);
}
