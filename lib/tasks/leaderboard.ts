/**
 * The leaderboard, as a page draws it. The database decides everything that
 * matters (`public.leaderboard()`): who is on it, in what place, and which
 * numbers a viewer is given. This only arranges those rows.
 *
 * No `@/` imports: Node's test runner executes this file directly.
 */

export interface BoardRow {
  /** Learners on the same points share a place, the way a race is called: 1, 2, 2, 4. */
  place: number;
  name: string;
  /**
   * The scores that stand on the Learner's latest attempts, added up. Null
   * when every score in view comes from one Task: a total would be that
   * Task's score, so only the order is given, and each viewer their own.
   */
  points: number | null;
  /** How many Tasks the points come from, and their average: the viewer's own row only. */
  tasks: number | null;
  average: number | null;
  /** This row is the person looking. */
  is_viewer: boolean;
}

export interface Board {
  /** Best first; within a place, by name. */
  rows: BoardRow[];
  /** The first three rows. */
  podium: BoardRow[];
  mine: BoardRow | null;
  /** False while other Learners' points are held back. */
  showsPoints: boolean;
}

export function board(rows: readonly BoardRow[]): Board {
  const ordered = [...rows].sort((a, b) => a.place - b.place || a.name.localeCompare(b.name, 'en'));
  const others = ordered.filter((row) => !row.is_viewer);
  return {
    rows: ordered,
    podium: ordered.slice(0, 3),
    mine: ordered.find((row) => row.is_viewer) ?? null,
    showsPoints: others.length === 0 || others.some((row) => row.points !== null),
  };
}
