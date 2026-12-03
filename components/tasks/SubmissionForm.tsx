'use client';

/**
 * Handing work in.
 *
 * Without JavaScript this is an ordinary form: the browser posts it, text and
 * a small file together, to the route beside the Task's page, which answers
 * with the Task again (`learn/tasks/[taskId]/submit/route.ts`). With
 * JavaScript nothing is posted that way: a file goes straight from the
 * browser to Storage first, over a signed URL and with a progress bar,
 * because Vercel refuses request bodies over 4.5 MB; then a server action
 * saves the Submission. This upload is the one place the browser talks to
 * Supabase (CONTRIBUTING.md).
 *
 * Whatever goes wrong, the text stays in the box and the reason is said, next
 * to the field it is about. A reason is taken away as soon as the Learner
 * changes what it was about, so the form never argues with what is in it.
 * `clientKey` names this attempt, so sending it twice saves it once.
 */

import { useActionState, useState, useTransition } from 'react';

import { requestUpload, submitWork } from '@/app/(site)/learn/actions';
import SmoothTextarea from '@/components/tasks/SmoothTextarea';
import { learnCopy } from '@/content/tasks';
import { fill } from '@/lib/tasks/fill';
import { formatBytes } from '@/lib/tasks/files';
import { MAX_FILE_BYTES } from '@/lib/tasks/rules';
import type { SubmitError, SubmitState } from '@/lib/tasks/submit';

const copy = learnCopy.form;

/** The refusals that are about the file, and so are said beside it. */
const FILE_ERRORS: readonly SubmitError[] = [
  'file_too_large',
  'file_too_large_posted',
  'file_too_large_unread',
  'file_missing',
  'file_not_accepted',
  'upload_failed',
];

/** PUT the file to a signed Storage URL, reporting how far it has got. */
function upload(url: string, file: File, onProgress: (percent: number) => void): Promise<boolean> {
  return new Promise((resolve) => {
    const request = new XMLHttpRequest();
    request.open('PUT', url);
    request.setRequestHeader('content-type', file.type || 'application/octet-stream');
    request.setRequestHeader('x-upsert', 'false');
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
    };
    request.onload = () => resolve(request.status >= 200 && request.status < 300);
    request.onerror = request.onabort = request.ontimeout = () => resolve(false);
    request.send(file);
  });
}

export interface SubmissionFormProps {
  taskId: string;
  /** Where the browser posts the form when JavaScript is off. */
  postPath: string;
  /** Names this attempt; a new one arrives with every Submission saved. */
  clientKey: string;
  acceptsText: boolean;
  acceptsFile: boolean;
  /** The deadline has passed; the work will be marked late. */
  late: boolean;
  /** What the Learner typed before a refusal without JavaScript, and why it was refused. */
  initialBody?: string;
  initialError?: SubmitError | null;
}

export default function SubmissionForm({
  taskId,
  postPath,
  clientKey,
  acceptsText,
  acceptsFile,
  late,
  initialBody = '',
  initialError = null,
}: SubmissionFormProps) {
  const start: SubmitState = { error: initialError, body: initialBody };
  const [state, formAction, saving] = useActionState(submitWork, start);
  const [, startSave] = useTransition();
  const [percent, setPercent] = useState<number | null>(null);
  const [uploadError, setUploadError] = useState<SubmitError | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  // The server's last refusal, until the Learner changes what it was about.
  const [answered, setAnswered] = useState<SubmitState | null>(null);

  const uploading = percent !== null;
  const busy = saving || uploading;
  const error = uploadError ?? (answered === state ? null : state.error);
  const fileError = error && FILE_ERRORS.includes(error) ? error : null;
  const formError = error && !fileError ? error : null;

  /** The Learner changed something, so whatever was said about the old contents no longer holds. */
  const changed = () => {
    setAnswered(state);
    setUploadError(null);
  };

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    // With JavaScript the form is never posted by the browser.
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    const file = data.get('file');
    setAnswered(null);
    setUploadError(null);

    if (!(file instanceof File) || file.size === 0) {
      data.delete('file');
      startSave(() => formAction(data));
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      setUploadError('file_too_large');
      return;
    }

    setPercent(0);
    const ticket = await requestUpload(taskId, file.name).catch(() => null);
    const stored = ticket?.ok ? await upload(ticket.url, file, setPercent) : false;
    setPercent(null);
    if (!ticket?.ok || !stored) {
      setUploadError(ticket && !ticket.ok ? ticket.error : 'upload_failed');
      return;
    }

    data.delete('file');
    data.set('uploaded_path', ticket.path);
    startSave(() => formAction(data));
  }

  return (
    <form action={postPath} method="post" encType="multipart/form-data" onSubmit={onSubmit} className="learn-form">
      <input type="hidden" name="task_id" value={taskId} />
      <input type="hidden" name="client_key" value={clientKey} />

      {formError && (
        <div className="learn-notice" data-tone="error" role="alert">
          <p>{learnCopy.errors[formError]}</p>
        </div>
      )}
      {late && (
        <div className="learn-notice" data-tone="quiet">
          <p>{copy.lateWarning}</p>
        </div>
      )}

      {acceptsText && (
        <p className="learn-field" data-invalid={error === 'body_too_long' || undefined}>
          <label className="learn-field__label" htmlFor="submission-body">
            {copy.text}
          </label>
          <SmoothTextarea
            className="learn-field__input"
            id="submission-body"
            name="body"
            rows={10}
            defaultValue={state.body}
            required={!acceptsFile}
            aria-describedby="submission-body-hint"
            onChange={changed}
          />
          <span className="learn-field__hint" id="submission-body-hint">
            {copy.textHint}
          </span>
        </p>
      )}

      {acceptsFile && (
        <p className="learn-field" data-invalid={fileError ? true : undefined}>
          <label className="learn-field__label" htmlFor="submission-file">
            {copy.file}
          </label>
          <input
            className="learn-field__file"
            id="submission-file"
            name="file"
            type="file"
            required={!acceptsText}
            aria-invalid={fileError ? true : undefined}
            aria-describedby={fileError ? 'submission-file-error submission-file-hint' : 'submission-file-hint'}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              setAnswered(state);
              setChosen(file ? fill(copy.chosen, { name: file.name, size: formatBytes(file.size) }) : null);
              // Said the moment it is chosen, not after the Learner has pressed Submit.
              setUploadError(file && file.size > MAX_FILE_BYTES ? 'file_too_large' : null);
            }}
          />
          {fileError && (
            <span className="learn-field__error" id="submission-file-error" role="alert">
              {learnCopy.errors[fileError]}
            </span>
          )}
          <span className="learn-field__hint" id="submission-file-hint">
            {copy.fileHint}
            {chosen && ` ${chosen}`}
          </span>
          <noscript>
            <span className="learn-field__hint">{copy.fileNoScript}</span>
          </noscript>
        </p>
      )}

      <p className="learn-note">{copy.privacy}</p>

      {uploading && (
        <progress className="learn-progress" max={100} value={percent} aria-label={fill(copy.uploading, { percent: String(percent) })} />
      )}
      <div className="learn-actions">
        <button type="submit" className="learn-button" disabled={busy} aria-busy={busy || undefined}>
          {late ? copy.submitLate : copy.submit}
        </button>
        <p className="learn-form__status" role="status">
          {uploading ? fill(copy.uploading, { percent: String(percent) }) : saving ? copy.saving : ''}
        </p>
      </div>
    </form>
  );
}
