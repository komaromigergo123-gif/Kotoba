/**
 * Whether this device has seen its account's latest progress (v0.17.1, issue #23, 10). A tab left
 * open while another device studied shows an old question until it synchronizes; an answer saved
 * before that would make two versions of one session. After coming back to the app, and when study
 * goes on after a quiet while, one check runs, and whatever changes the session waits for it.
 *
 * The wait is short and never a dead end: without a connection or an account nothing waits, and
 * when the account cannot be reached the learner can try again or continue on this device. Then
 * both histories are kept and a real conflict is decided in Account, as before.
 */
export type CheckOutcome =
  /** The account's current version is here. */
  | 'fresh'
  /** Nothing to wait for: offline, not connected, or a failure Account already reports. */
  | 'released'
  /** The account should be reachable but is not. */
  | 'unreachable';
export type FreshnessPhase = 'idle' | 'checking' | 'unreachable';

export const FRESH_TIMEOUT_MS = 4000;
/** Coming back sooner than this after a completed check needs no other one. */
const RETURN_MS = 3000;
/** Studying on after this long without a completed check looks again (polling runs every 30 s). */
const QUIET_MS = 15_000;

export function createFreshness(
  check: () => Promise<CheckOutcome>,
  { now = () => Date.now(), timeoutMs = FRESH_TIMEOUT_MS } = {},
) {
  let phase: FreshnessPhase = 'idle';
  let confirmedAt = -Infinity;
  /** The last check that ended, whatever it found, so a device without an account asks rarely. */
  let checkedAt = -Infinity;
  let run: object | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** The learner chose to continue on this device; not asked again until a check succeeds. */
  let accepted = false;
  let waiting: (() => void)[] = [];
  const listeners = new Set<() => void>();
  const set = (next: FreshnessPhase) => {
    const resolved = next === 'idle' ? waiting : [];
    if (next === 'idle') waiting = [];
    if (phase !== next) {
      phase = next;
      listeners.forEach((listener) => listener());
    }
    resolved.forEach((resolve) => resolve());
  };
  const unreachable = () => set(accepted ? 'idle' : 'unreachable');
  function show() {
    if (accepted) return;
    set('checking');
    clearTimeout(timer);
    timer = setTimeout(() => phase === 'checking' && unreachable(), timeoutMs);
  }
  function begin() {
    // A check still running after Try again gets another short wait.
    if (run) return phase === 'unreachable' ? show() : undefined;
    const own = {};
    run = own;
    show();
    void check()
      .catch((): CheckOutcome => 'released')
      .then((outcome) => {
        clearTimeout(timer);
        run = undefined;
        checkedAt = now();
        if (outcome === 'unreachable') return unreachable();
        if (outcome === 'fresh') confirmed();
        else set('idle');
      });
  }
  /** Any completed synchronization is a check, whoever started it. */
  function confirmed(at = now()) {
    confirmedAt = Math.max(confirmedAt, at);
    accepted = false;
    if (!run) set('idle');
  }
  return {
    snapshot: () => phase,
    /** Whether something the learner did is held back now; nothing is shown before that. */
    holding: () => waiting.length > 0,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** The page is in front again. */
    returned: () => {
      if (now() - Math.max(confirmedAt, checkedAt) > RETURN_MS) begin();
    },
    /** The learner touched the exercise. */
    active: () => {
      if (!accepted && now() - Math.max(confirmedAt, checkedAt) > QUIET_MS) begin();
    },
    confirmed,
    retry: () => {
      accepted = false;
      begin();
    },
    /** Study on with this device's version. */
    proceed: () => {
      accepted = true;
      set('idle');
    },
    /** Resolves once a change may be saved. */
    ready: () =>
      phase === 'idle'
        ? Promise.resolve()
        : new Promise<void>((resolve) => {
            waiting = [...waiting, resolve];
            listeners.forEach((listener) => listener());
          }),
  };
}
