/**
 * How much neural generation background preparation may use (v0.17.0, issue #22 decisions 59, 61
 * and 62). The server's limits are unchanged and stay the authority: 20 requests per account and
 * minute, 100,000 characters per account and month (UTC). Preparation keeps part of both free, so
 * a tap on a speaker can still generate its recording.
 */

/** Requests per rolling minute for upcoming questions, and for what is on screen now. */
export const PREFETCH_PER_MINUTE = 8;
export const PREFETCH_CURRENT_PER_MINUTE = 12;
/** Preparation waits once this many requests of any kind started within a minute (server: 20). */
export const PREFETCH_TOTAL_PER_MINUTE = 14;
export const MONTHLY_CHARACTERS = 100_000;
/** Preparation stops at this share of the month's characters; the rest is kept for taps. */
export const PREFETCH_MONTH_SHARE = 0.8;
/** Texts above the service's length limit are never requested in advance. */
export const MAX_CHARACTERS = 500;

/**
 * Characters this device asked for in the current month. Device-local (localStorage), without an
 * account identifier, removed on sign-out; it only steers preparation.
 */
export const usageKey = 'kotoba.audioUsage';
type Usage = { month: string; characters: number };
const monthOf = (time: number) => new Date(time).toISOString().slice(0, 7);
let memory: Usage | undefined;
export function monthlyUsage(now = Date.now()) {
  const month = monthOf(now);
  let usage = memory;
  try {
    const stored = JSON.parse(localStorage.getItem(usageKey) ?? 'null') as Usage | null;
    if (stored && typeof stored.month === 'string' && Number.isFinite(stored.characters))
      usage = stored;
  } catch {
    // Unreadable or unavailable storage: this page's own count is used.
  }
  return usage?.month === month ? Math.max(0, usage.characters) : 0;
}
function write(characters: number, now: number) {
  memory = { month: monthOf(now), characters };
  try {
    localStorage.setItem(usageKey, JSON.stringify(memory));
  } catch {
    // The count still applies until the page closes.
  }
}
export function clearUsage() {
  memory = undefined;
  try {
    localStorage.removeItem(usageKey);
  } catch {
    // Nothing was stored.
  }
}
/** The account's own total, when the learner checks it in Settings (other devices included). */
export const noteAccountUsage = (characters: number, now = Date.now()) =>
  write(Math.max(monthlyUsage(now), characters), now);

let requests: number[] = [];
export function noteRequest(characters: number, now = Date.now()) {
  requests.push(now);
  write(monthlyUsage(now) + characters, now);
}
/** Requests of any kind this tab started within the last minute, oldest first. */
export function recentRequests(now = Date.now()) {
  requests = requests.filter((time) => time > now - 60_000 && time <= now);
  return requests;
}
export function resetCapacityForTests() {
  requests = [];
  clearUsage();
}

type Connection = EventTarget & { saveData?: boolean; effectiveType?: string };
export const connection = () =>
  typeof navigator === 'undefined'
    ? undefined
    : (navigator as Navigator & { connection?: Connection }).connection;
/** The browser asks for less data use (61A); taps still generate and play. */
export const savesData = () => !!connection()?.saveData;

/**
 * Questions prepared: the current one and up to four next ones, two once half of preparation's
 * monthly share is used, one on a slow connection, none once the share is used or data is saved.
 */
export function prefetchQuestions(now = Date.now()) {
  if (savesData()) return 0;
  const share = monthlyUsage(now) / (MONTHLY_CHARACTERS * PREFETCH_MONTH_SHARE);
  if (share >= 1) return 0;
  if (/2g$/.test(connection()?.effectiveType ?? '')) return 2;
  return share >= 0.5 ? 3 : 5;
}
