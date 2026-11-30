import { useEffect } from 'react';
import { useApp } from '../app/context';
import {
  bindings,
  eventBinding,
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
const registrations = new Set<Registration>();
let composing = false;
const start = () => {
  composing = true;
};
const end = () => {
  composing = false;
};
function dispatch(e: KeyboardEvent) {
  if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || composing) return;
  const element = e.target as HTMLElement;
  const editable = !!element.closest('input,textarea,select,[contenteditable="true"]');
  const key = eventBinding(e);
  if (reservedBinding(key) || (editable && (key === 'Ctrl+KeyZ' || key === 'Ctrl+Shift+KeyZ')))
    return;
  const dialog = !!document.querySelector('[role="dialog"]');
  let matches = [...registrations].flatMap((entry) => {
    if (entry.composing?.() || (dialog && !entry.dialog)) return [];
    return Object.entries(entry.handlers).filter(
      ([action, handler]) =>
        handler &&
        bindings(entry.settings, action).includes(key) &&
        (!editable ||
          (action === 'submit' && (e.code === 'Enter' || e.ctrlKey || e.altKey)) ||
          (['audio', 'reading'].includes(action) && (e.altKey || e.ctrlKey))),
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
    !element.closest('[data-practice-primary]')
  )
    return;
  if (
    editable &&
    action === 'submit' &&
    !(element instanceof HTMLInputElement && element.getAttribute('aria-label') === 'Your answer')
  )
    return;
  e.preventDefault();
  if (!e.repeat) handler?.();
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
  useEffect(() => {
    const entry = { handlers, settings: settings.shortcuts, ...options };
    if (!registrations.size) {
      window.addEventListener('keydown', dispatch);
      window.addEventListener('compositionstart', start);
      window.addEventListener('compositionend', end);
    }
    registrations.add(entry);
    return () => {
      registrations.delete(entry);
      if (!registrations.size) {
        window.removeEventListener('keydown', dispatch);
        window.removeEventListener('compositionstart', start);
        window.removeEventListener('compositionend', end);
        composing = false;
      }
    };
  });
}
