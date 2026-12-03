/**
 * Filling a line of `content/tasks.ts` copy.
 *
 * The task platform's own helper, so nothing in `lib/tasks/` leans on another
 * part of the site for it.
 *
 * No `@/` imports: Node's test runner executes this file directly.
 */

/**
 * `{key}` placeholders in a line of copy, filled from `values`. An unknown
 * key is left as typed, so a missing value shows rather than vanishing.
 */
export function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => values[key] ?? match);
}
