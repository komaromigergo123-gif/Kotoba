import type { ExamResponse } from '../domain/models';
import { responseContent } from './examSession';

/**
 * The device-local journal of an exam answer that is not yet in the database (D14 review).
 * The editor writes it synchronously on every change, so a reload, a closed tab or a browser
 * restart within the autosave interval keeps the latest answer, including unconverted kana
 * input and a partial word-building selection. It is never portable: the database response
 * remains the only shared record, and a journal is applied only while that response is still
 * the one it was based on.
 */
export type ExamDraft = {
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
/**
 * Each tab journals under its own key, so tabs never overwrite each other's unsaved answers. The
 * tab ID lives in session storage, so a reload keeps it; after a browser restart a new tab
 * recovers the drafts of tabs that no longer exist.
 */
function tabId() {
  try {
    let id = sessionStorage.getItem('kotoba-tab');
    if (!id) {
      id = crypto.randomUUID();
      sessionStorage.setItem('kotoba-tab', id);
    }
    return id;
  } catch {
    return 'tab';
  }
}
const ownKey = (sessionId: string) => `${prefix}${sessionId}:${tabId()}`;
const tabLock = (tab: string) => `kotoba-tab:${tab}`;
export type StoredExamDraft = ExamDraft & { key: string; own: boolean; at: number; tab: string };

let holding = false;
/** Hold this tab's lock while it is open, so other tabs know its drafts are still its own. */
export function holdExamTab() {
  if (holding || !navigator.locks) return;
  holding = true;
  void navigator.locks.request(tabLock(tabId()), () => new Promise<void>(() => undefined));
}

export function writeExamDraft(draft: ExamDraft) {
  try {
    localStorage.setItem(
      ownKey(draft.sessionId),
      JSON.stringify({ ...draft, at: Date.now(), tab: tabId() }),
    );
  } catch {
    // Storage can be full or unavailable; the database autosave still runs.
  }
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
  const own = readExamDrafts(sessionId).find((draft) => draft.own);
  if (own && (!questionId || own.questionId === questionId)) removeExamDraft(own.key);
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
