/**
 * How a page keeps looking at an Evaluation that has not finished.
 *
 * The page asks the server to look again, the server redraws it, and that
 * repeats until the Evaluation is no longer `pending` (the watcher is only
 * drawn while it is). Two things must hold for a Learner never to be left
 * staring at a stale page:
 *
 *   - a look that fails (the server restarted, the connection dropped) is not
 *     the end: the next look still happens, a little later each time;
 *   - when the page does stop asking on its own, it says so.
 *
 * No `@/` imports: Node's test runner executes this file directly.
 */

/** After this many looks the page stops asking on its own; the button still works. */
export const MAX_LOOKS = 40;

const MAX_BACKOFF_MS = 60_000;

export interface Watch {
  /** Looks made so far, failed ones included. */
  looks: number;
  /** Looks in a row that did not reach the server. */
  failures: number;
}

export const watchStart: Watch = { looks: 0, failures: 0 };

/** The watch after one more look. */
export function afterLook(watch: Watch, reached: boolean): Watch {
  return { looks: watch.looks + 1, failures: reached ? 0 : watch.failures + 1 };
}

/**
 * How long to wait before the next look, or null when the page has stopped
 * looking on its own. `delayMs` is what the server asked for; each failure in
 * a row doubles it, up to a minute.
 */
export function nextLookIn(watch: Watch, delayMs: number): number | null {
  if (watch.looks >= MAX_LOOKS) return null;
  return Math.min(MAX_BACKOFF_MS, delayMs * 2 ** Math.min(watch.failures, 6));
}
