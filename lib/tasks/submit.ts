/**
 * Saving one attempt. There are two ways in and one way to save:
 *
 *   - with JavaScript, the form calls the server action (`submitWork`), after
 *     a file has gone straight to Storage;
 *   - without it, the browser posts the form to a route
 *     (`learn/tasks/[taskId]/submit/`), file and all.
 *
 * Both end here, so the rules and the refusals are the same either way. The
 * work is saved before anything else happens: the AI's read comes after, and
 * whether it succeeds, fails or is slow, the Submission is already there.
 *
 * Server only.
 */

import { randomUUID } from 'node:crypto';

import { learnCopy } from '@/content/tasks';
import { supabaseServer, type Viewer } from '@/lib/auth';
import { submissionPath } from '@/lib/tasks/files';
import { readSubmissionForm } from '@/lib/tasks/forms';
import { drainQueue } from '@/lib/tasks/run-evaluation';

export type SubmitError = keyof typeof learnCopy.errors;

/** What the form shows after a refusal: the reason, and the text that was typed. */
export interface SubmitState {
  error: SubmitError | null;
  body: string;
}

export const isSubmitError = (word: unknown): word is SubmitError => typeof word === 'string' && word in learnCopy.errors;

/** The database raises one word per refusal (`submissions_before_insert()`). */
function refusal(message: string | undefined): SubmitError {
  return isSubmitError(message) ? message : 'unknown';
}

export type Saved = { ok: true; taskId: string; submissionId: string; again: boolean } | { ok: false; error: SubmitError };

export async function saveSubmission(viewer: Viewer, form: FormData): Promise<Saved> {
  if (!viewer.memberId) return { ok: false, error: 'not_a_member' };

  const read = readSubmissionForm(form);
  if (!read.ok) return { ok: false, error: refusal(Object.values(read.errors)[0]) };
  const { taskId, clientKey, file, uploadedPath } = read.values;
  const supabase = await supabaseServer();

  // Without JavaScript a small file comes with the form; put it where the
  // browser would have. If that fails, the insert below names the reason.
  let filePath = uploadedPath;
  if (file) {
    filePath = submissionPath(taskId, viewer.memberId, randomUUID(), file.name);
    await supabase.storage
      .from('submissions')
      .upload(filePath, file, { contentType: file.type || 'application/octet-stream', upsert: false });
  }

  const saved = await supabase
    .from('submissions')
    .insert({ task_id: taskId, member_id: viewer.memberId, body: read.values.body, file_path: filePath, client_key: clientKey })
    .select('id')
    .single();

  let submissionId = saved.data?.id as string | undefined;
  let again = false;
  if (saved.error?.code === '23505') {
    // This attempt was already saved: a retry after a lost response, or a double click.
    const existing = await supabase.from('submissions').select('id').eq('client_key', clientKey).maybeSingle();
    submissionId = existing.data?.id as string | undefined;
    again = true;
  }
  if (!submissionId) return { ok: false, error: refusal(saved.error?.message) };
  return { ok: true, taskId, submissionId, again };
}

/**
 * How long handing in waits for the first read before it shows the receipt.
 * The mock evaluator and a quick model finish inside it, so the Learner lands
 * on their feedback; a slow one carries on after the response.
 */
const FIRST_READ_WAIT_MS = 3500;

/**
 * Move the line for the AI after a hand-in, and wait a moment for it. Returns
 * the read still under way, for the caller to keep alive past its response.
 * If this Submission is near the front it is read now; if not, whoever is in
 * front is, and this one's turn comes sooner for it.
 */
export async function firstRead(): Promise<Promise<unknown>> {
  const reading = drainQueue().catch(() => 0);
  await Promise.race([reading, new Promise((resolve) => setTimeout(resolve, FIRST_READ_WAIT_MS))]);
  return reading;
}

/** Where a Learner lands after their work was saved: the receipt, on their Task. */
export function receiptPath(basePath: string, saved: { submissionId: string; again: boolean }): string {
  return `${basePath}?received=${saved.submissionId}${saved.again ? '&again=1' : ''}#your-work`;
}

/** Keep what was typed, so the page that follows a refusal still has it. Best effort: a refusal is never made worse by this. */
export async function keepDraft(memberId: string, taskId: string, body: string): Promise<void> {
  const text = body.slice(0, 100_000);
  const supabase = await supabaseServer();
  if (text.trim() === '') {
    await supabase.from('submission_drafts').delete().eq('member_id', memberId).eq('task_id', taskId);
    return;
  }
  await supabase
    .from('submission_drafts')
    .upsert({ member_id: memberId, task_id: taskId, body: text, updated_at: new Date().toISOString() }, { onConflict: 'member_id,task_id' });
}
