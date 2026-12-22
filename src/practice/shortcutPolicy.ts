import { z } from 'zod';
import { familiarityLabels, mentalRatingLabels } from '../domain/labels';

const numbered = (prefix: string, count: number) =>
  Array.from({ length: count }, (_, i) => `${prefix}${i + 1}`);
export const wordTileActions = numbered('tile', 10);
export const actionIds = [
  'reveal',
  'repeat',
  'submit',
  'next',
  'unknown',
  'partial',
  'known',
  'study',
  'alreadyKnown',
  'reading',
  'audio',
  'sentenceAudio',
  'undo',
  'skip',
  ...numbered('choice', 4),
  ...numbered('left', 6),
  ...numbered('right', 6),
  ...wordTileActions,
  'removeTile',
] as const;
export type ShortcutAction = (typeof actionIds)[number];
/**
 * Keyboard settings in workflow order (PA-22). Study introduction and Introduction already known
 * are retired (PA-08: introductions use Continue and the familiarity ratings); their saved
 * bindings are kept but no longer shown.
 */
export const shortcutGroups: { title: string; actions: ShortcutAction[] }[] = [
  { title: 'Answering', actions: ['submit', 'next', 'reveal', 'skip', 'undo', 'repeat'] },
  { title: 'Ratings', actions: ['unknown', 'partial', 'known'] },
  { title: 'Audio & readings', actions: ['audio', 'sentenceAudio', 'reading'] },
  { title: 'Choices', actions: numbered('choice', 4) as ShortcutAction[] },
  {
    title: 'Matching',
    actions: [...numbered('left', 6), ...numbered('right', 6)] as ShortcutAction[],
  },
  { title: 'Tiles', actions: [...wordTileActions, 'removeTile'] as ShortcutAction[] },
];
export const shortcutSchema = z.record(z.string(), z.array(z.string().min(1).max(80)).max(8));
export type Shortcuts = z.infer<typeof shortcutSchema>;
export const defaultShortcuts: Shortcuts = {
  reveal: ['Alt+KeyR', 'KeyR', 'Enter', 'Space'],
  repeat: ['Enter'],
  // A saved binding list is kept as is; an action without one follows these defaults, so
  // learners who never changed Check answer receive Space with v0.14.5.
  submit: ['Enter', 'Space'],
  next: ['Enter', 'Space'],
  unknown: ['Digit1'],
  partial: ['Digit2'],
  known: ['Digit3'],
  study: ['Enter', 'Space', 'Digit1'],
  alreadyKnown: ['Digit2'],
  reading: ['Alt+Shift+KeyF'],
  audio: ['Alt+KeyP'],
  sentenceAudio: ['Alt+Shift+KeyP'],
  undo: ['Alt+KeyZ', 'Ctrl+KeyZ'],
  skip: [],
  removeTile: ['Backspace'],
  ...Object.fromEntries(wordTileActions.map((action, i) => [action, [`Digit${(i + 1) % 10}`]])),
  ...Object.fromEntries(numbered('choice', 4).map((a, i) => [a, [`Digit${i + 1}`]])),
  ...Object.fromEntries(numbered('left', 6).map((a, i) => [a, [`Digit${i + 1}`]])),
  ...Object.fromEntries(
    numbered('right', 6).map((a, i) => [a, [`Key${String.fromCharCode(65 + i)}`]]),
  ),
};
export const actionLabel = (action: string) =>
  ({
    reveal: 'Reveal answer',
    repeat: 'New session',
    submit: 'Check answer',
    removeTile: 'Remove last character',
    next: 'Continue',
    unknown: `${familiarityLabels.unfamiliar} / ${mentalRatingLabels['did-not-know']}`,
    // Flashcards no longer rate partially (v0.16.6); Familiarize keeps Partially familiar.
    partial: familiarityLabels.partial,
    known: `${familiarityLabels.familiar} / ${mentalRatingLabels.knew}`,
    study: 'Study introduction',
    alreadyKnown: 'Introduction already known',
    reading: 'Show reading',
    audio: 'Play pronunciation',
    sentenceAudio: 'Play sentence audio',
    undo: 'Undo last answer',
    skip: 'Skip question',
  })[action] ??
  (action.startsWith('tile') ? `Character tile ${action.slice(4)}` : action).replace(
    /^(choice|left|right)(\d)$/,
    (_, family: string, n: string) =>
      `${family === 'choice' ? 'Choice answer' : family === 'left' ? 'Japanese matching card' : 'English matching card'} ${n}`,
  );
export function bindings(settings: Shortcuts | undefined, action: string) {
  const saved = settings?.[action];
  if (saved) return saved;
  return (defaultShortcuts[action] ?? []).filter(
    (key) => !settings || !bindingConflicts(action, key, (other) => settings[other] ?? []).length,
  );
}
/**
 * Bindings name the key the learner's own keyboard produces (v0.17.1, issue #23): `KeyZ` is the
 * letter Z, `Digit0` the character 0 and `é` or `-` themselves, wherever the layout places them.
 * Letters keep Shift; any other character already says it, so 1 is 1 with or without Shift, on the
 * number row and on the numpad.
 *
 * Until v0.17.0 a binding was the physical position (`KeyboardEvent.code`). Saved letters and
 * digits read as the character they always displayed. A saved position whose character depends on
 * the layout (Backquote, Semicolon, Numpad1, Shift+Digit1) cannot be translated: it keeps working
 * by position, is marked in Settings and is replaced when the learner captures the key again.
 */
const POSITION =
  /^(?:Backquote|Minus|Equal|BracketLeft|BracketRight|Backslash|Semicolon|Quote|Comma|Period|Slash|Intl\w+|Lang\d|Numpad\w+)$/;
const baseKey = (binding: string) => binding.slice(binding.lastIndexOf('+') + 1);
export const positionBinding = (binding: string) =>
  POSITION.test(baseKey(binding)) || /(?:^|\+)Shift\+Digit\d$/.test(binding);
export const keyLabel = (key: string) =>
  key
    .replace(/(?<=^|\+)(?:Key|Digit)(?=\w$)/g, '')
    .replace('Arrow', '')
    .replace(/Plus$/, '+');
export const shortcutLabel = (settings: Shortcuts | undefined, action: string) =>
  bindings(settings, action).map(keyLabel).join(' / ');
type KeyPress = Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey'>;
const modified = (e: KeyPress, shift: boolean, key: string) =>
  [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', shift && 'Shift', e.metaKey && 'Meta', key]
    .filter(Boolean)
    .join('+');

/** The binding of a key press by the character or key it produces; empty when it has none. */
export function eventBinding(e: KeyPress) {
  // macOS composes a character with Option (Alt+P is π, Alt+E a dead key): only the position says
  // which letter was meant.
  const composed = e.altKey && !e.ctrlKey && (e.key === 'Dead' || /^[^\x20-\x7e]$/u.test(e.key));
  const position = /^\p{L}$/u.test(e.key) ? /^Key[A-Z]$/ : /^(?:Key[A-Z]|Digit\d)$/;
  const letter = composed && position.test(e.code) ? e.code : undefined;
  if (letter) return modified(e, e.shiftKey && letter.startsWith('Key'), letter);
  if (!e.key || ['Dead', 'Process', 'Unidentified', 'AltGraph'].includes(e.key)) return '';
  if ([...e.key].length > 1) return modified(e, e.shiftKey, e.key);
  const char = e.key.normalize('NFKC');
  if (!char.trim()) return modified(e, e.shiftKey, 'Space');
  if (/^\d$/.test(char)) return modified(e, false, `Digit${char}`);
  if (/^\p{L}$/u.test(char)) {
    const upper = char.toUpperCase();
    const name = /^[A-Z]$/.test(upper) ? `Key${upper}` : upper.length === 1 ? upper : char;
    return modified(e, e.shiftKey, name);
  }
  return modified(e, false, char === '+' ? 'Plus' : char);
}
/** The same press as v0.17.0 and earlier stored it: by position. */
const positionOf = (e: KeyPress) => modified(e, e.shiftKey, e.code);

/**
 * How a press meets a saved list: 0 not at all, 1 by an old saved position, 2 by the key itself,
 * 3 by a numpad key saved on its own, which is more specific than the digit it types.
 */
export function bindingMatch(list: string[], e: KeyPress) {
  const position = positionOf(e);
  if (positionBinding(position) && list.includes(position))
    return baseKey(position).startsWith('Numpad') ? 3 : 1;
  const key = eventBinding(e);
  return key && list.includes(key) ? 2 : 0;
}
export function reservedBinding(key: string) {
  return (
    /Meta|^(?:Tab|Escape|Backspace|Delete|Arrow\w+|F\d+)$/.test(key) ||
    (/^(?:Ctrl\+(?:Shift\+)?(?:Key[ACVXYZLRTNWPSFOBDHJEGUK]|Digit\d)|Alt\+(?:F4|Tab|Arrow\w+))$/.test(
      key,
    ) &&
      key !== 'Ctrl+KeyZ')
  );
}
export function nativeEditingBinding(key: string) {
  return (
    key === 'Ctrl+KeyZ' ||
    /(?:^|\+)(?:Backspace|Delete|Insert|Home|End|PageUp|PageDown|Arrow\w+)$/.test(key)
  );
}
export function answerInputBinding(action: string, key: string) {
  if (nativeEditingBinding(key)) return false;
  const modified = /(?:^|\+)(?:Alt|Ctrl)\+/.test(key);
  return (
    (action === 'submit' && !key.endsWith('Space') && (key.endsWith('Enter') || modified)) ||
    (modified && ['audio', 'sentenceAudio', 'reading', 'reveal', 'undo', 'skip'].includes(action))
  );
}

export const dispatchableBinding = (action: string, key: string) =>
  key === 'Backspace' ? action === 'removeTile' : !reservedBinding(key);

export function exerciseShortcutLabel(
  settings: Shortcuts | undefined,
  action: string,
  { answerInput = false, submitActive = false } = {},
) {
  return bindings(settings, action)
    .filter(
      (key) =>
        dispatchableBinding(action, key) &&
        (!answerInput || answerInputBinding(action, key)) &&
        !(
          action === 'reveal' &&
          submitActive &&
          submitTakesPriority(key) &&
          bindings(settings, 'submit').includes(key)
        ),
    )
    .map(keyLabel)
    .join(' / ');
}

export const submitTakesPriority = (key: string) => key === 'Enter' || key === 'Space';

export function canCaptureBinding(key: string, action?: string) {
  if (key === 'Backspace' && action === 'removeTile') return true;
  return (
    !reservedBinding(key) &&
    (key === 'Ctrl+KeyZ' || !nativeEditingBinding(key)) &&
    key !== 'Alt+KeyF'
  );
}
// Only simultaneous contexts conflict. Reveal, typing, ratings and feedback are exclusive.
const contexts = [
  ['reveal', 'skip', 'reading', 'audio', 'sentenceAudio', 'undo'],
  ['repeat', 'undo'],
  ['submit', 'reveal', 'skip', 'reading', 'audio', 'sentenceAudio', 'undo'],
  ['next', 'reading', 'audio', 'sentenceAudio', 'undo'],
  ['next', 'skip'],
  ['skip', 'unknown', 'partial', 'known'],
  [...wordTileActions, 'removeTile', 'submit', 'reveal', 'skip', 'undo'],
  ['unknown', 'partial', 'known', 'audio', 'sentenceAudio', 'undo'],
  ['study', 'alreadyKnown', 'reading', 'audio', 'sentenceAudio', 'undo'],
  [...numbered('choice', 4), 'skip', 'reveal', 'reading', 'audio', 'sentenceAudio', 'undo'],
  [
    ...numbered('left', 6),
    ...numbered('right', 6),
    'skip',
    'reveal',
    'reading',
    'audio',
    'sentenceAudio',
    'undo',
  ],
];

function sharedPrimary(a: string, b: string, key: string) {
  return [a, b].includes('submit') && [a, b].includes('reveal') && submitTakesPriority(key);
}

function bindingConflicts(action: string, key: string, getBindings: (action: string) => string[]) {
  const others = new Set(contexts.filter((c) => c.includes(action)).flat());
  others.delete(action);
  return [...others].filter(
    (other) => getBindings(other).includes(key) && !sharedPrimary(action, other, key),
  );
}

export function conflictingActions(settings: Shortcuts, action: string, key: string) {
  return bindingConflicts(action, key, (other) => bindings(settings, other)).map(actionLabel);
}

export function shortcutConflicts(settings: Shortcuts) {
  const conflicts = new Set<string>();
  const effective = Object.fromEntries(
    actionIds.map((action) => [action, bindings(settings, action)]),
  );
  for (const context of contexts)
    for (let i = 0; i < context.length; i++)
      for (const b of context.slice(i + 1)) {
        const a = context[i];
        if (effective[a].some((key) => effective[b].includes(key) && !sharedPrimary(a, b, key)))
          conflicts.add(`${actionLabel(a)} / ${actionLabel(b)}`);
      }
  return [...conflicts];
}
