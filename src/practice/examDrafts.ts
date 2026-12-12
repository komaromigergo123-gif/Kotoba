import type { ExamResponse } from '../domain/models';
/** What makes two responses different for the learner: not their timing. */
export const responseContent = (
  r: Pick<ExamResponse, 'kind' | 'answer' | 'tiles'> | null | undefined,
) => (r ? JSON.stringify([r.kind, r.answer, r.kind === 'answer' ? (r.tiles ?? null) : null]) : '');

/**
 * The device-local journal of an exam answer that is not yet in the database (D14 review).
 * The editor writes it synchronously on every change, so a reload, a closed tab or a browser
 * restart within the autosave interval keeps the latest answer, including unconverted kana
 * input and a partial word-building selection. It is never portable: the database response
 * remains the only shared record, and a journal is applied only while that response is still
 * the one it was based on.
 */
export type ExamDraft = {
  enteredAt?: number;
  deadline?: number;
  sessionId: string;
  questionId: string;
  /** `responseContent` of the saved response the draft replaces. */
  base: string;
  /** The input exactly as typed (typing exercises), including unconverted kana input. */
  text?: string;
  /** The response the draft saves (word building keeps its partial tile selection); null clears it. */
  response: Pick<ExamResponse, 'kind' | 'answer' | 'tiles'> | null;
  durationMs: number;
};

/**
 * Whether a draft still applies to the stored response: `same` when it is already saved, `apply`
 * when the stored response is still the one it replaces, `conflict` when that response changed
 * elsewhere (the draft is then reported, never saved).
 */
export function draftOutcome(draft: ExamDraft, stored: ExamResponse | undefined) {
  const current = responseContent(stored);
  if (responseContent(draft.response) === current) return 'same';
  return draft.base === current ? 'apply' : 'conflict';
}

const prefix = 'kotoba-exam-draft:';
const tabKey = 'kotoba-tab';
let tab: string | undefined;
/**
 * Each tab journals under its own key, so tabs never overwrite each other's unsaved answers. The
 * tab ID lives in session storage, so a reload keeps it; after a browser restart a new tab
 * recovers the drafts of tabs that no longer exist. A duplicated tab starts with a copy of that
 * session storage; `claimExamTab` gives it a new ID before it writes.
 */
function tabId() {
  if (tab) return tab;
  try {
    tab = sessionStorage.getItem(tabKey) ?? undefined;
    if (!tab) {
      tab = crypto.randomUUID();
      sessionStorage.setItem(tabKey, tab);
    }
  } catch {
    tab = 'tab';
  }
  return tab;
}
const ownKey = (sessionId: string) => `${prefix}${sessionId}:${tabId()}`;
const tabLock = (id: string) => `kotoba-tab:${id}`;
export type StoredExamDraft = ExamDraft & { key: string; own: boolean; at: number; tab: string };

/** Whether this tab's ID is confirmed as its own; journal writes wait until it is. */
let claimed = false;
let claiming: Promise<void> | undefined;
const pending = new Map<string, ExamDraft | null>();

/** Take the tab lock for an ID, waiting up to `wait` ms for a reloaded page to release it. */
function lockTab(id: string, wait: number) {
  return new Promise<boolean>((resolve) => {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), wait);
    navigator.locks
      .request(tabLock(id), { signal: abort.signal }, () => {
        clearTimeout(timer);
        resolve(true);
        // Held while the page is open, so other tabs know its drafts are still its own.
        return new Promise<void>(() => undefined);
      })
      .catch(() => resolve(false));
  });
}

/**
 * Confirm this tab's journal identity by holding its lock. A reload of the same tab gets the lock
 * once the previous page is gone; a duplicated tab, whose original still holds it, takes a new ID.
 * Without the Web Locks API the ID is used as it is.
 */
export function claimExamTab(wait = 1500) {
  claiming ??= (async () => {
    try {
      if (!navigator.locks) return;
      for (let attempt = 0; attempt < 3; attempt++) {
        if (await lockTab(tabId(), wait)) return;
        tab = crypto.randomUUID();
        try {
          sessionStorage.setItem(tabKey, tab);
        } catch {
          // The new ID still applies to this page.
        }
      }
    } finally {
      claimed = true;
      for (const [sessionId, draft] of pending)
        if (draft) store(draft);
        else removeExamDraft(ownKey(sessionId));
      pending.clear();
    }
  })();
  return claiming;
}
function store(draft: ExamDraft) {
  try {
    localStorage.setItem(
      ownKey(draft.sessionId),
      JSON.stringify({ ...draft, at: Date.now(), tab: tabId() }),
    );
  } catch {
    // Storage can be full or unavailable; the database autosave still runs.
  }
}
export function writeExamDraft(draft: ExamDraft) {
  if (claimed) return store(draft);
  pending.set(draft.sessionId, draft);
  void claimExamTab();
}

/** Every tab's draft of a session, this tab's first, then the newest. */
export function readExamDrafts(sessionId: string): StoredExamDraft[] {
  const own = ownKey(sessionId);
  const drafts: StoredExamDraft[] = [];
  try {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(`${prefix}${sessionId}:`)) continue;
      const draft = JSON.parse(localStorage.getItem(key) ?? 'null') as StoredExamDraft | null;
      if (draft?.sessionId === sessionId && typeof draft.questionId === 'string')
        drafts.push({
          ...draft,
          key,
          own: key === own,
          at: Number(draft.at) || 0,
          tab: String(draft.tab ?? ''),
        });
    }
  } catch {
    return [];
  }
  return drafts.sort((a, b) => Number(b.own) - Number(a.own) || b.at - a.at);
}

/** This tab's draft of a question: what a new editor of it starts from. */
export function ownExamDraft(sessionId: string, questionId: string) {
  return readExamDrafts(sessionId).find((draft) => draft.own && draft.questionId === questionId);
}

/**
 * Drafts left by tabs that are no longer open (closed, crashed or lost in a browser restart).
 * Without the Web Locks API, a draft untouched for a minute counts as left.
 */
export async function orphanedExamDrafts(sessionId: string) {
  const foreign = readExamDrafts(sessionId).filter((draft) => !draft.own);
  if (!foreign.length) return [];
  if (!navigator.locks) return foreign.filter((draft) => Date.now() - draft.at > 60_000);
  const { held = [] } = await navigator.locks.query();
  const open = new Set(held.map((lock) => lock.name));
  return foreign.filter((draft) => !open.has(tabLock(draft.tab)));
}

export function removeExamDraft(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {
    // Nothing to remove.
  }
}

/** Remove this tab's draft of a session, or only its draft of one question. */
export function clearExamDraft(sessionId: string, questionId?: string) {
  const draft = pending.get(sessionId) ?? readExamDrafts(sessionId).find((d) => d.own);
  if (!draft || (questionId && draft.questionId !== questionId)) return;
  // Before the tab's ID is confirmed, the removal waits too: a duplicated tab must not remove
  // the journal of the tab it was copied from.
  if (!claimed) pending.set(sessionId, null);
  else removeExamDraft(ownKey(sessionId));
}

/** Remove the drafts of every session that is not an active exam. */
export async function sweepExamDrafts(active: (sessionId: string) => Promise<boolean>) {
  let keys: string[] = [];
  try {
    keys = Object.keys(localStorage).filter((k) => k.startsWith(prefix));
  } catch {
    return;
  }
  const sessions = new Set(keys.map((k) => k.slice(prefix.length).split(':')[0]));
  for (const sessionId of sessions)
    if (!(await active(sessionId)))
      for (const k of keys) if (k.startsWith(`${prefix}${sessionId}:`)) removeExamDraft(k);
}
