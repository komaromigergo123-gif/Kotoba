import { useEffect, useRef, type RefObject } from 'react';
import { useApp } from '../app/context';
import {
  bindings,
  eventBinding,
  nativeEditingBinding,
  reservedBinding,
  shortcutLabel,
  type Shortcuts,
} from './shortcutPolicy';

export type ShortcutHandlers = Record<string, (() => void) | undefined>;
interface Registration {
  handlers: ShortcutHandlers;
  settings?: Shortcuts;
  dialog?: boolean;
  composing?: () => boolean;
}
const registrations = new Set<RefObject<Registration>>();
let compositionTarget: EventTarget | null = null;
const start = (e: CompositionEvent) => {
  compositionTarget = e.target;
};
const end = (e: Event) => {
  if (compositionTarget === e.target) compositionTarget = null;
};
function dispatch(e: KeyboardEvent) {
  if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.target === compositionTarget)
    return;
  const element = e.target;
  if (!(element instanceof HTMLElement)) return;
  const answer =
    element instanceof HTMLInputElement && element.hasAttribute('data-practice-answer');
  const editable =
    answer || element.isContentEditable || !!element.closest('input,textarea,select');
  if (editable && !answer) return;
  const key = eventBinding(e);
  // The dispatcher handles keyboard submission; the form still handles button and mobile submits.
  if (answer && e.key === 'Enter') e.preventDefault();
  if (
    e.getModifierState('AltGraph') ||
    (key !== 'Backspace' && reservedBinding(key)) ||
    (answer && nativeEditingBinding(key))
  )
    return;
  const modified = e.altKey || e.ctrlKey;
  const dialog = !!document.querySelector('[role="dialog"]');
  let matches = [...registrations].flatMap(({ current: entry }) => {
    if (entry.composing?.() || (dialog && !entry.dialog)) return [];
    return Object.entries(entry.handlers).filter(
      ([action, handler]) =>
        handler &&
        (key !== 'Backspace' || action === 'removeTile') &&
        (!answer ||
          (action === 'submit' && (e.key === 'Enter' || modified)) ||
          (modified && ['audio', 'reading', 'reveal', 'undo'].includes(action))) &&
        bindings(entry.settings, action).includes(key),
    );
  });
  // Shared primary keys submit in typing context; reveal remains available on other keys.
  if (['Enter', 'Space'].includes(key) && matches.some(([action]) => action === 'submit'))
    matches = matches.filter(([action]) => action !== 'reveal');
  if (matches.length !== 1) return;
  const [action, handler] = matches[0];
  if (e.repeat) {
    e.preventDefault();
    return;
  }
  if (
    (key === 'Enter' || key === 'Space') &&
    element.closest('button') &&
    !element.closest('[data-practice-primary]') &&
    !(action === 'submit' && key === 'Enter' && element.closest('.word-building-tiles'))
  )
    return;
  e.preventDefault();
  handler?.();
}
export function useShortcutLabel() {
  const { settings } = useApp();
  return (action: string) => shortcutLabel(settings.shortcuts, action);
}
/** One dispatcher resolves all currently active actions, including audio and undo. */
export function useShortcuts(
  handlers: ShortcutHandlers,
  options: { dialog?: boolean; composing?: () => boolean } = {},
) {
  const { settings } = useApp();
  const entry = useRef<Registration>({ handlers, settings: settings.shortcuts, ...options });
  useEffect(() => {
    entry.current = { handlers, settings: settings.shortcuts, ...options };
  });
  useEffect(() => {
    if (!registrations.size) {
      window.addEventListener('keydown', dispatch);
      window.addEventListener('compositionstart', start);
      window.addEventListener('compositionend', end);
      window.addEventListener('focusout', end);
    }
    registrations.add(entry);
    return () => {
      registrations.delete(entry);
      if (!registrations.size) {
        window.removeEventListener('keydown', dispatch);
        window.removeEventListener('compositionstart', start);
        window.removeEventListener('compositionend', end);
        window.removeEventListener('focusout', end);
        compositionTarget = null;
      }
    };
  }, []);
}
