/**
 * One test per decision the first review asked for (issue #1). Each is named
 * by its number there, and fails on the code as it was before the fix.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { mockFeedback } from '../../content/tasks.ts';
import { formatRelative } from './deadlines.ts';
import { EvaluatorError } from './evaluator-error.ts';
import { mockEvaluate } from './evaluator-mock.ts';
import { readFeedback } from './feedback.ts';
import { fill } from './fill.ts';
import { board, type BoardRow } from './leaderboard.ts';
import {
  awaitsMentor,
  earlierMentorWord,
  handIn,
  learnerSummary,
  standingScore,
  summarise,
  takesWork,
  type AttemptSummary,
} from './learner.ts';
import { latestPerLearner, needsPerson, reviewRows, workState } from './mentor.ts';
import { MAX_POSTED_BODY_BYTES, MAX_READABLE_BODY_BYTES, postedSize } from './posted.ts';
import { MAX_ATTEMPTS, MAX_FILE_BYTES } from './rules.ts';
import { serviceKey } from './service-key.ts';
import type { EvaluationRow } from './types.ts';
import { afterLook, MAX_LOOKS, nextLookIn, watchStart } from './watch.ts';

const now = Date.parse('2026-11-20T12:00:00Z');
const inDays = (days: number) => new Date(now + days * 86_400_000).toISOString();

type Read = Pick<EvaluationRow, 'status' | 'ai_score' | 'override_score' | 'override_note' | 'flagged' | 'challenged_at'>;
const read = (over: Partial<Read> = {}): Read => ({
  status: 'done',
  ai_score: 60,
  override_score: null,
  override_note: null,
  flagged: false,
  challenged_at: null,
  ...over,
});
const attempt = (createdAt: string, over: Partial<Read> = {}): AttemptSummary => summarise(createdAt, read(over));

// ---------------------------------------------------------------------------
// Must fix
// ---------------------------------------------------------------------------

test('M1: the board holds other Learners’ points back while a total would be one Task’s score', () => {
  const row = (over: Partial<BoardRow>): BoardRow => ({ place: 1, name: 'A', points: null, tasks: null, average: null, is_viewer: false, ...over });

  // One Task scored: the database gives the order, and the viewer's own numbers only.
  const narrow = board([
    row({ place: 2, name: 'Tanvir', points: 41, tasks: 1, average: 41, is_viewer: true }),
    row({ place: 1, name: 'Ayesha' }),
  ]);
  assert.equal(narrow.showsPoints, false);
  assert.deepEqual(narrow.rows.map((r) => `${r.place} ${r.name}`), ['1 Ayesha', '2 Tanvir']);
  assert.equal(narrow.mine?.points, 41);
  assert.ok(narrow.rows.filter((r) => !r.is_viewer).every((r) => r.points === null && r.tasks === null && r.average === null));

  // Two or more: totals for everyone, still no Task count beside anyone else's.
  const wide = board([row({ place: 1, name: 'Ayesha', points: 152 }), row({ place: 2, name: 'Tanvir', points: 90, tasks: 1, average: 90, is_viewer: true })]);
  assert.equal(wide.showsPoints, true);
  assert.equal(wide.podium.length, 2);

  // Same points share a place, by name within it; nobody on the board is not an error.
  assert.deepEqual(
    board([row({ place: 2, name: 'Nusrat' }), row({ place: 1, name: 'Rafi' }), row({ place: 2, name: 'Dipa' })]).rows.map((r) => r.name),
    ['Rafi', 'Dipa', 'Nusrat'],
  );
  assert.deepEqual(board([]), { rows: [], podium: [], mine: null, showsPoints: true });
});

test('M2: the server’s key comes from its own variable, and from nowhere else', () => {
  // Before the fix a local address was enough: the key was built from a secret in the repository.
  assert.equal(serviceKey({ NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321' }), null);
  assert.equal(serviceKey({ NEXT_PUBLIC_SUPABASE_URL: 'http://localhost:54321', SUPABASE_SERVICE_ROLE_KEY: '   ' }), null);
  assert.equal(serviceKey({ SUPABASE_SERVICE_ROLE_KEY: ' a-key ' }), 'a-key');
});

test('M4: a posted body is sized from its header before a byte of it is read', () => {
  assert.equal(postedSize('2048'), 'ok');
  assert.equal(postedSize(String(MAX_POSTED_BODY_BYTES)), 'ok');
  // Too large to save, small enough to read for the text: the Learner keeps what they typed.
  assert.equal(postedSize(String(MAX_FILE_BYTES + 2 * 1024 * 1024)), 'too_large');
  assert.equal(postedSize(String(MAX_READABLE_BODY_BYTES)), 'too_large');
  // Beyond that, and anything that will not say how large it is, is refused unread.
  assert.equal(postedSize(String(MAX_READABLE_BODY_BYTES + 1)), 'unreadable');
  assert.equal(postedSize(String(5 * 1024 ** 3)), 'unreadable');
  for (const header of [null, '', 'lots', '-1', 'Infinity']) assert.equal(postedSize(header), 'unreadable', String(header));
});

test('M5: a Task its Mentor took down takes no work, even from a Learner who had submitted', () => {
  const open = { deadline: inDays(2), publishedAt: inDays(-5), mentored: false, attempts: 1, now };
  assert.equal(handIn(open), 'open');
  assert.equal(handIn({ ...open, deadline: inDays(-1) }), 'late');
  assert.ok(takesWork(handIn(open)) && takesWork('late'));

  // The bug: unpublished after a first attempt, and the form was still offered.
  assert.equal(handIn({ ...open, publishedAt: null }), 'unpublished');
  assert.equal(handIn({ ...open, publishedAt: inDays(1) }), 'unpublished');
  assert.equal(takesWork('unpublished'), false);

  assert.equal(handIn({ ...open, deadline: inDays(-4) }), 'closed');
  assert.equal(handIn({ ...open, deadline: inDays(-4), publishedAt: null }), 'closed');
  assert.equal(handIn({ ...open, attempts: MAX_ATTEMPTS }), 'no_attempts');
  assert.equal(handIn({ ...open, mentored: true }), 'mentor');
  for (const state of ['mentor', 'closed', 'unpublished', 'no_attempts'] as const) assert.equal(takesWork(state), false);
});

test('M6: a Mentor’s score on an older attempt is never silent', () => {
  // Attempt 2 was scored 91 by the Mentor; the Learner then sent attempt 3, which the AI gave 41.
  const attempts = [
    attempt(inDays(-3), { ai_score: 30 }),
    attempt(inDays(-2), { ai_score: 50, override_score: 91 }),
    attempt(inDays(-1), { ai_score: 41 }),
  ];
  assert.deepEqual(earlierMentorWord(attempts), { attempt: 2, score: 91 });
  // Whatever order they come in.
  assert.deepEqual(earlierMentorWord([...attempts].reverse()), { attempt: 2, score: 91 });
  // The latest is the one that counts, for the Learner's total as for the leaderboard.
  assert.equal(learnerSummary([{ deadline: inDays(1), attempts }], now).points, 41);

  // A note alone is a word too; and once the Mentor has spoken on the latest, there is nothing to say.
  assert.deepEqual(earlierMentorWord([attempt(inDays(-2), { override_note: 'Close.' }), attempt(inDays(-1))]), { attempt: 1, score: null });
  assert.equal(earlierMentorWord([...attempts, attempt(inDays(0), { override_score: 80 })]), null);
  assert.equal(earlierMentorWord([attempt(inDays(-1))]), null);
  assert.equal(earlierMentorWord([]), null);

  // The Mentor is asked to look again: it is in their "Need a person" list.
  const submission = (id: string, created_at: string, over: Partial<Read> = {}) => ({ id, member_id: 'm1', created_at, evaluation: read(over) as EvaluationRow });
  const work = latestPerLearner([
    submission('a', inDays(-2), { override_score: 91 }),
    submission('b', inDays(-1), { ai_score: 41 }),
  ]);
  assert.equal(work[0].earlierWord, true);
  assert.equal(workState(work[0]), 'resubmitted');
  assert.ok(needsPerson('resubmitted'));
  assert.equal(reviewRows([submission('a', inDays(-2), { override_score: 91 }), submission('b', inDays(-1))], [], inDays(1))[0].state, 'resubmitted');
  // Scored on the latest attempt: nothing more to do.
  const settled = latestPerLearner([submission('a', inDays(-2)), submission('b', inDays(-1), { override_score: 70 })]);
  assert.equal(settled[0].earlierWord, false);
  assert.equal(workState(settled[0]), 'changed');
});

// ---------------------------------------------------------------------------
// Evaluator and experience
// ---------------------------------------------------------------------------

const task = { title: 'A to-do list', instructions: 'Build one.', gradingCriteria: 'Adds and removes items: 60. Survives a reload: 40.' };
const pdf = { name: 'submission.pdf', mediaType: 'application/pdf', bytes: new Uint8Array(30_000).fill(7) };

test('E1: the mock does not mark a file it cannot open', () => {
  // A PDF and nothing else: it read nothing, so it says so and leaves it to a person.
  assert.throws(
    () => mockEvaluate({ task, submission: { text: null, file: pdf } }),
    (error) => error instanceof EvaluatorError && error.reason === 'unreadable',
  );
  // A PDF beside real text: the text is marked, and the feedback says the file was left out.
  const text = 'My list adds items with a form and removes them with a button. Items are saved to localStorage so they survive a reload.';
  const withFile = mockEvaluate({ task, submission: { text, file: pdf } });
  assert.ok(readFeedback(withFile.feedback).nextStep.startsWith(mockFeedback.fileNotRead));
  // The file's size earns nothing: the same text scores the same with or without it.
  const alone = mockEvaluate({ task, submission: { text, file: null } });
  assert.ok(Math.abs(withFile.score - alone.score) <= 15, `${withFile.score} vs ${alone.score}`);
  assert.ok(!readFeedback(alone.feedback).nextStep.includes(mockFeedback.fileNotRead));
});

test('E3: a retry ten seconds away is not called a minute', () => {
  assert.equal(formatRelative(now + 10_000, now), 'in 10 seconds');
  assert.equal(formatRelative(now + 30_000, now), 'in 30 seconds');
  assert.equal(formatRelative(now + 2 * 60_000, now), 'in 2 minutes');
});

test('E5: a score the AI doubts counts for nothing until a Mentor has looked', () => {
  assert.equal(standingScore(read({ ai_score: 21, flagged: true })), null);
  assert.equal(awaitsMentor(read({ ai_score: 21, flagged: true })), true);
  // A Mentor confirms it with a note, or changes it with a score.
  assert.equal(standingScore(read({ ai_score: 21, flagged: true, override_note: 'It is fair.' })), 21);
  assert.equal(standingScore(read({ ai_score: 21, flagged: true, override_score: 5 })), 5);
  assert.equal(awaitsMentor(read({ ai_score: 21, flagged: true, override_note: 'It is fair.' })), false);
  // Everything else is as it was.
  assert.equal(standingScore(read({ ai_score: 60 })), 60);
  assert.equal(standingScore(read({ status: 'pending', ai_score: null })), null);
  assert.equal(standingScore(read({ status: 'failed', ai_score: null, override_score: 55 })), 55);
  assert.equal(standingScore(null), null);
  assert.equal(awaitsMentor(read({ status: 'pending', ai_score: null })), false);

  const tasks = [
    { deadline: inDays(1), attempts: [attempt(inDays(-1), { ai_score: 21, flagged: true })] },
    { deadline: inDays(1), attempts: [attempt(inDays(-1), { ai_score: 70 })] },
  ];
  assert.equal(learnerSummary(tasks, now).points, 70);
});

test('E9: the page keeps looking until the Evaluation is read, even after a look fails', () => {
  assert.equal(nextLookIn(watchStart, 2500), 2500);

  // The bug: one look that did not reach the server (it had restarted) ended the watch for good.
  let watch = afterLook(watchStart, false);
  assert.deepEqual(watch, { looks: 1, failures: 1 });
  assert.equal(nextLookIn(watch, 2500), 5000);
  watch = afterLook(watch, false);
  assert.equal(nextLookIn(watch, 2500), 10_000);
  // The next look that works puts it back on the server's pace.
  watch = afterLook(watch, true);
  assert.deepEqual(watch, { looks: 3, failures: 0 });
  assert.equal(nextLookIn(watch, 2500), 2500);

  // It backs off, but never further than a minute.
  let failing = watchStart;
  for (let i = 0; i < 12; i += 1) failing = afterLook(failing, false);
  assert.equal(nextLookIn(failing, 11_000), 60_000);

  // It does stop on its own in the end, and tells the page so (null), so the page can say it.
  let long = watchStart;
  for (let i = 0; i < MAX_LOOKS - 1; i += 1) long = afterLook(long, true);
  assert.equal(nextLookIn(long, 2500), 2500);
  assert.equal(nextLookIn(afterLook(long, true), 2500), null);
});

// ---------------------------------------------------------------------------
// Fit
// ---------------------------------------------------------------------------

test('F8: the task platform fills its own copy', () => {
  assert.equal(fill('Due {when} ({relative}).', { when: 'Fri', relative: 'in 2 days' }), 'Due Fri (in 2 days).');
  // A missing value shows, rather than vanishing.
  assert.equal(fill('{n} of {max}', { n: '1' }), '1 of {max}');
  assert.equal(fill('No placeholders.', {}), 'No placeholders.');
});
