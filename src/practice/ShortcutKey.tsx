import { useApp } from '../app/context';
import { preferredShortcut } from './shortcutPolicy';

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
  const label =
    active && preferredShortcut(settings.shortcuts, action, { answerInput, submitActive });
  return label ? (
    <kbd className="shortcut-key" aria-hidden="true">
      {label}
    </kbd>
  ) : null;
}
