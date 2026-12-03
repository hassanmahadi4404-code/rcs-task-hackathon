import type { Metadata } from 'next';

import Reticle from '@/components/tasks/Reticle';
import { getViewer } from '@/lib/auth';
import { mentoredSessionIds } from '@/lib/tasks/data';

import '@/styles/tasks.css';

/**
 * The Learner area. It is signed-in and personal, so nothing here is indexed.
 * The site's header and footer come from the `(site)` layout above; the
 * `.learn` wrapper scopes the task platform's own sizes (`styles/tasks.css`).
 * The reticle cursor is the site's; the kit's shell leaves it out, so it is
 * mounted here (`components/tasks/Reticle.tsx`).
 *
 * `data-mentor-area` says whether the person looking has a Mentor area. The
 * header's menu is the kit's and lists "Mentor" for everyone; with this,
 * `styles/tasks.css` leaves that link out for a Learner who has none (issue
 * #1, F1).
 */
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default async function LearnLayout({ children }: { children: React.ReactNode }) {
  const viewer = await getViewer();
  const hasMentorArea = viewer ? viewer.isOfficer || (await mentoredSessionIds(viewer.email)).length > 0 : false;

  return (
    <div className="learn" data-mentor-area={hasMentorArea || undefined}>
      {children}
      <Reticle />
    </div>
  );
}
