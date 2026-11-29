import { useState, type KeyboardEvent } from 'react';
import { useApp } from '../app/context';
import { Button } from '../components/ui';
import { db } from '../db/database';
import {
  actionIds,
  actionLabel,
  bindings,
  defaultShortcuts,
  eventBinding,
  keyLabel,
  reservedBinding,
  shortcutConflicts,
} from './shortcutPolicy';

export function ShortcutSettings() {
  const { settings, run } = useApp();
  const [editing, setEditing] = useState<{ action: string; index?: number }>();
  const [error, setError] = useState('');
  const value = settings.shortcuts ?? {};
  const save = (next: typeof value) =>
    void run(() => db.settings.update('user', { shortcuts: next }));
  const conflicts = shortcutConflicts(value);
  function capture(e: KeyboardEvent<HTMLButtonElement>, action: string, index?: number) {
    if (editing?.action !== action || editing.index !== index) return;
    e.preventDefault();
    e.stopPropagation();
    if (
      e.nativeEvent.isComposing ||
      e.repeat ||
      ['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)
    )
      return;
    if (e.key === 'Escape') {
      setEditing(undefined);
      return;
    }
    const key = eventBinding(e.nativeEvent);
    if (reservedBinding(key)) {
      setError('Choose a key that preserves browser and text controls.');
      return;
    }
    const next = [...bindings(value, action)];
    if (index === undefined) next.push(key);
    else next[index] = key;
    save({ ...value, [action]: [...new Set(next)] });
    setEditing(undefined);
  }
  return (
    <section className="panel stack">
      <h2>Keyboard shortcuts</h2>
      <details>
        <summary>Customize controls</summary>
        <p className="muted">
          Press a key combination to add it. Text editing and Japanese composition take priority.
        </p>
        {actionIds.map((action) => (
          <div className="shortcut-row" key={action}>
            <span>{actionLabel(action)}</span>
            <div className="inline">
              {bindings(value, action).map((key, index) => (
                <span className="inline" key={key}>
                  <Button
                    variant="ghost"
                    onClick={() => {
                      setEditing({ action, index });
                      setError('');
                    }}
                    onKeyDown={(e) => capture(e, action, index)}
                  >
                    {editing?.action === action && editing.index === index
                      ? 'Press keys…'
                      : keyLabel(key)}
                  </Button>
                  <Button
                    variant="ghost"
                    aria-label={`Remove ${keyLabel(key)} from ${actionLabel(action)}`}
                    onClick={() => {
                      save({
                        ...value,
                        [action]: bindings(value, action).filter((b) => b !== key),
                      });
                      setEditing(undefined);
                    }}
                  >
                    ×
                  </Button>
                </span>
              ))}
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
                onClick={() => save({ ...value, [action]: defaultShortcuts[action] ?? [] })}
              >
                Reset
              </Button>
            </div>
          </div>
        ))}
        {error && <p role="alert">{error}</p>}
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
          }}
        >
          Reset all to defaults
        </Button>
      </details>
    </section>
  );
}
