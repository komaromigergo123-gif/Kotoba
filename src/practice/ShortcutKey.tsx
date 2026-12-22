import { createContext, useContext } from 'react';
import { useApp } from '../app/context';
import { PHONE_DEVICE, useMedia } from '../app/useMedia';
import { exerciseShortcutLabel } from './shortcutPolicy';

/** False where exercise shortcuts do not apply, such as an editor's question preview. */
export const ShortcutHints = createContext(true);

export function ShortcutKey({
  action,
  active = true,
  answerInput = false,
  submitActive = false,
}: {
  action: string;
  active?: boolean;
  answerInput?: boolean;
  submitActive?: boolean;
}) {
  const { settings } = useApp();
  const phone = useMedia(PHONE_DEVICE);
  const hints = useContext(ShortcutHints) && !phone;
  const label =
    hints &&
    active &&
    exerciseShortcutLabel(settings.shortcuts, action, { answerInput, submitActive });
  return label ? (
    <kbd className="shortcut-key" aria-hidden="true">
      {label}
    </kbd>
  ) : null;
}
