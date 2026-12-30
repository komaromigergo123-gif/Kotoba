import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Check, Plus, X } from 'lucide-react';
import { Button, IconButton } from './ui';
import { entries } from './wordDraft';

/**
 * An ordered, wrapping list of editable chips (v0.16.7): tap a chip to edit it, × removes it,
 * + opens one inline input. Enter or Add commits (several lines at once when pasted), Escape
 * cancels, Japanese IME composition is never interrupted. The input text is owned by the caller
 * (`pending`), so a Save can commit or refuse it and never silently drops it.
 */
export interface ChipItem {
  key: string;
  label: string;
  /** Not editable or removable (the hidden text, an automatic reading). */
  locked?: boolean;
  /** Muted text after the label, such as “reading” or “hint”. */
  note?: string;
  /** Shown before the label (the correct choice's check). */
  icon?: ReactNode;
}

// A press in progress anywhere in the page. Committing an input on blur can close it and move the
// control being pressed, which then never receives its click (v0.17.0).
let pressing = false;
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', () => (pressing = true), true);
  const release = () => setTimeout(() => (pressing = false));
  window.addEventListener('pointerup', release, true);
  window.addEventListener('pointercancel', release, true);
}
function afterPress(action: () => void) {
  if (!pressing) return action();
  const run = () => setTimeout(action);
  const options = { once: true, capture: true };
  const stop = new AbortController();
  for (const type of ['pointerup', 'pointercancel'])
    window.addEventListener(
      type,
      () => {
        stop.abort();
        run();
      },
      { ...options, signal: stop.signal },
    );
}

export function ChipList({
  label,
  items,
  addLabel,
  inputLabel,
  lang,
  pending,
  onPending,
  onAdd,
  onEdit,
  onRemove,
  problem,
  editExtra,
  max,
  emptyAdd,
  id,
  edit,
  onDraft,
}: {
  label: string;
  items: ChipItem[];
  /** The add control's name, such as “Add meaning”. */
  addLabel: string;
  inputLabel: string;
  lang?: string;
  /** The text being added; undefined while the input is closed. */
  pending: string | undefined;
  onPending: (value: string | undefined) => void;
  /** Add values; returns an error message to keep the input open. */
  onAdd: (values: string[]) => string | undefined;
  onEdit?: (key: string, value: string) => string | undefined;
  onRemove?: (key: string) => void;
  /** A contextual error for the list. */
  problem?: string;
  /** Extra actions while a chip is edited (Make first); `commit` saves the edit first. */
  editExtra?: (key: string, commit: () => boolean) => ReactNode;
  max?: number;
  /** When empty and closed, show a full “+ Add …” text button instead of the icon. */
  emptyAdd?: boolean;
  id?: string;
  /** The field its chips edit, for the preview's highlight (`data-edit`, v0.16.8). */
  edit?: string;
  /**
   * The chip being edited and its text before it is committed (v0.16.9), so the preview shows
   * the change while typing; undefined when no chip is edited. Nothing is committed by it.
   */
  onDraft?: (edit: { key: string; value: string } | undefined) => void;
}) {
  const [editing, setEditingState] = useState<{ key: string; value: string }>();
  const draftRef = useRef(onDraft);
  draftRef.current = onDraft;
  const setEditing = (next: { key: string; value: string } | undefined) => {
    setEditingState(next);
    draftRef.current?.(next);
  };
  // A list removed while a chip is edited (a view closed) leaves no edit behind.
  useEffect(() => () => draftRef.current?.(undefined), []);
  const [error, setError] = useState<string>();
  const input = useRef<HTMLInputElement>(null);
  const editInput = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  // Focus the input when the learner opens it, not when a view starts with it open.
  const mounted = useRef(false);
  useEffect(() => {
    if (mounted.current && pending !== undefined) input.current?.focus();
    mounted.current = true;
  }, [pending !== undefined]);
  useEffect(() => {
    if (editing) editInput.current?.focus();
  }, [editing?.key]);
  const full = max !== undefined && items.filter((item) => !item.locked).length >= max;
  const commit = (close = false) => {
    const values = entries(pending ?? '');
    if (!values.length) {
      setError(undefined);
      if (close) onPending(undefined);
      return true;
    }
    const message = onAdd(values);
    setError(message);
    if (message) return false;
    onPending(close ? undefined : '');
    return true;
  };
  const commitEdit = () => {
    if (!editing) return true;
    const value = editing.value.trim();
    const original = items.find((item) => item.key === editing.key);
    if (!value || value === original?.label) {
      setEditing(undefined);
      setError(undefined);
      return true;
    }
    const message = onEdit?.(editing.key, value);
    setError(message);
    if (message) return false;
    setEditing(undefined);
    return true;
  };
  // Run after a press, with what the list holds by then: the press may already have used, cleared
  // or closed the input (Save, Cancel, a removed chip), and a refocused input stays open.
  const leaveInput = useRef(() => {});
  leaveInput.current = () => {
    if (pending !== undefined && input.current && document.activeElement !== input.current)
      commit(true);
  };
  const leaveEdit = useRef(() => {});
  leaveEdit.current = () => {
    if (editing && !editInput.current?.parentElement?.contains(document.activeElement))
      commitEdit();
  };
  const enter = (event: KeyboardEvent, action: () => void, cancel: () => void) => {
    if (event.nativeEvent.isComposing || composing.current || event.keyCode === 229) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      action();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      cancel();
    }
  };
  const ime = {
    onCompositionStart: () => (composing.current = true),
    onCompositionEnd: () => (composing.current = false),
  };
  const shown = error ?? problem;
  const empty = !items.length && pending === undefined;
  return (
    <div
      className="chip-field"
      data-edit={edit}
      role="group"
      aria-labelledby={id && `${id}-label`}
      data-escape-local
    >
      {!(empty && emptyAdd) && (
        <span className="field-label" id={id && `${id}-label`}>
          {label}
        </span>
      )}
      {empty && emptyAdd ? (
        <Button
          type="button"
          variant="ghost"
          className="chip-add-text"
          onClick={() => onPending('')}
        >
          <Plus size={16} /> {addLabel}
        </Button>
      ) : (
        <ul className="chip-list" aria-label={label}>
          {items.map((item) =>
            editing?.key === item.key ? (
              <li
                key={item.key}
                className="chip chip-editing"
                data-edit-key={item.key}
                // Its own extra fields belong to the edit: only leaving them all ends it.
                onBlur={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget as Node))
                    afterPress(() => leaveEdit.current());
                }}
              >
                <input
                  ref={editInput}
                  aria-label={`Edit ${item.label}`}
                  lang={lang}
                  value={editing.value}
                  autoComplete="off"
                  autoCorrect="off"
                  spellCheck={false}
                  {...ime}
                  onChange={(event) => setEditing({ key: item.key, value: event.target.value })}
                  onKeyDown={(event) =>
                    enter(event, commitEdit, () => {
                      setEditing(undefined);
                      setError(undefined);
                    })
                  }
                />
                {editExtra?.(item.key, commitEdit)}
                <IconButton
                  tooltip="Done"
                  aria-label={`Done editing ${item.label}`}
                  onClick={() => commitEdit()}
                >
                  <Check size={16} />
                </IconButton>
              </li>
            ) : (
              <li
                key={item.key}
                className="chip"
                data-locked={item.locked || undefined}
                data-edit-key={item.key}
              >
                {item.locked || !onEdit ? (
                  <span className="chip-label" lang={lang}>
                    {item.icon}
                    {item.label}
                    {item.note && <span className="chip-note"> {item.note}</span>}
                  </span>
                ) : (
                  <button
                    type="button"
                    className="chip-label"
                    lang={lang}
                    aria-label={`Edit ${item.label}`}
                    onClick={() => {
                      if (commitEdit()) setEditing({ key: item.key, value: item.label });
                    }}
                  >
                    {item.icon}
                    {item.label}
                    {item.note && <span className="chip-note">{item.note}</span>}
                  </button>
                )}
                {!item.locked && onRemove && (
                  <IconButton
                    tooltip="Remove"
                    aria-label={`Remove ${item.label}`}
                    className="chip-remove"
                    onClick={() => onRemove(item.key)}
                  >
                    <X size={14} />
                  </IconButton>
                )}
              </li>
            ),
          )}
          {pending !== undefined ? (
            <li className="chip chip-input" data-edit-key="pending">
              <input
                ref={input}
                aria-label={inputLabel}
                lang={lang}
                value={pending}
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="done"
                {...ime}
                onChange={(event) => {
                  onPending(event.target.value);
                  setError(undefined);
                }}
                onPaste={(event) => {
                  const text = event.clipboardData.getData('text');
                  if (!/[\n;]/.test(text)) return;
                  event.preventDefault();
                  const message = onAdd(entries(`${pending}${text}`));
                  setError(message);
                  if (!message) onPending('');
                }}
                onKeyDown={(event) =>
                  enter(
                    event,
                    () => commit(),
                    () => {
                      onPending(undefined);
                      setError(undefined);
                    },
                  )
                }
                onBlur={(event) => {
                  if (!event.currentTarget.parentElement?.contains(event.relatedTarget as Node))
                    afterPress(() => leaveInput.current());
                }}
              />
              <Button type="button" variant="secondary" onClick={() => commit()}>
                Add
              </Button>
            </li>
          ) : (
            !full && (
              <li className="chip-add">
                <IconButton
                  tooltip={addLabel}
                  aria-label={addLabel}
                  variant="secondary"
                  onClick={() => {
                    if (commitEdit()) onPending('');
                  }}
                >
                  <Plus size={16} />
                </IconButton>
              </li>
            )
          )}
        </ul>
      )}
      {shown && (
        <p className="error field-hint" role="alert">
          {shown}
        </p>
      )}
    </div>
  );
}
