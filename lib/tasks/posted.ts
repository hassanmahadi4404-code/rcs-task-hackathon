/**
 * A form posted without JavaScript carries its file in the request body, and
 * a body can be larger than anything the server should read. This decides,
 * from the `content-length` header alone, what to do with one before any of
 * it is read, so no size of upload can make a route fail.
 *
 * No `@/` imports: Node's test runner executes this file directly.
 */

import { MAX_BODY_CHARS, MAX_POSTED_FILE_BYTES } from './rules.ts';

/** The largest body a posted Submission can honestly be: the file, the text, and the form around them. */
export const MAX_POSTED_BODY_BYTES = MAX_POSTED_FILE_BYTES + 4 * MAX_BODY_CHARS + 16 * 1024;

/** Past this the body is not read at all, so what was typed cannot be kept. */
export const MAX_READABLE_BODY_BYTES = 16 * 1024 * 1024;

/**
 * - `ok`: read it and save it.
 * - `too_large`: read it for the text, so that can be kept, and refuse the file.
 * - `unreadable`: refuse without reading. No length at all counts as this.
 */
export type PostedSize = 'ok' | 'too_large' | 'unreadable';

export function postedSize(contentLength: string | null): PostedSize {
  const bytes = contentLength === null || contentLength.trim() === '' ? Number.NaN : Number(contentLength);
  if (!Number.isFinite(bytes) || bytes < 0) return 'unreadable';
  if (bytes <= MAX_POSTED_BODY_BYTES) return 'ok';
  return bytes <= MAX_READABLE_BODY_BYTES ? 'too_large' : 'unreadable';
}
