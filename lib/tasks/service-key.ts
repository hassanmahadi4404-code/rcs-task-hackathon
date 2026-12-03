/**
 * The one place the server's key is read from (issue #1, M2).
 *
 * It comes from `SUPABASE_SERVICE_ROLE_KEY` and from nowhere else. There is
 * no fallback: not for `127.0.0.1`, not from a secret written in this
 * repository. A value that is missing, blank or still a placeholder is "no
 * key", and with no key the server writes nothing (`lib/tasks/service.ts`).
 */

export const SERVICE_KEY_VARIABLE = 'SUPABASE_SERVICE_ROLE_KEY';

export function serviceKey(env: Record<string, string | undefined>): string | null {
  const key = env[SERVICE_KEY_VARIABLE]?.trim();
  return key ? key : null;
}
