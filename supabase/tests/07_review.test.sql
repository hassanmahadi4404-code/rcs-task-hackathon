-- Issue #1. M3: who marked a Submission is not the Learner's to read.
-- M4: a draft of what a Learner typed is theirs alone, and ends when the work is saved.
begin;
create extension if not exists pgtap with schema extensions;
select plan(16);

create schema tests;
create function tests.claims(p_email text) returns text
language sql security definer set search_path = ''
as $$
  select json_build_object('sub', id, 'email', email, 'role', 'authenticated')::text
  from auth.users where email = p_email
$$;
create function tests.task(p_title text) returns uuid
language sql security definer set search_path = ''
as $$ select id from public.tasks where title = p_title $$;
create function tests.member(p_email text) returns uuid
language sql security definer set search_path = ''
as $$ select id from public.members where email = p_email $$;
-- A person's one Submission to the seed's finished Task.
create function tests.work(p_email text) returns uuid
language sql security definer set search_path = ''
as $$
  select s.id from public.submissions s
  where s.member_id = (select id from public.members where email = p_email)
    and s.task_id = (select id from public.tasks where title = 'A personal profile page')
$$;
-- As the server (no signed-in person).
create function tests.hand_in(p_email text, p_task text, p_body text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform set_config('request.jwt.claims', '', true);
  insert into public.submissions (task_id, member_id, body, created_at)
  select t.id, m.id, p_body, now() + interval '1 second'
  from public.tasks t, public.members m where t.title = p_task and m.email = p_email;
end
$$;
create function tests.drafts() returns bigint
language sql security definer set search_path = ''
as $$ select count(*) from public.submission_drafts $$;
grant usage on schema tests to anon, authenticated;
grant execute on all functions in schema tests to anon, authenticated;

-- M3 ---------------------------------------------------------------------------

-- An Officer marks learner2's work, so there is an email to protect.
select set_config('request.jwt.claims', tests.claims('super@kit.test'), true);
set local role authenticated;
select lives_ok(
  $$select public.set_evaluation_override(tests.work('learner2@kit.test'), 90, 'Better than the AI thought.')$$,
  'Officer: marks a Submission'
);
select is(
  public.evaluation_overridden_by(tests.work('learner2@kit.test')), 'super@kit.test',
  'Officer: is told who marked it'
);
reset role;

select set_config('request.jwt.claims', tests.claims('learner2@kit.test'), true);
set local role authenticated;
select results_eq(
  'select override_score, override_note from public.evaluations',
  $$values (90, 'Better than the AI thought.')$$,
  'Learner: reads the score and the note on their own work'
);
select throws_ok(
  'select overridden_by from public.evaluations', '42501', null,
  'M3: a Learner cannot ask for the column that holds the Mentor''s email'
);
select throws_ok(
  'select * from public.evaluations', '42501', null,
  'M3: asking for every column is refused, not answered with the email in it'
);
select is(
  public.evaluation_overridden_by(tests.work('learner2@kit.test')), null::text,
  'M3: a Learner''s read of who marked their own work returns no email'
);
reset role;

select set_config('request.jwt.claims', tests.claims('mentor@kit.test'), true);
set local role authenticated;
select is(
  public.evaluation_overridden_by(tests.work('learner2@kit.test')), 'super@kit.test',
  'Mentor of the Session: is told who marked it'
);
reset role;
select set_config('request.jwt.claims', tests.claims('mentor-member@kit.test'), true);
set local role authenticated;
select is(
  public.evaluation_overridden_by(tests.work('learner2@kit.test')), null::text,
  'Mentor of another Session: is not'
);
reset role;

-- M4: drafts -------------------------------------------------------------------

select set_config('request.jwt.claims', tests.claims('learner1@kit.test'), true);
set local role authenticated;
select lives_ok(
  $$insert into public.submission_drafts (member_id, task_id, body)
    values (tests.member('learner1@kit.test'), tests.task('A to-do list'), 'Half an answer.')$$,
  'Learner: keeps a draft of their own'
);
select is((select body from public.submission_drafts), 'Half an answer.', 'Learner: reads it back');
select throws_ok(
  $$insert into public.submission_drafts (member_id, task_id, body)
    values (tests.member('learner2@kit.test'), tests.task('A to-do list'), 'Not mine.')$$,
  '42501', null,
  'Learner: cannot write a draft in someone else''s name'
);
reset role;

select set_config('request.jwt.claims', tests.claims('learner2@kit.test'), true);
set local role authenticated;
select is_empty('select 1 from public.submission_drafts', 'another Learner: cannot read it');
reset role;
select set_config('request.jwt.claims', tests.claims('mentor@kit.test'), true);
set local role authenticated;
select is_empty('select 1 from public.submission_drafts', 'the Session''s Mentor: cannot read it; a draft is not a Submission');
reset role;
select set_config('request.jwt.claims', tests.claims('super@kit.test'), true);
set local role authenticated;
select is_empty('select 1 from public.submission_drafts', 'an Officer: cannot read it');
reset role;
set local role anon;
select throws_ok('select 1 from public.submission_drafts', '42501', null, 'signed out: cannot ask');
reset role;

-- Saving the work ends the draft.
select tests.hand_in('learner1@kit.test', 'A to-do list', 'The whole answer.');
select is(tests.drafts(), 0::bigint, 'handing the work in throws the draft away');

select * from finish();
rollback;
