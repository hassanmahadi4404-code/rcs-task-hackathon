/**
 * The server's own Supabase client, for the one job a signed-in person must
 * not be able to do themselves: writing the AI's half of an Evaluation.
 *
 * Everything else in the task platform reads and writes as the signed-in
 * person through `supabaseServer()`, so RLS decides. This client bypasses
 * RLS, so it is used only by `run-evaluation.ts`, only on the server, and
 * its key (`SUPABASE_SERVICE_ROLE_KEY`) is never given a `NEXT_PUBLIC_` name.
 *
 * The key is read from the environment and nowhere else (`service-key.ts`).
 * Without it this returns null and nothing is written: Submissions are still
 * saved, wait `pending`, and are read once the key is set. DECISIONS.md,
 * "The service-role key", says why the key exists and why it has no fallback.
 *
 * Server only.
 */

import { createClient, type SupabaseClient } from '@supabase/supabase-js';

import { SERVICE_KEY_VARIABLE, serviceKey } from '@/lib/tasks/service-key';

let client: SupabaseClient | null | undefined;

/** True when the server can write the AI's half of an Evaluation. */
export function evaluatorReady(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL) && serviceKey(process.env) !== null;
}

/** Null when no key is configured: Submissions are still saved, and wait `pending`. */
export function serviceClient(): SupabaseClient | null {
  if (client !== undefined) return client;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
  const key = serviceKey(process.env);
  if (!url || !key) {
    console.error(`Task platform: ${SERVICE_KEY_VARIABLE} is not set, so no Submission can be evaluated.`);
    client = null;
  } else {
    client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  }
  return client;
}
