'use server';

import { randomUUID } from 'node:crypto';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { after } from 'next/server';

import { learnCopy, taskPaths } from '@/content/tasks';
import { requireViewer, supabaseServer } from '@/lib/auth';
import { isUuid, submissionPath } from '@/lib/tasks/files';
import { drainQueue } from '@/lib/tasks/run-evaluation';
import { firstRead, receiptPath, saveSubmission, type SubmitError, type SubmitState } from '@/lib/tasks/submit';

/**
 * A signed URL for the browser to put one file straight into Storage. Vercel
 * refuses request bodies over 4.5 MB, so a file never passes through this
 * server; the Storage policies decide whether this Learner may upload here.
 */
export async function requestUpload(
  taskId: string,
  fileName: string,
): Promise<{ ok: true; url: string; path: string } | { ok: false; error: SubmitError }> {
  const viewer = await requireViewer();
  if (!viewer.memberId) return { ok: false, error: 'not_a_member' };
  if (!isUuid(taskId)) return { ok: false, error: 'task_not_found' };

  const supabase = await supabaseServer();
  const path = submissionPath(taskId, viewer.memberId, randomUUID(), fileName);
  const { data, error } = await supabase.storage.from('submissions').createSignedUploadUrl(path);
  if (error || !data) {
    // Not allowed means the Task stopped taking work; ask it why.
    const open = await supabase.rpc('task_accepts_submissions', { p_task: taskId });
    return { ok: false, error: open.data === false ? 'task_closed' : 'upload_failed' };
  }
  return { ok: true, url: data.signedUrl, path: data.path };
}

/**
 * Hand in one attempt, from the form with JavaScript on (`lib/tasks/submit.ts`
 * saves it; a browser without JavaScript posts to the route beside the Task's
 * page, which saves it the same way).
 */
export async function submitWork(_previous: SubmitState, form: FormData): Promise<SubmitState> {
  const viewer = await requireViewer();
  const saved = await saveSubmission(viewer, form);
  if (!saved.ok) return { error: saved.error, body: String(form.get('body') ?? '') };

  const reading = await firstRead();
  after(() => reading);
  const path = taskPaths.learnTask(saved.taskId);
  revalidatePath(path);
  redirect(receiptPath(path, saved));
}

/**
 * Look again at an Evaluation that has not finished, and move the line while
 * here. It reads whoever is at the front, which may not be the one asking:
 * that is what carries along a Learner who closed the tab. Anyone who may read
 * the Submission may ask; asking early or often changes nothing, because the
 * database gives out one run per slot.
 */
export async function checkEvaluation(submissionId: string): Promise<void> {
  await requireViewer();
  if (!isUuid(submissionId)) return;
  const supabase = await supabaseServer();
  const { data } = await supabase.from('submissions').select('task_id').eq('id', submissionId).maybeSingle();
  if (!data) return;
  await drainQueue({ max: 1 });
  revalidatePath(taskPaths.learnTask(data.task_id as string));
}

/** The same, from a form, for a browser without JavaScript. */
export async function checkEvaluationForm(form: FormData): Promise<void> {
  await checkEvaluation(String(form.get('submission_id') ?? ''));
}

// ---------------------------------------------------------------------------
// Challenging the AI's score
// ---------------------------------------------------------------------------

export type ChallengeError = keyof typeof learnCopy.evaluation.challenge.errors;

/** What the challenge form shows after a refusal: the reason for it, and what was typed. */
export interface ChallengeState {
  error: ChallengeError | null;
  reason: string;
}

const isChallengeError = (word: string): word is ChallengeError => word in learnCopy.evaluation.challenge.errors;

/**
 * A Learner tells their Mentor the AI got it wrong, and why. The database
 * decides whether they may (`challenge_evaluation`): their own work, their
 * latest attempt, once, while the AI's score still stands. No score changes;
 * the Evaluation is marked for a person.
 */
export async function challengeScore(_previous: ChallengeState, form: FormData): Promise<ChallengeState> {
  await requireViewer();
  const reason = String(form.get('reason') ?? '');
  const submissionId = String(form.get('submission_id') ?? '');
  if (!isUuid(submissionId)) return { error: 'unknown', reason };

  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('challenge_evaluation', { p_submission: submissionId, p_note: reason });
  if (error) return { error: isChallengeError(error.message) ? error.message : 'unknown', reason };

  const { data } = await supabase.from('submissions').select('task_id').eq('id', submissionId).maybeSingle();
  if (data) revalidatePath(taskPaths.learnTask(data.task_id as string));
  return { error: null, reason: '' };
}
