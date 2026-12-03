/**
 * The top of every Learner page: the club's sub-page header (`PageShell`),
 * with the same markup and the same classes, so it reads as a page of
 * ruetcs.org. It exists beside `PageShell` for two things that component
 * cannot be told:
 *
 *   - where "back" goes. A Task's page goes back to the Learner's Tasks, not
 *     to Home, and a page has one way back, not two;
 *   - what can be left out. A caption that would only repeat the eyebrow is
 *     not drawn, and on a phone the second half of a lede (`more`) is not
 *     either, so the page's own content starts inside the first screen.
 *
 * `#main-content` is the skip link's landing point, as on every route.
 */

import Link from 'next/link';

import Hairline from '@/components/hud/Hairline';
import { backToHome, type PageMeta } from '@/content/pages';

export interface LearnShellProps {
  page: Pick<PageMeta, 'eyebrow' | 'title' | 'lede'> & { caption?: string };
  /** The one way back from this page. Home, unless said. */
  back?: { href: string; label: string };
  /** More of the lede, for screens with room for it. */
  more?: string;
  children?: React.ReactNode;
}

export default function LearnShell({ page, back = backToHome, more, children }: LearnShellProps) {
  return (
    <main className="page page-shell learn-shell">
      <header className="page-shell__header">
        <div className="section__inner">
          <Link href={back.href} className="page-shell__back">
            <span aria-hidden="true">←</span> {back.label}
          </Link>

          <div className="page-shell__titles" id="main-content" tabIndex={-1}>
            <p className="page-shell__eyebrow">{page.eyebrow}</p>
            <h1 className="page-shell__title">{page.title}</h1>
            <p className="page-shell__lede">
              {page.lede}
              {more && <span className="learn-shell__more"> {more}</span>}
            </p>
          </div>

          <Hairline fade="end" className="page-shell__rule" />
          {page.caption && <p className="page-shell__caption">{page.caption}</p>}
        </div>
      </header>

      {children}
    </main>
  );
}
