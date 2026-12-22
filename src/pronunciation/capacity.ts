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
 * Characters used in the current month: what this device asked for on top of the account's own
 * total when it was last read, so other devices count too (v0.17.1). Device-local (localStorage),
 * without an account identifier, removed on sign-out; it only steers preparation.
 */
export const usageKey = 'kotoba.audioUsage';
/** Requests every tab of this device started within the last minute. */
export const requestsKey = 'kotoba.audioRequests';
type Usage = { month: string; characters: number; checkedAt?: number };
const monthOf = (time: number) => new Date(time).toISOString().slice(0, 7);
let memory: Usage | undefined;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());
function readUsage(now: number) {
  let usage = memory;
  try {
    const stored = JSON.parse(localStorage.getItem(usageKey) ?? 'null') as Usage | null;
    if (stored && typeof stored.month === 'string' && Number.isFinite(stored.characters))
      usage = stored;
  } catch {
    // Unreadable or unavailable storage: this page's own count is used.
  }
  return usage?.month === monthOf(now) ? usage : undefined;
}
export const monthlyUsage = (now = Date.now()) => Math.max(0, readUsage(now)?.characters ?? 0);
/** When this device last asked for the account's total this month (0: never). */
export const usageCheckedAt = (now = Date.now()) => readUsage(now)?.checkedAt ?? 0;
function write(change: Partial<Usage>, now: number) {
  memory = { month: monthOf(now), characters: 0, ...readUsage(now), ...change };
  try {
    localStorage.setItem(usageKey, JSON.stringify(memory));
  } catch {
    // The count still applies until the page closes.
  }
  changed();
}
export function clearUsage() {
  memory = undefined;
  requests = [];
  try {
    localStorage.removeItem(usageKey);
    localStorage.removeItem(requestsKey);
  } catch {
    // Nothing was stored.
  }
  changed();
}
/** One tab asks for the account's total; the others see that it was asked. */
export const noteUsageCheck = (now = Date.now()) => write({ checkedAt: now }, now);
/**
 * The account's own total for this month, all its devices included. The server's number replaces
 * the estimate, also a lower one: requests that never arrived there did not use anything.
 */
export const noteAccountUsage = (characters: number, now = Date.now()) =>
  write({ characters, checkedAt: now }, now);

let requests: number[] = [];
export function noteRequest(characters: number, now = Date.now()) {
  requests = [...recentRequests(now), now];
  try {
    localStorage.setItem(requestsKey, JSON.stringify(requests));
  } catch {
    // This tab still counts its own.
  }
  write({ characters: monthlyUsage(now) + characters }, now);
}
/** Requests of any kind this device started within the last minute, oldest first. */
export function recentRequests(now = Date.now()) {
  let stored: number[] = [];
  try {
    const value: unknown = JSON.parse(localStorage.getItem(requestsKey) ?? '[]');
    if (Array.isArray(value)) stored = value.filter((time) => typeof time === 'number');
  } catch {
    // This tab's own requests are used.
  }
  const recent = (time: number) => time > now - 60_000 && time <= now;
  requests = (stored.length >= requests.filter(recent).length ? stored : requests).filter(recent);
  return requests;
}
export function resetCapacityForTests() {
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

/** Calls back when `prefetchQuestions` may have changed, also at the next month (UTC). */
export function subscribeCapacity(listener: () => void) {
  listeners.add(listener);
  const line = connection();
  const stored = (event: StorageEvent) => {
    if (event.key === usageKey || event.key === null) listener();
  };
  line?.addEventListener?.('change', listener);
  window.addEventListener('storage', stored);
  let timer: ReturnType<typeof setTimeout>;
  const month = () => {
    const now = new Date();
    const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1);
    // Timers are limited to about 24 days; a longer wait looks again on the way.
    timer = setTimeout(
      () => {
        listener();
        month();
      },
      Math.min(next - now.getTime() + 1000, 86_400_000),
    );
  };
  month();
  return () => {
    listeners.delete(listener);
    line?.removeEventListener?.('change', listener);
    window.removeEventListener('storage', stored);
    clearTimeout(timer);
  };
}
