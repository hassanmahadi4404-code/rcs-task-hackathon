-- The leaderboard: a place and a name for the people who are part of this,
-- nothing for anyone else, never a way to read another Learner's work, and
-- never a way to read what they scored on one Task (issue #1: M1, M6, E5, F7).
begin;
create extension if not exists pgtap with schema extensions;
select plan(22);

create schema tests;
create function tests.claims(p_email text) returns text
language sql security definer set search_path = ''
as $$
  select json_build_object('sub', id, 'email', email, 'role', 'authenticated')::text
  from auth.users where email = p_email
$$;
create function tests.track(p_name text) returns uuid
language sql security definer set search_path = ''
as $$ select id from public.tracks where name = p_name $$;
-- A person's Submissions to a Task, oldest first; `p_nth` picks one.
create function tests.attempt(p_email text, p_task text, p_nth integer) returns uuid
language sql security definer set search_path = ''
as $$
  select s.id from public.submissions s
  where s.member_id = (select id from public.members where email = p_email)
    and s.task_id = (select id from public.tasks where title = p_task)
  order by s.created_at, s.id offset p_nth - 1 limit 1
$$;
-- Hand in for a Learner, a moment after the last one, so the order is certain.
-- As the server (no signed-in person), which is the only way to choose the time.
create function tests.hand_in(p_email text, p_task text, p_body text, p_seconds integer) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform set_config('request.jwt.claims', '', true);
  insert into public.submissions (task_id, member_id, body, created_at)
  select t.id, m.id, p_body, now() + make_interval(secs => p_seconds)
  from public.tasks t, public.members m where t.title = p_task and m.email = p_email;
end
$$;
-- What the server does when the AI has read a Submission.
create function tests.ai_read(p_submission uuid, p_score integer, p_flagged boolean) returns void
language sql security definer set search_path = ''
as $$
  update public.evaluations
  set status = 'done', ai_score = p_score, ai_feedback = 'Read.', model = 'mock', flagged = p_flagged
  where submission_id = p_submission
$$;
grant usage on schema tests to anon, authenticated;
grant execute on all functions in schema tests to anon, authenticated;

-- The seed: learner1 scored 82 and learner2 41, both on "A personal profile page".

-- Not part of this: nothing.
set local role anon;
select throws_ok('select * from public.leaderboard()', '42501', null, 'signed out: cannot ask');
reset role;
select set_config('request.jwt.claims', tests.claims('outsider@kit.test'), true);
set local role authenticated;
select is_empty('select * from public.leaderboard()', 'outsider: an empty leaderboard');
select is_empty('select * from public.leaderboard_tracks()', 'outsider: no Tracks either');
select throws_ok('select * from public.standing_scores()', '42501', null, 'nobody signed in may ask for every score');
reset role;

-- M1. Every score in view is from one Task, so a total would be that Task's
-- score: a Learner gets everyone's place and name, and only their own points.
select set_config('request.jwt.claims', tests.claims('learner2@kit.test'), true);
set local role authenticated;
select results_eq(
  'select place, name, points, tasks, average, is_viewer from public.leaderboard()',
  $$values (1, 'Ayesha Rahman', null::integer, null::integer, null::integer, false),
           (2, 'Tanvir Hasan', 41, 1, 41, true)$$,
  'M1: one Task scored: the order, and nobody''s points but your own'
);
select is_empty(
  'select 1 from public.leaderboard() where not is_viewer and coalesce(points, tasks, average) is not null',
  'M1: a one-Task Learner''s score cannot be read by someone else'
);
select is_empty(
  $$select * from public.leaderboard(tests.track('CP'))$$,
  'Learner: a Track nobody has scored in is empty'
);
select results_eq(
  'select * from public.leaderboard_tracks()',
  $$select tests.track('Web')$$,
  'F7: only a Track somebody has a score in is offered'
);
select is((select count(*) from public.submissions), 1::bigint, 'Learner: still reads only their own Submission');
select is((select count(*) from public.evaluations), 1::bigint, 'Learner: still reads only their own Evaluation');
select is_empty('select 1 from public.members', 'Learner: still cannot read the Member list');
reset role;

-- A Mentor who is not a Member: the same order, no row of their own, no points.
select set_config('request.jwt.claims', tests.claims('mentor@kit.test'), true);
set local role authenticated;
select is(
  (select count(*) from public.leaderboard() where not is_viewer and points is null), 2::bigint,
  'Mentor: sees the leaderboard, and no single-Task score in it'
);
reset role;

-- A Mentor's score stands over the AI's.
select set_config('request.jwt.claims', tests.claims('super@kit.test'), true);
set local role authenticated;
select lives_ok(
  $$select public.set_evaluation_override(tests.attempt('learner2@kit.test', 'A personal profile page', 1), 90, null)$$,
  'Officer: overrides a score'
);
select results_eq(
  'select place, name from public.leaderboard()',
  $$values (1, 'Tanvir Hasan'), (2, 'Ayesha Rahman')$$,
  'the override is what counts'
);
reset role;

-- An attempt nobody has scored counts for nothing yet.
select tests.hand_in('learner1@kit.test', 'A to-do list', 'Not read yet.', 1);
select set_config('request.jwt.claims', tests.claims('learner1@kit.test'), true);
set local role authenticated;
select results_eq(
  'select place, name, points, tasks from public.leaderboard()',
  $$values (1, 'Tanvir Hasan', null::integer, null::integer), (2, 'Ayesha Rahman', 82, 1)$$,
  'a waiting attempt at another Task adds nothing until it is scored'
);
reset role;

-- A second Task has a score: totals are shown, because a total no longer names
-- a Task. How many Tasks it is made of is still only on the viewer's own row.
select tests.ai_read(tests.attempt('learner1@kit.test', 'A to-do list', 1), 70, false);
select set_config('request.jwt.claims', tests.claims('learner2@kit.test'), true);
set local role authenticated;
select results_eq(
  'select place, name, points, tasks, average, is_viewer from public.leaderboard()',
  $$values (1, 'Ayesha Rahman', 152, null::integer, null::integer, false),
           (2, 'Tanvir Hasan', 90, 1, 90, true)$$,
  'M1: two Tasks scored: totals for all, Task counts and averages only on your own row'
);
reset role;

-- E5. A score the AI doubts waits for a person.
select tests.ai_read(tests.attempt('learner1@kit.test', 'A to-do list', 1), 70, true);
select set_config('request.jwt.claims', tests.claims('learner1@kit.test'), true);
set local role authenticated;
select results_eq(
  'select place, name, points, tasks from public.leaderboard()',
  $$values (1, 'Tanvir Hasan', null::integer, null::integer), (2, 'Ayesha Rahman', 82, 1)$$,
  'E5: a flagged score adds nothing until a Mentor has looked'
);
reset role;
select set_config('request.jwt.claims', tests.claims('mentor@kit.test'), true);
set local role authenticated;
select lives_ok(
  $$select public.set_evaluation_override(tests.attempt('learner1@kit.test', 'A to-do list', 1), null, 'I read it. The score is fair.')$$,
  'Mentor: a note alone confirms the AI''s score'
);
reset role;
select set_config('request.jwt.claims', tests.claims('learner1@kit.test'), true);
set local role authenticated;
select results_eq(
  'select place, name, points, tasks from public.leaderboard()',
  $$values (1, 'Ayesha Rahman', 152, 2), (2, 'Tanvir Hasan', 90, null::integer)$$,
  'E5: once a Mentor has had their say, it counts'
);
reset role;

-- M6. The latest attempt is the one that counts: a Mentor cannot score an
-- older one, and what they said about an older one does not count for a newer.
select tests.hand_in('learner1@kit.test', 'A to-do list', 'A second attempt.', 2);
select set_config('request.jwt.claims', tests.claims('mentor@kit.test'), true);
set local role authenticated;
select throws_ok(
  $$select public.set_evaluation_override(tests.attempt('learner1@kit.test', 'A to-do list', 1), 95, null)$$,
  'P0001', 'not_latest',
  'M6: a Mentor cannot score an attempt that is no longer the latest'
);
select lives_ok(
  $$select public.set_evaluation_override(tests.attempt('learner1@kit.test', 'A to-do list', 2), 95, null)$$,
  'M6: they score the latest one'
);
reset role;
select set_config('request.jwt.claims', tests.claims('learner2@kit.test'), true);
set local role authenticated;
select results_eq(
  'select place, name, points from public.leaderboard()',
  $$values (1, 'Ayesha Rahman', 177), (2, 'Tanvir Hasan', 90)$$,
  'M6: the leaderboard counts the Mentor''s score on the latest attempt'
);
reset role;

select * from finish();
rollback;
