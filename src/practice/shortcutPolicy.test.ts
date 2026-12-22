import { describe, expect, it } from 'vitest';
import {
  bindingMatch,
  bindings,
  canCaptureBinding,
  conflictingActions,
  defaultShortcuts,
  eventBinding,
  keyLabel,
  positionBinding,
  shortcutConflicts,
} from './shortcutPolicy';

const press = (key: string, code: string, modifiers: Partial<KeyboardEvent> = {}) => ({
  key,
  code,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  metaKey: false,
  ...modifiers,
});
const shift = { shiftKey: true };
const alt = { altKey: true };
const ctrl = { ctrlKey: true };

describe('shortcuts follow the key, not its position (issue #23, 8)', () => {
  it('Hungarian 0 is 0: captured, displayed and triggering tile 10', () => {
    const zero = press('0', 'Backquote');
    expect(eventBinding(zero)).toBe('Digit0');
    expect(keyLabel(eventBinding(zero))).toBe('0');
    expect(bindingMatch(defaultShortcuts.tile10, zero)).toBe(2);
    // The US key in that place is a backquote, and the US 0 stays 0.
    expect(eventBinding(press('`', 'Backquote'))).toBe('`');
    expect(eventBinding(press('0', 'Digit0'))).toBe('Digit0');
    // On a Hungarian keyboard the US 0 position types ö.
    expect(eventBinding(press('ö', 'Digit0'))).toBe('Ö');
    expect(bindingMatch(defaultShortcuts.tile10, press('ö', 'Digit0'))).toBe(0);
  });

  it.each([
    ['Hungarian and German z', press('z', 'KeyY'), 'KeyZ'],
    ['French a', press('a', 'KeyQ'), 'KeyA'],
    ['French 1 (with Shift)', press('1', 'Digit1', shift), 'Digit1'],
    ['French &', press('&', 'Digit1'), '&'],
    ['Dvorak r', press('r', 'KeyO'), 'KeyR'],
    ['Caps Lock', press('R', 'KeyR'), 'KeyR'],
    ['Shift and a letter', press('F', 'KeyF', { ...shift, ...alt }), 'Alt+Shift+KeyF'],
    ['Hungarian Alt+é', press('é', 'Semicolon', alt), 'Alt+É'],
    ['French Alt+é', press('é', 'Digit2', alt), 'Alt+É'],
    ['Hungarian Ctrl+Z', press('z', 'KeyY', ctrl), 'Ctrl+KeyZ'],
    ['US ?', press('?', 'Slash', shift), '?'],
    ['Hungarian ?', press('?', 'Comma', shift), '?'],
    ['plus', press('+', 'NumpadAdd', ctrl), 'Ctrl+Plus'],
    ['numpad 1', press('1', 'Numpad1'), 'Digit1'],
    ['numpad Enter', press('Enter', 'NumpadEnter'), 'Enter'],
    ['space', press(' ', 'Space'), 'Space'],
    ['full-width 1 and space', press('１', 'Digit1'), 'Digit1'],
    ['full-width space', press('　', 'Space'), 'Space'],
    ['macOS Option+P', press('π', 'KeyP', alt), 'Alt+KeyP'],
    ['macOS Option+E (dead)', press('Dead', 'KeyE', alt), 'Alt+KeyE'],
  ])('%s', (_name, event, binding) => expect(eventBinding(event)).toBe(binding));

  it('never takes a dead key or an input method key', () => {
    for (const key of ['Dead', 'Process', 'Unidentified', 'AltGraph'])
      expect(eventBinding(press(key, 'KeyA'))).toBe('');
    expect(bindingMatch(['KeyA'], press('Process', 'KeyA'))).toBe(0);
  });

  it('keeps an old saved position working and says so, without guessing its character', () => {
    const saved = { ...defaultShortcuts, tile10: ['Backquote'] };
    const zero = press('0', 'Backquote');
    expect(bindings(saved, 'tile10')).toEqual(['Backquote']);
    expect(bindingMatch(saved.tile10, zero)).toBe(1);
    expect(bindingMatch(saved.tile10, press('0', 'Digit0'))).toBe(0);
    expect(positionBinding('Backquote')).toBe(true);
    // The learner presses the key again: it is saved as 0, without a conflict.
    expect(conflictingActions(saved, 'tile10', eventBinding(zero))).toEqual([]);
    // The key itself beats an old position; a numpad key saved on its own beats the digit.
    expect(bindingMatch(['Digit0'], zero)).toBeGreaterThan(bindingMatch(['Backquote'], zero));
    const numpad = press('1', 'Numpad1');
    expect(bindingMatch(['Numpad1'], numpad)).toBeGreaterThan(bindingMatch(['Digit1'], numpad));
    expect(bindingMatch(['Numpad1'], press('1', 'Digit1'))).toBe(0);
    expect(bindingMatch(['Shift+Digit1'], press('!', 'Digit1', shift))).toBe(1);
    expect(bindingMatch(['Alt+Semicolon'], press('é', 'Semicolon', alt))).toBe(1);
    // Saved letters and digits read as what they always displayed.
    for (const key of ['KeyY', 'Alt+KeyR', 'Digit5', 'Enter', 'É', '`', '-'])
      expect(positionBinding(key)).toBe(false);
  });

  it('labels, conflicts and reserved keys use the same names', () => {
    expect(['Alt+Shift+KeyF', 'Ctrl+Plus', 'Digit0', '-', 'Keypad'].map(keyLabel)).toEqual([
      'Alt+Shift+F',
      'Ctrl++',
      '0',
      '-',
      'Keypad',
    ]);
    expect(shortcutConflicts(defaultShortcuts)).toEqual([]);
    expect(conflictingActions({}, 'tile2', eventBinding(press('1', 'Numpad1')))).toEqual([
      'Character tile 1',
    ]);
    expect(canCaptureBinding(eventBinding(press('w', 'KeyZ', ctrl)))).toBe(false);
    expect(canCaptureBinding(eventBinding(press('z', 'KeyY', ctrl)), 'undo')).toBe(true);
  });
});
