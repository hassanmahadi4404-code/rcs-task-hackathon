-- Task platform: what the first review asked for (issue #1).
--
--   M1  the leaderboard gave away single-Task scores;
--   M3  a Learner could read the email of the Mentor who marked them;
--   M4  a draft, so a form posted without JavaScript keeps what was typed;
--   M6  a Mentor's score could sit on an attempt that no longer counts;
--   E5  a score the AI doubts counted before a person had looked;
--   F7  the leaderboard listed Tracks nobody has a score in.

-- M3: who marked it is the Mentor's to know ----------------------------------
-- `overridden_by` is an email. Row security cannot hide one column of a row a
-- Learner may read, so the column itself is taken away from signed-in people;
-- Mentors and Officers are given it back through a function that checks them.

revoke select on table public.evaluations from anon, authenticated;
grant select (
  submission_id, status, ai_score, ai_feedback, model, override_score, override_note, overridden_at, updated_at,
  attempts, next_attempt_at, locked_until, failure_reason, flagged, challenged_at, challenge_note
) on table public.evaluations to authenticated;

-- Null for the Learner whose work it is, and for anyone else who is not a
-- Mentor of the Session or an Officer.
create function public.evaluation_overridden_by(p_submission uuid) returns text
language sql stable security definer set search_path = ''
as $$
  select e.overridden_by
  from public.evaluations e
  join public.submissions s on s.id = e.submission_id
  where e.submission_id = p_submission and public.can_read_task(s.task_id)
$$;

-- M6: a Mentor has their say on the attempt that counts ------------------------
-- The latest attempt is the one that counts. A score set on an older one would
-- be shown to nobody and counted nowhere, so it is refused, by name.

create or replace function public.set_evaluation_override(p_submission uuid, p_score integer, p_note text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_note text := nullif(btrim(p_note), '');
begin
  -- The same refusal for "not yours" and "does not exist".
  if not coalesce(public.can_edit_session(public.submission_session(p_submission)), false) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if exists (
    select 1
    from public.submissions s
    join public.submissions newer on newer.task_id = s.task_id and newer.member_id = s.member_id
    where s.id = p_submission and (newer.created_at, newer.id) > (s.created_at, s.id)
  ) then
    raise exception 'not_latest';
  end if;
  if p_score is null and v_note is null then
    raise exception 'override_empty';
  end if;
  if p_score is not null and p_score not between 0 and 100 then
    raise exception 'score_out_of_range';
  end if;
  if char_length(v_note) > 2000 then
    raise exception 'note_too_long';
  end if;

  update public.evaluations
  set override_score = p_score,
      override_note = v_note,
      overridden_by = lower(auth.jwt() ->> 'email'),
      overridden_at = now()
  where submission_id = p_submission;
end
$$;

-- M1, E5: the score that stands -------------------------------------------------
-- One row per Learner and Task: the score of their latest attempt. A Mentor's
-- score stands over the AI's. The AI's counts once it has finished, unless it
-- doubted the work (`flagged`): then it waits until a Mentor has had their say,
-- a score or a note. An attempt with no score that stands yet has no row.
-- `lib/tasks/learner.ts` makes the same decision for a Learner's own page.

create function public.standing_scores(p_track uuid default null)
returns table (member_id uuid, task_id uuid, track_id uuid, score integer)
language sql stable security definer set search_path = ''
as $$
  select l.member_id, l.task_id, l.track_id, l.score
  from (
    select distinct on (s.member_id, s.task_id)
      s.member_id,
      s.task_id,
      n.track_id,
      coalesce(
        e.override_score,
        case when e.status = 'done' and (not e.flagged or e.override_note is not null) then e.ai_score end
      ) as score
    from public.submissions s
    join public.evaluations e on e.submission_id = s.id
    join public.tasks t on t.id = s.task_id
    join public.sessions n on n.id = t.session_id
    where p_track is null or n.track_id = p_track
    order by s.member_id, s.task_id, s.created_at desc, s.id desc
  ) l
  where l.score is not null
$$;

-- The leaderboard: a place and a name for every Learner with a score, and
-- their points. It never says how many Tasks a total is made of, except to the
-- Learner whose total it is: "1 Task" beside a total is that Task's score.
-- And while every score in view comes from one Task, each total *is* a score
-- for that Task, so only the order is given, and each viewer their own points.
drop function public.leaderboard(uuid);

create function public.leaderboard(p_track uuid default null)
returns table (place integer, name text, points integer, tasks integer, average integer, is_viewer boolean)
language sql stable security definer set search_path = ''
as $$
  with scores as (
    select * from public.standing_scores(p_track)
  ), totals as (
    select
      sc.member_id,
      sum(sc.score)::integer as points,
      count(*)::integer as tasks,
      round(avg(sc.score))::integer as average
    from scores sc
    group by sc.member_id
  ), board as (
    select count(distinct sc.task_id) >= 2 as shows_points from scores sc
  )
  select
    rank() over (order by t.points desc)::integer,
    m.name,
    case when b.shows_points or v.is_viewer then t.points end,
    case when v.is_viewer then t.tasks end,
    case when v.is_viewer then t.average end,
    v.is_viewer
  from totals t
  join public.members m on m.id = t.member_id
  cross join board b
  cross join lateral (select coalesce(m.id = public.viewer_member_id(), false) as is_viewer) v
  where public.can_see_leaderboard()
  order by 1, m.name
$$;

-- F7: the Tracks somebody has a score in, for the leaderboard's filter.
create function public.leaderboard_tracks() returns setof uuid
language sql stable security definer set search_path = ''
as $$
  select distinct sc.track_id
  from public.standing_scores(null) sc
  where public.can_see_leaderboard()
$$;

-- M4: what a Learner typed, kept across a refusal -------------------------------
-- A form posted without JavaScript is answered with a redirect, so the page
-- that comes back has nothing of what was typed unless the server kept it.
-- One draft per Learner and Task, theirs alone, gone once the work is saved.

create table public.submission_drafts (
  member_id uuid not null references public.members on delete cascade,
  task_id uuid not null references public.tasks on delete cascade,
  body text not null check (char_length(body) <= 100000),
  updated_at timestamptz not null default now(),
  primary key (member_id, task_id)
);
alter table public.submission_drafts enable row level security;

create policy "A Learner reads their own draft"
on public.submission_drafts for select to authenticated
using (member_id = public.viewer_member_id());

create policy "A Learner keeps a draft of their own"
on public.submission_drafts for insert to authenticated
with check (member_id = public.viewer_member_id());

create policy "A Learner rewrites their own draft"
on public.submission_drafts for update to authenticated
using (member_id = public.viewer_member_id())
with check (member_id = public.viewer_member_id());

create policy "A Learner throws their own draft away"
on public.submission_drafts for delete to authenticated
using (member_id = public.viewer_member_id());

revoke all on table public.submission_drafts from anon;

-- Saving the work ends the draft. Everything else here is as it was
-- (20261116000000_evaluation_queue.sql).
create or replace function public.submissions_after_insert() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.evaluations (submission_id) values (new.id)
  on conflict (submission_id) do nothing;

  update public.evaluations e
  set status = 'failed', failure_reason = 'superseded', locked_until = null
  from public.submissions s
  where s.id = e.submission_id
    and s.task_id = new.task_id
    and s.member_id = new.member_id
    and s.id <> new.id
    and s.created_at <= new.created_at
    and e.status = 'pending'
    and (e.locked_until is null or e.locked_until < now());

  delete from public.submission_drafts d
  where d.member_id = new.member_id and d.task_id = new.task_id;

  return null;
end
$$;

-- Who may call what ----------------------------------------------------------------

revoke execute on function
  public.evaluation_overridden_by(uuid),
  public.standing_scores(uuid),
  public.leaderboard(uuid),
  public.leaderboard_tracks()
from public, anon;

-- `standing_scores` has every Learner's score at every Task: for the two
-- functions above only, never for a signed-in person.
revoke execute on function public.standing_scores(uuid) from authenticated;

grant execute on function
  public.evaluation_overridden_by(uuid),
  public.leaderboard(uuid),
  public.leaderboard_tracks()
to authenticated, service_role;
grant execute on function public.standing_scores(uuid) to service_role;

-- P7: when the Mentors' say over a Task's Session ends, so a Learner's page can
-- name the day. For anyone who is part of this; a date gives nothing away.
create function public.task_mentor_window(p_task uuid) returns timestamptz
language sql stable security definer set search_path = ''
as $$
  select public.session_edit_until(t.session_id)
  from public.tasks t
  where t.id = p_task and public.can_see_leaderboard()
$$;

revoke execute on function public.task_mentor_window(uuid) from public, anon;
grant execute on function public.task_mentor_window(uuid) to authenticated, service_role;
