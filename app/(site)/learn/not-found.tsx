import Link from 'next/link';

import LearnShell from '@/components/tasks/LearnShell';
import { learnCopy, taskPaths } from '@/content/tasks';

/** A Task that does not exist, is still a draft, or is not this Learner's to see: all one answer. */
export default function LearnNotFound() {
  const copy = learnCopy.notFound;
  return (
    <LearnShell page={{ eyebrow: copy.eyebrow, title: copy.title, lede: copy.lede }}>
      <section className="section learn-outsider">
        <div className="section__inner">
          <Link className="learn-button" href={taskPaths.learn}>
            {learnCopy.task.back}
          </Link>
        </div>
      </section>
    </LearnShell>
  );
}
