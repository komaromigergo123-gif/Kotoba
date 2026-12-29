/**
 * Progress from the account's other devices while studying (v0.17.1; background only since issue
 * #24). A tab left open while another device studied shows an old question until it synchronizes;
 * an answer saved before that would make two versions of one session. A check runs when the page
 * is in front again and when study goes on after a quiet while.
 *
 * Nothing is asked and nothing is announced. Only the first action after coming back waits, and
 * only while the check runs and at most `HOLD_MS`; when the account cannot be reached or is slow,
 * study simply goes on with this device's version, without waiting again until a check succeeds.
 * Safety never depends on the wait: an answer names the question and revision it belongs to, and
 * two histories that really differ are both kept and decided in Account.
 */
export type CheckOutcome =
  /** The account's current version is here. */
  | 'fresh'
  /** Nothing to wait for: offline, not connected, or a failure Account already reports. */
  | 'released'
  /** The account should be reachable but is not. */
  | 'unreachable';

export const HOLD_MS = 1000;
/** Coming back sooner than this after a completed check needs no other one. */
const RETURN_MS = 3000;
/** Studying on after this long without a completed check looks again (polling runs every 30 s). */
const QUIET_MS = 15_000;

export function createFreshness(
  check: () => Promise<CheckOutcome>,
  { now = () => Date.now(), holdMs = HOLD_MS } = {},
) {
  let confirmedAt = -Infinity;
  /** The last check that ended, whatever it found, so a device without an account asks rarely. */
  let checkedAt = -Infinity;
  let running = false;
  let held = false;
  /** When the current hold began: a check of the account started since then settles it. */
  let heldAt = 0;
  /** A check failed or took too long: actions wait again only after one succeeds. */
  let released = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let waiting: (() => void)[] = [];
  function release() {
    clearTimeout(timer);
    held = false;
    const resolved = waiting;
    waiting = [];
    resolved.forEach((resolve) => resolve());
  }
  function begin() {
    if (running) return;
    running = true;
    void check()
      .catch((): CheckOutcome => 'released')
      .then((outcome) => {
        running = false;
        checkedAt = now();
        if (outcome === 'fresh') confirmed();
        else if (outcome === 'unreachable') released = true;
        release();
      });
  }
  const checkedWithin = (ms: number) => now() - Math.max(confirmedAt, checkedAt) <= ms;
  /** Any completed synchronization is a check, whoever started it. */
  function confirmed(at = now()) {
    confirmedAt = Math.max(confirmedAt, at);
    released = false;
    if (!running || at >= heldAt) release();
  }
  return {
    /** Whether an action would wait now. */
    holding: () => held,
    /** The page is in front again: the next action waits briefly for the check. */
    returned: () => {
      if (checkedWithin(RETURN_MS)) return;
      begin();
      if (held || released) return;
      held = true;
      heldAt = now();
      timer = setTimeout(() => {
        released = true;
        release();
      }, holdMs);
    },
    /** Study goes on, or the connection is back: look in the background, holding nothing. */
    active: () => {
      if (!checkedWithin(QUIET_MS)) begin();
    },
    confirmed,
    /** Resolves once a change may be saved. */
    ready: () =>
      held ? new Promise<void>((resolve) => void waiting.push(resolve)) : Promise.resolve(),
  };
}
