import type { Metadata } from 'next';
import Link from 'next/link';

import StatusPill from '@/components/admin/StatusPill';
import Frame from '@/components/hud/Frame';
import LearnNav from '@/components/tasks/LearnNav';
import LearnOutsider from '@/components/tasks/LearnOutsider';
import LearnShell from '@/components/tasks/LearnShell';
import SectionHeading from '@/components/tasks/SectionHeading';
import { leaderboardPage, learnCopy, taskPaths } from '@/content/tasks';
import { listHref } from '@/lib/admin-lists';
import { leaderboardRows, leaderboardTrackIds, mentoredSessionIds, tracks } from '@/lib/tasks/data';
import { isUuid } from '@/lib/tasks/files';
import { fill } from '@/lib/tasks/fill';
import { board, type BoardRow } from '@/lib/tasks/leaderboard';
import { viewerAt } from '@/lib/tasks/viewer';

export const metadata: Metadata = {
  title: leaderboardPage.metaTitle,
  description: leaderboardPage.metaDescription,
};

const copy = learnCopy.leaderboard;

const taskCount = (tasks: number) => (tasks === 1 ? copy.task : fill(copy.tasks, { n: String(tasks) }));

/** A Learner's points, or a dash that says why there is none to show. */
function Points({ row }: { row: BoardRow }) {
  if (row.points !== null) return <>{row.points}</>;
  return (
    <>
      <span aria-hidden="true">{copy.noPoints}</span>
      <span className="sr-only">{copy.noPointsLabel}</span>
    </>
  );
}

/** How many Tasks a total is made of: the database gives that for the viewer's own row and no other. */
function Meta({ row }: { row: BoardRow }) {
  if (row.tasks === null || row.average === null) return null;
  return <span className="learn-note">{fill(copy.meta, { tasks: taskCount(row.tasks), average: String(row.average) })}</span>;
}

/**
 * How Learners are doing, for everyone who is part of this: Members, Mentors
 * and Officers. Places, names and totals only; the database gives nothing
 * more (`public.leaderboard()`), and nothing at all to anyone else.
 */
export default async function LeaderboardPage({ searchParams }: { searchParams: Promise<{ track?: string }> }) {
  const viewer = await viewerAt(taskPaths.leaderboard);
  const hasMentorArea = viewer.isOfficer || (await mentoredSessionIds(viewer.email)).length > 0;
  const isMember = viewer.memberId !== null;
  if (!isMember && !hasMentorArea) return <LearnOutsider email={viewer.email} hasMentorArea={false} />;

  const { track } = await searchParams;
  const trackId = isUuid(track) ? track : null;
  const [rows, allTracks, scored] = await Promise.all([leaderboardRows(trackId), tracks(), leaderboardTrackIds()]);
  // Only Tracks somebody has a score in; a filter that can only come up empty is not offered.
  const filters = allTracks.filter((item) => scored.includes(item.id) || item.id === trackId);
  const { rows: ranked, podium, mine, showsPoints } = board(rows);

  return (
    <LearnShell page={leaderboardPage}>
      <section className="section" aria-labelledby="podium">
        <div className="section__inner">
          <LearnNav current="leaderboard" hasMentorArea={hasMentorArea} hasTasks={isMember} />

          {filters.length > 1 && (
            <nav className="learn-filter" aria-label={copy.tracksLabel}>
              <Link href={taskPaths.leaderboard} aria-current={trackId === null ? 'true' : undefined}>
                {copy.allTracks}
              </Link>
              {filters.map((item) => (
                <Link
                  key={item.id}
                  href={listHref(taskPaths.leaderboard, { track: item.id })}
                  aria-current={trackId === item.id ? 'true' : undefined}
                >
                  {item.name}
                </Link>
              ))}
            </nav>
          )}

          {isMember && (
            <p className="learn-notice" data-tone={mine ? undefined : 'quiet'} role="status">
              {mine && mine.points !== null && mine.tasks !== null
                ? fill(copy.yourPlace, {
                    rank: String(mine.place),
                    total: String(ranked.length),
                    points: String(mine.points),
                    tasks: taskCount(mine.tasks),
                  })
                : copy.notYet}
            </p>
          )}
          {ranked.length > 0 && !showsPoints && (
            <p className="learn-notice" data-tone="quiet">
              {copy.held}
            </p>
          )}

          <SectionHeading id="podium" {...copy.podium} />
          {podium.length > 0 ? (
            <ol className="learn-podium">
              {podium.map((row) => (
                <li key={`${row.place}-${row.name}`}>
                  <Frame size="md" accent={row.place === 1} label={fill(copy.place, { rank: String(row.place) })}>
                    <p className="learn-podium__name">
                      {row.name} {row.is_viewer && <StatusPill tone="live">{copy.you}</StatusPill>}
                    </p>
                    {row.points !== null && (
                      <p className="learn-score">
                        <span className="learn-score__value">{row.points}</span>
                        <span className="learn-score__of">{copy.pointsUnit}</span>
                      </p>
                    )}
                    <Meta row={row} />
                  </Frame>
                </li>
              ))}
            </ol>
          ) : (
            <p className="learn-empty">{trackId ? copy.emptyTrack : copy.empty}</p>
          )}
        </div>
      </section>

      {ranked.length > 0 && (
        <section className="section section--ruled" aria-labelledby="everyone">
          <div className="section__inner">
            <SectionHeading id="everyone" {...copy.everyone} />
            <table className="learn-board">
              <thead>
                <tr>
                  <th scope="col">{copy.columns.rank}</th>
                  <th scope="col">{copy.columns.learner}</th>
                  <th scope="col" className="learn-board__points">
                    {copy.columns.points}
                  </th>
                </tr>
              </thead>
              <tbody>
                {ranked.map((row) => (
                  <tr key={`${row.place}-${row.name}`} data-you={row.is_viewer || undefined}>
                    <td className="learn-board__rank">{row.place}</td>
                    <th scope="row" className="learn-board__who">
                      <span>
                        {row.name} {row.is_viewer && <StatusPill tone="live">{copy.you}</StatusPill>}
                      </span>
                      <Meta row={row} />
                    </th>
                    <td className="learn-board__points">
                      <Points row={row} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="learn-note">{copy.how}</p>
          </div>
        </section>
      )}
    </LearnShell>
  );
}
