/**
 * Why a Mentor cannot change something, said where the control would have
 * been. A Mentor's say over a Session ends a week after its last deadline;
 * after that the Edit, override and delete controls are not drawn, and a
 * missing button with no reason reads as a broken page.
 */

import { mentorCopy } from '@/content/tasks';
import { formatDateTime } from '@/lib/tasks/deadlines';
import { fill } from '@/lib/tasks/fill';

const copy = mentorCopy.window;

/** The window has closed: when, and who can still act. */
export default function WindowNotice({ until }: { until: number }) {
  return (
    <p className="task-window" role="note">
      {fill(copy.closed, { until: formatDateTime(until) })}
    </p>
  );
}

export const REFUSALS = ['window', 'latest'] as const;
export type Refusal = (typeof REFUSALS)[number];

export function readRefusal(value: string | string[] | undefined): Refusal | null {
  return typeof value === 'string' && (REFUSALS as readonly string[]).includes(value) ? (value as Refusal) : null;
}

/**
 * A change was tried and the database said no: a page left open past the
 * window, or a form posted late. The action sends the Mentor back here with
 * the reason in the address, so it is said with or without JavaScript.
 */
export function RefusedNotice({ why }: { why: Refusal | null }) {
  if (!why) return null;
  return (
    <p className="task-window" data-tone="error" role="alert">
      {why === 'latest' ? copy.refusedLatest : copy.refused}
    </p>
  );
}
