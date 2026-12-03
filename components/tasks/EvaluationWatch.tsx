'use client';

/**
 * Keeps an eye on an Evaluation that has not finished, so a Learner is never
 * left wondering: after a wait it asks the server to look again, and the page
 * redraws with whatever is true by then. Each look also moves the line for
 * the AI, for whoever is at its front. It is only drawn while the Evaluation
 * is `pending`, so it stops when there is feedback to show.
 *
 * `lib/tasks/watch.ts` decides when the next look is. A look that does not
 * reach the server (it restarted, the connection dropped) is not the end of
 * it: the page is refreshed the plain way instead, and the next look still
 * comes. When it does stop looking on its own, it says so.
 *
 * It renders the "Check again" button as well, which is a plain form: without
 * JavaScript the button is the whole mechanism, and the line under it says
 * nothing about a page that checks by itself.
 */

import { useRouter } from 'next/navigation';
import { useEffect, useState, useSyncExternalStore, useTransition } from 'react';

import { checkEvaluation, checkEvaluationForm } from '@/app/(site)/learn/actions';
import { learnCopy } from '@/content/tasks';
import { afterLook, nextLookIn, watchStart } from '@/lib/tasks/watch';

const copy = learnCopy.evaluation;
const subscribeToNothing = () => () => undefined;

export default function EvaluationWatch({ submissionId, delayMs }: { submissionId: string; delayMs: number }) {
  const router = useRouter();
  const [watch, setWatch] = useState(watchStart);
  // True once JavaScript runs here: only then is "checks by itself" true.
  const scripted = useSyncExternalStore(subscribeToNothing, () => true, () => false);
  const [checking, startCheck] = useTransition();
  const wait = nextLookIn(watch, delayMs);

  useEffect(() => {
    if (wait === null) return;
    const timer = setTimeout(
      () =>
        startCheck(async () => {
          let reached = true;
          try {
            await checkEvaluation(submissionId);
          } catch {
            // The action could not be called (a new deployment, no connection):
            // ask for the page itself, which shows what is true now.
            reached = false;
            router.refresh();
          }
          setWatch((current) => afterLook(current, reached));
        }),
      wait,
    );
    return () => clearTimeout(timer);
  }, [submissionId, wait, watch, router]);

  return (
    <form action={checkEvaluationForm} className="learn-actions">
      <input type="hidden" name="submission_id" value={submissionId} />
      <button type="submit" className="learn-button learn-button--quiet" aria-busy={checking || undefined}>
        {checking ? copy.checking : copy.check}
      </button>
      {scripted && <p className="learn-note">{wait === null ? copy.watchStopped : copy.watching}</p>}
    </form>
  );
}
