import { revalidatePath } from 'next/cache';
import { NextResponse, after } from 'next/server';

import { adminPaths } from '@/content/admin';
import { taskPaths } from '@/content/tasks';
import { getViewer } from '@/lib/auth';
import { isUuid } from '@/lib/tasks/files';
import { postedSize } from '@/lib/tasks/posted';
import { firstRead, keepDraft, receiptPath, saveSubmission, type SubmitError } from '@/lib/tasks/submit';

/**
 * Handing in without JavaScript: the browser posts the form here, file and
 * all. With JavaScript the form never comes this way (`SubmissionForm`).
 *
 * It is a route and not the server action because a server action's body is
 * capped at 4 MB (`next.config.ts`), and a body over the cap fails before any
 * of our code runs: a Learner who attached a 12 MB file was answered with a
 * bare 500. Here the size is read from the header first (`postedSize`), so
 * whatever is posted gets a page back that says what happened.
 *
 * It lives under `/api`, outside `/learn`, on purpose. The kit's middleware
 * runs on `/learn`, and Next keeps at most 10 MB of a request body for a
 * route behind middleware: a 12 MB post arrived cut short, could not be read
 * as a form, and what was typed was lost with it. No middleware runs here, so
 * the whole body arrives; the session is read from the cookies as anywhere.
 *
 * Every answer is a redirect to the Task (post, redirect, get), so a reload
 * never posts twice. What was typed is kept as a draft, because a redirect
 * carries nothing: "your text is still here" stays true without JavaScript.
 */
export async function POST(request: Request, { params }: { params: Promise<{ taskId: string }> }) {
  const { taskId } = await params;
  const to = (path: string) => NextResponse.redirect(new URL(path, request.url), 303);
  if (!isUuid(taskId)) return to(taskPaths.learn);
  const path = taskPaths.learnTask(taskId);
  const refused = (error: SubmitError) => to(`${path}?refused=${error}#your-work`);

  // A form on another site cannot hand work in for someone signed in here.
  const origin = request.headers.get('origin');
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host');
  if (origin && URL.canParse(origin) && new URL(origin).host !== host) return new NextResponse(null, { status: 403 });

  const viewer = await getViewer();
  if (!viewer) return to(`${adminPaths.signIn}?next=${encodeURIComponent(path)}`);

  // Too large to read at all: nothing of it is taken in, so nothing typed can be kept.
  const size = postedSize(request.headers.get('content-length'));
  if (size === 'unreadable') return refused('file_too_large_unread');

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    // A body that could not be read as a form: if it was over the limit, that is the reason to give.
    return refused(size === 'too_large' ? 'file_too_large_unread' : 'unknown');
  }
  form.set('task_id', taskId);

  const saved = await saveSubmission(viewer, form);
  if (!saved.ok) {
    const body = form.get('body');
    if (viewer.memberId && typeof body === 'string') await keepDraft(viewer.memberId, taskId, body).catch(() => undefined);
    return refused(saved.error);
  }

  const reading = await firstRead();
  after(() => reading);
  revalidatePath(path);
  return to(receiptPath(path, saved));
}
