/**
 * What a Learner is shown about a Task: where it stands for them, and which
 * list on `/learn` it belongs in.
 *
 * A Learner may make several attempts; the latest is the one that counts,
 * for them and for their Mentor.
 *
 * No `@/` imports: Node's test runner executes this file directly.
 */

import { taskPhase } from './deadlines.ts';
import { MAX_ATTEMPTS } from './rules.ts';
import type { EvaluationRow, EvaluationStatus } from './types.ts';

/** One attempt, as much as the lists need. */
export interface AttemptSummary {
  createdAt: string;
  status: EvaluationStatus;
  aiScore: number | null;
  overrideScore: number | null;
  /** A Mentor set a score, wrote a note, or both. */
  overridden: boolean;
  /** The Learner challenged the AI's score and nobody has answered yet. */
  challenged: boolean;
  /** The score that counts for this attempt, or null while none does (`standingScore`). */
  counted: number | null;
}

export type LearnerState = 'todo' | 'todo_late' | 'reading' | 'feedback' | 'challenged' | 'mentor' | 'needs_mentor' | 'missed';

/** The Mentor's score when there is one, otherwise the AI's. */
export function effectiveScore(scores: { aiScore: number | null; overrideScore: number | null }): number | null {
  return scores.overrideScore ?? scores.aiScore;
}

type Summarised = Pick<EvaluationRow, 'status' | 'ai_score' | 'override_score' | 'override_note'> &
  Partial<Pick<EvaluationRow, 'challenged_at' | 'flagged'>>;

/**
 * The score that counts for one attempt, on a Learner's own total and on the
 * leaderboard. A Mentor's score counts at once. The AI's counts once it has
 * finished reading, unless it doubted the work (`flagged`): then it waits for
 * a Mentor to have their say, a score or a note. `public.standing_scores()`
 * makes the same decision in the database.
 */
export function standingScore(evaluation: Summarised | null): number | null {
  if (!evaluation) return null;
  if (evaluation.override_score !== null) return evaluation.override_score;
  if (evaluation.status !== 'done') return null;
  if (evaluation.flagged && evaluation.override_note === null) return null;
  return evaluation.ai_score;
}

/** The AI has a score for this, but it waits for a Mentor before it counts. */
export function awaitsMentor(evaluation: Summarised | null): boolean {
  return Boolean(evaluation && evaluation.status === 'done' && evaluation.ai_score !== null && standingScore(evaluation) === null);
}

export function summarise(createdAt: string, evaluation: Summarised | null): AttemptSummary {
  const overridden = evaluation ? evaluation.override_score !== null || evaluation.override_note !== null : false;
  return {
    createdAt,
    status: evaluation?.status ?? 'pending',
    aiScore: evaluation?.ai_score ?? null,
    overrideScore: evaluation?.override_score ?? null,
    overridden,
    challenged: !overridden && Boolean(evaluation?.challenged_at),
    counted: standingScore(evaluation),
  };
}

/** The newest of a Learner's attempts, or undefined when there are none. */
export function latestAttempt<T extends { createdAt: string }>(attempts: readonly T[]): T | undefined {
  return [...attempts].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
}

export function learnerState(deadline: string, attempts: readonly AttemptSummary[], now: number): LearnerState {
  const latest = latestAttempt(attempts);
  if (!latest) {
    const phase = taskPhase(deadline, now);
    return phase === 'open' ? 'todo' : phase === 'late' ? 'todo_late' : 'missed';
  }
  if (latest.overridden) return 'mentor';
  if (latest.challenged) return 'challenged';
  if (latest.status === 'done') return 'feedback';
  return latest.status === 'failed' ? 'needs_mentor' : 'reading';
}

/** A Task is `running` while it still takes work, late work included, and `finished` after. */
export interface Grouped<T> {
  /** Still taking work: what the Learner has not done yet first, then soonest deadline. */
  running: T[];
  /** Closed, most recent deadline first. */
  finished: T[];
}

type Listed = { deadline: string; attempts: readonly AttemptSummary[] };

export function groupTasks<T extends Listed>(tasks: readonly T[], now: number): Grouped<T> {
  const groups: Grouped<T> = { running: [], finished: [] };
  for (const task of tasks) {
    (taskPhase(task.deadline, now) === 'closed' ? groups.finished : groups.running).push(task);
  }
  const due = (task: T) => Date.parse(task.deadline);
  const done = (task: T) => (task.attempts.length > 0 ? 1 : 0);
  groups.running.sort((a, b) => done(a) - done(b) || due(a) - due(b));
  groups.finished.sort((a, b) => due(b) - due(a));
  return groups;
}

export interface LearnerSummary {
  /** Tasks still taking work. */
  running: number;
  /** Of those, the ones the Learner has not handed anything in for. */
  todo: number;
  finished: number;
  /** The scores that stand on the Learner's latest attempts, added up. */
  points: number;
}

export function learnerSummary(tasks: readonly Listed[], now: number): LearnerSummary {
  const summary: LearnerSummary = { running: 0, todo: 0, finished: 0, points: 0 };
  for (const task of tasks) {
    const latest = latestAttempt(task.attempts);
    if (taskPhase(task.deadline, now) === 'closed') summary.finished += 1;
    else {
      summary.running += 1;
      if (!latest) summary.todo += 1;
    }
    // Only the latest attempt, and only a score that stands (`standingScore`).
    summary.points += latest?.counted ?? 0;
  }
  return summary;
}

/**
 * Which of a Task's three steps a Learner is on: 1 read it, 2 submit work,
 * 3 get feedback; 4 when all three are behind them. Opening the Task is
 * reading it, so nobody is shown step 1 as still to do.
 */
export function currentStep(attempts: readonly AttemptSummary[]): 2 | 3 | 4 {
  const latest = latestAttempt(attempts);
  if (!latest) return 2;
  return latest.status === 'pending' && !latest.overridden ? 3 : 4;
}

// ---------------------------------------------------------------------------
// Handing in, and a Mentor's word on an earlier attempt
// ---------------------------------------------------------------------------

/**
 * Whether a Task takes this Learner's work right now, and if not, why not:
 *
 * - `open`, `late`: it does (late work is marked late);
 * - `mentor`: they are a Mentor of its Session;
 * - `closed`: late work has stopped too;
 * - `unpublished`: its Mentor took it down; a Learner who had already
 *   submitted still sees the Task and their attempts;
 * - `no_attempts`: they have used every attempt.
 *
 * The database refuses the same cases (`submissions_before_insert()`); this
 * is so the page never offers a form that can only be refused.
 */
export type HandIn = 'open' | 'late' | 'mentor' | 'closed' | 'unpublished' | 'no_attempts';

export interface HandInQuestion {
  deadline: string;
  /** When the Task was published; null while it is a draft or was taken down. */
  publishedAt: string | null;
  /** The Learner is a Mentor of the Task's Session. */
  mentored: boolean;
  /** Attempts they have made so far. */
  attempts: number;
  now: number;
}

export function handIn({ deadline, publishedAt, mentored, attempts, now }: HandInQuestion): HandIn {
  if (mentored) return 'mentor';
  const phase = taskPhase(deadline, now);
  if (phase === 'closed') return 'closed';
  if (publishedAt === null || Date.parse(publishedAt) > now) return 'unpublished';
  if (attempts >= MAX_ATTEMPTS) return 'no_attempts';
  return phase;
}

export function takesWork(state: HandIn): state is 'open' | 'late' {
  return state === 'open' || state === 'late';
}

/** A Mentor's word on an attempt that is no longer the latest. */
export interface EarlierWord {
  /** Which attempt it was: 1 for the first. */
  attempt: number;
  /** The score they set, or null when they only wrote a note. */
  score: number | null;
}

/**
 * The latest attempt is the one that counts, so a Mentor's score on an older
 * one counts for nothing once the Learner submits again. That must never be
 * silent: when the latest attempt has no word from a Mentor and an earlier
 * one does, this is the most recent of them, for the latest attempt's card
 * (and for the Mentor, who is asked to look again). Null otherwise.
 */
export function earlierMentorWord(attempts: readonly AttemptSummary[]): EarlierWord | null {
  const ordered = [...attempts].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  const latest = ordered[ordered.length - 1];
  if (!latest || latest.overridden) return null;
  for (let index = ordered.length - 2; index >= 0; index -= 1) {
    if (ordered[index].overridden) return { attempt: index + 1, score: ordered[index].overrideScore };
  }
  return null;
}
