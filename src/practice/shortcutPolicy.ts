import { z } from 'zod';

const numbered = (prefix: string, count: number) =>
  Array.from({ length: count }, (_, i) => `${prefix}${i + 1}`);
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
  'undo',
  'skip',
  ...numbered('choice', 4),
  ...numbered('left', 6),
  ...numbered('right', 6),
] as const;
export type ShortcutAction = (typeof actionIds)[number];
export const shortcutSchema = z.record(z.string(), z.array(z.string().min(1).max(80)).max(8));
export type Shortcuts = z.infer<typeof shortcutSchema>;
export const defaultShortcuts: Shortcuts = {
  reveal: ['Enter', 'Space', 'KeyR'],
  repeat: ['Enter'],
  submit: ['Enter'],
  next: ['Enter', 'Space'],
  unknown: ['Digit1'],
  partial: ['Digit2'],
  known: ['Digit3'],
  study: ['Enter', 'Space', 'Digit1'],
  alreadyKnown: ['Digit2'],
  reading: ['Alt+KeyR'],
  audio: ['Alt+KeyP'],
  undo: ['Ctrl+KeyZ'],
  skip: [],
  ...Object.fromEntries(numbered('choice', 4).map((a, i) => [a, [`Digit${i + 1}`]])),
  ...Object.fromEntries(numbered('left', 6).map((a, i) => [a, [`Digit${i + 1}`]])),
  ...Object.fromEntries(
    numbered('right', 6).map((a, i) => [a, [`Key${String.fromCharCode(65 + i)}`]]),
  ),
};
export const actionLabel = (action: string) =>
  ({
    reveal: 'Reveal answer',
    repeat: 'Repeat session',
    submit: 'Submit typed answer',
    next: 'Next question',
    unknown: 'New to me / Did not know',
    partial: 'Partially knew',
    known: 'Already knew / Knew it',
    study: 'Study introduction',
    alreadyKnown: 'Introduction already known',
    reading: 'Show reading',
    audio: 'Play pronunciation',
    undo: 'Undo last answer',
    skip: 'Skip question',
  })[action] ??
  action.replace(
    /^(choice|left|right)(\d)$/,
    (_, family: string, n: string) =>
      `${family === 'choice' ? 'Choice answer' : family === 'left' ? 'Japanese matching card' : 'English matching card'} ${n}`,
  );
export const bindings = (settings: Shortcuts | undefined, action: string) =>
  settings?.[action] ?? defaultShortcuts[action] ?? [];
export const keyLabel = (key: string) => key.replace(/Key|Digit/g, '').replace('Arrow', '');
export const shortcutLabel = (settings: Shortcuts | undefined, action: string) =>
  bindings(settings, action).map(keyLabel).join(' / ');
export function eventBinding(
  e: Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey'>,
) {
  return [
    e.ctrlKey && 'Ctrl',
    e.altKey && 'Alt',
    e.shiftKey && 'Shift',
    e.metaKey && 'Meta',
    e.code,
  ]
    .filter(Boolean)
    .join('+');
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
// Only simultaneous contexts conflict. Reveal, typing, ratings and feedback are exclusive.
const contexts = [
  ['reveal', 'skip', 'reading', 'audio', 'undo'],
  ['repeat', 'undo'],
  ['submit', 'reveal', 'skip', 'reading', 'audio', 'undo'],
  ['next', 'audio', 'undo'],
  ['unknown', 'partial', 'known', 'audio', 'undo'],
  ['study', 'alreadyKnown', 'audio', 'undo'],
  [...numbered('choice', 4), 'skip', 'reveal', 'reading', 'audio', 'undo'],
  [...numbered('left', 6), ...numbered('right', 6), 'skip', 'reveal', 'reading', 'audio', 'undo'],
];
export function shortcutConflicts(settings: Shortcuts) {
  const conflicts = new Set<string>();
  for (const context of contexts)
    for (let i = 0; i < context.length; i++)
      for (const b of context.slice(i + 1)) {
        const a = context[i];
        if (
          bindings(settings, a).some(
            (key) =>
              bindings(settings, b).includes(key) &&
              !(
                [a, b].includes('submit') &&
                [a, b].includes('reveal') &&
                ['Enter', 'Space'].includes(key)
              ),
          )
        )
          conflicts.add(`${actionLabel(a)} / ${actionLabel(b)}`);
      }
  return [...conflicts];
}
