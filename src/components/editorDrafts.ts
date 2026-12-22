/**
 * Unsaved editor drafts of this tab (v0.17.0, issue #22 35A). Every change is written to
 * sessionStorage at once, so a reload, an update or a crash of the page does not lose it; the
 * editor offers it again when the same word or sentence is opened. It is removed on Save and on
 * a confirmed discard, stays in this tab, and is never backed up or synchronized. Clear it when
 * an account's local data is removed.
 */
const PREFIX = 'kotoba-editor-draft:';

export interface StoredDraft<T> {
  /** The stored record the draft was started from; a different one needs the learner's choice. */
  base: string;
  value: T;
}

export function readEditorDraft<T>(key: string): StoredDraft<T> | undefined {
  try {
    const text = sessionStorage.getItem(PREFIX + key);
    const saved = text ? (JSON.parse(text) as StoredDraft<T>) : undefined;
    return saved && typeof saved.base === 'string' && saved.value ? saved : undefined;
  } catch {
    return undefined;
  }
}

export function writeEditorDraft<T>(key: string, base: string, value: T) {
  try {
    sessionStorage.setItem(PREFIX + key, JSON.stringify({ base, value }));
  } catch {
    // Storage can be full or unavailable; the open editor still holds the draft.
  }
}

export function clearEditorDraft(key: string) {
  try {
    sessionStorage.removeItem(PREFIX + key);
  } catch {
    // Unavailable storage holds nothing.
  }
}

/** Remove every draft of this tab: signing out, switching accounts or resetting the library. */
export function clearEditorDrafts() {
  try {
    for (const key of Object.keys(sessionStorage))
      if (key.startsWith(PREFIX)) sessionStorage.removeItem(key);
  } catch {
    // Unavailable storage holds nothing.
  }
}
