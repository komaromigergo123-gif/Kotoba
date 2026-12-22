import { useState, type KeyboardEvent } from 'react';
import { useApp } from '../app/context';
import { IconButton, Button } from '../components/ui';
import { db } from '../db/database';
import {
  actionLabel,
  bindings,
  canCaptureBinding,
  conflictingActions,
  defaultShortcuts,
  eventBinding,
  keyLabel,
  positionBinding,
  shortcutConflicts,
  shortcutGroups,
} from './shortcutPolicy';

export function ShortcutSettings() {
  const { settings, run } = useApp();
  const [editing, setEditing] = useState<{ action: string; index?: number }>();
  const [error, setError] = useState('');
  const value = settings.shortcuts ?? {};
  const save = (next: typeof value) =>
    void run(() => db.settings.update('user', { shortcuts: next }));
  const conflicts = shortcutConflicts(value);
  function saveBindings(action: string, keys: string[], changed: string[]) {
    for (const key of changed) {
      const actions = conflictingActions(value, action, key);
      if (actions.length) {
        setError(
          `Conflicting actions. ${keyLabel(key)} is already assigned to ${actions.join(', ')}.`,
        );
        return;
      }
    }
    save({ ...value, [action]: keys });
    setError('');
    setEditing(undefined);
  }
  function capture(e: KeyboardEvent<HTMLButtonElement>, action: string, index?: number) {
    if (editing?.action !== action || editing.index !== index) return;
    e.preventDefault();
    e.stopPropagation();
    if (
      e.nativeEvent.isComposing ||
      e.nativeEvent.keyCode === 229 ||
      e.getModifierState('AltGraph') ||
      e.repeat ||
      ['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)
    )
      return;
    if (e.key === 'Escape') {
      setEditing(undefined);
      setError('');
      return;
    }
    const key = eventBinding(e.nativeEvent);
    if (!key || !canCaptureBinding(key, action)) {
      setError('Choose a key that preserves browser and text controls.');
      return;
    }
    const next = [...bindings(value, action)];
    if (index === undefined) next.push(key);
    else next[index] = key;
    saveBindings(action, [...new Set(next)], [key]);
  }
  return (
    <section className="panel stack shortcut-settings">
      <h2>Keyboard shortcuts</h2>
      <p className="muted">
        Choose Add binding, then press the keys. Use Alt or Ctrl combinations for shortcuts while
        typing an answer. Browser and text-editing keys keep priority.
      </p>
      {shortcutGroups.some(({ actions }) =>
        actions.some((action) => bindings(value, action).some(positionBinding)),
      ) && (
        <p role="note">
          Keys marked “old position” were saved by their place on the keyboard and still work there.
          Select one and press the key you want to save the key itself.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {shortcutGroups.map((group) => (
        <section className="shortcut-group" key={group.title} aria-label={group.title}>
          <h3>{group.title}</h3>
          <div className="shortcut-rows">
            {group.actions.map((action) => (
              <div className="shortcut-row" key={action}>
                <span>{actionLabel(action)}</span>
                <div className="shortcut-keys">
                  {!bindings(value, action).length && <span className="muted">No key</span>}
                  {bindings(value, action).map((key, index) => (
                    <span className="shortcut-binding" key={key}>
                      <Button
                        variant="ghost"
                        onClick={() => {
                          setEditing({ action, index });
                          setError('');
                        }}
                        onKeyDown={(e) => capture(e, action, index)}
                      >
                        {editing?.action === action && editing.index === index ? (
                          'Press keys…'
                        ) : (
                          <kbd className="keycap">{keyLabel(key)}</kbd>
                        )}
                        {positionBinding(key) && <span className="muted"> old position</span>}
                      </Button>
                      <IconButton
                        variant="ghost"
                        tooltip="Remove binding"
                        aria-label={`Remove ${keyLabel(key)} from ${actionLabel(action)}`}
                        onClick={() => {
                          save({
                            ...value,
                            [action]: bindings(value, action).filter((b) => b !== key),
                          });
                          setEditing(undefined);
                          setError('');
                        }}
                      >
                        ×
                      </IconButton>
                    </span>
                  ))}
                </div>
                <div className="shortcut-controls">
                  <Button
                    variant="secondary"
                    aria-label={`Edit ${actionLabel(action)}`}
                    disabled={bindings(value, action).length >= 8}
                    onClick={() => {
                      setEditing({ action });
                      setError('');
                    }}
                    onKeyDown={(e) => capture(e, action)}
                  >
                    {editing?.action === action && editing.index === undefined
                      ? 'Press keys…'
                      : 'Add binding'}
                  </Button>
                  <Button
                    variant="ghost"
                    aria-label={`Reset ${actionLabel(action)}`}
                    onClick={() => {
                      const defaults = defaultShortcuts[action] ?? [];
                      for (const key of defaults) {
                        const actions = conflictingActions(value, action, key);
                        if (actions.length) {
                          setError(
                            `Conflicting actions. ${keyLabel(key)} is already assigned to ${actions.join(', ')}.`,
                          );
                          return;
                        }
                      }
                      // Without a saved list the action follows the defaults, including later ones.
                      const { [action]: _reset, ...rest } = value;
                      save(rest);
                      setError('');
                      setEditing(undefined);
                    }}
                  >
                    Reset
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </section>
      ))}
      {!!conflicts.length && (
        <p role="alert">
          Conflicting actions: {conflicts.join('; ')}. Conflicting keys are inactive when both
          actions are available.
        </p>
      )}
      <Button
        variant="secondary"
        onClick={() => {
          save({});
          setEditing(undefined);
          setError('');
        }}
      >
        Reset all to defaults
      </Button>
    </section>
  );
}
