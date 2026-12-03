/**
 * `/learn` for someone signed in who is not a Member. "People who are not
 * part of any of this should find nothing here": they are told so, with the
 * address they signed in with, because the usual cause is the wrong account.
 */

import Link from 'next/link';

import { signOut } from '@/app/sign-in/actions';
import LearnShell from '@/components/tasks/LearnShell';
import { learnCopy, taskPaths } from '@/content/tasks';
import { fill } from '@/lib/tasks/fill';

const copy = learnCopy.outsider;

export default function LearnOutsider({ email, hasMentorArea }: { email: string; hasMentorArea: boolean }) {
  return (
    <LearnShell page={{ eyebrow: copy.eyebrow, title: copy.title, lede: fill(copy.body, { email }), caption: copy.caption }}>
      <section className="section learn-outsider">
        <div className="section__inner">
          <form action={signOut} className="learn-actions">
            {hasMentorArea && (
              <Link className="learn-button" href={taskPaths.mentor}>
                {copy.mentorLink}
              </Link>
            )}
            {hasMentorArea && (
              <Link className="learn-button learn-button--quiet" href={taskPaths.leaderboard}>
                {copy.leaderboardLink}
              </Link>
            )}
            <button type="submit" className="learn-button learn-button--quiet">
              {copy.signOut}
            </button>
          </form>
        </div>
      </section>
    </LearnShell>
  );
}
