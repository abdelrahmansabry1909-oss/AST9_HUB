-- Access follows the client's current coach. One RESTRICTIVE policy per table: the old coach
-- loses access on transfer without rewriting who authored any record.
begin;
set local lock_timeout = '3s';

drop policy if exists athlete_profiles_follows_coach on public.athlete_profiles;
create policy athlete_profiles_follows_coach on public.athlete_profiles as restrictive for all to authenticated
  using (
    athlete_profiles.client_id = (select auth.uid())
    or public.is_admin()
    or exists (select 1 from public.profiles p where p.id = athlete_profiles.client_id and p.assigned_coach = (select auth.uid())))
  with check (
    athlete_profiles.client_id = (select auth.uid())
    or public.is_admin()
    or exists (select 1 from public.profiles p where p.id = athlete_profiles.client_id and p.assigned_coach = (select auth.uid())));

drop policy if exists athlete_assessments_follows_coach on public.athlete_assessments;
create policy athlete_assessments_follows_coach on public.athlete_assessments as restrictive for all to authenticated
  using (
    athlete_assessments.client_id = (select auth.uid())
    or public.is_admin()
    or exists (select 1 from public.profiles p where p.id = athlete_assessments.client_id and p.assigned_coach = (select auth.uid())))
  with check (
    athlete_assessments.client_id = (select auth.uid())
    or public.is_admin()
    or exists (select 1 from public.profiles p where p.id = athlete_assessments.client_id and p.assigned_coach = (select auth.uid())));

drop policy if exists athlete_test_results_follows_coach on public.athlete_test_results;
create policy athlete_test_results_follows_coach on public.athlete_test_results as restrictive for all to authenticated
  using (
    athlete_test_results.client_id = (select auth.uid())
    or public.is_admin()
    or exists (select 1 from public.profiles p where p.id = athlete_test_results.client_id and p.assigned_coach = (select auth.uid())))
  with check (
    athlete_test_results.client_id = (select auth.uid())
    or public.is_admin()
    or exists (select 1 from public.profiles p where p.id = athlete_test_results.client_id and p.assigned_coach = (select auth.uid())));

drop policy if exists athletic_movement_observations_follows_coach on public.athletic_movement_observations;
create policy athletic_movement_observations_follows_coach on public.athletic_movement_observations as restrictive for all to authenticated
  using (
    athletic_movement_observations.client_id = (select auth.uid())
    or public.is_admin()
    or exists (select 1 from public.profiles p where p.id = athletic_movement_observations.client_id and p.assigned_coach = (select auth.uid())))
  with check (
    athletic_movement_observations.client_id = (select auth.uid())
    or public.is_admin()
    or exists (select 1 from public.profiles p where p.id = athletic_movement_observations.client_id and p.assigned_coach = (select auth.uid())));

drop policy if exists workout_sessions_follows_coach on public.workout_sessions;
create policy workout_sessions_follows_coach on public.workout_sessions as restrictive for all to authenticated
  using (
    workout_sessions.client_id = (select auth.uid())
    or public.is_admin()
    or exists (select 1 from public.profiles p where p.id = workout_sessions.client_id and p.assigned_coach = (select auth.uid())))
  with check (
    workout_sessions.client_id = (select auth.uid())
    or public.is_admin()
    or exists (select 1 from public.profiles p where p.id = workout_sessions.client_id and p.assigned_coach = (select auth.uid())));

drop policy if exists client_program_versions_follows_coach on public.client_program_versions;
create policy client_program_versions_follows_coach on public.client_program_versions as restrictive for all to authenticated
  using (
    client_program_versions.client_id = (select auth.uid())
    or public.is_admin()
    or exists (select 1 from public.profiles p where p.id = client_program_versions.client_id and p.assigned_coach = (select auth.uid())))
  with check (
    client_program_versions.client_id = (select auth.uid())
    or public.is_admin()
    or exists (select 1 from public.profiles p where p.id = client_program_versions.client_id and p.assigned_coach = (select auth.uid())));

drop policy if exists client_program_revisions_follows_coach on public.client_program_revisions;
create policy client_program_revisions_follows_coach on public.client_program_revisions as restrictive for all to authenticated
  using (
    client_program_revisions.client_id = (select auth.uid())
    or public.is_admin()
    or exists (select 1 from public.profiles p where p.id = client_program_revisions.client_id and p.assigned_coach = (select auth.uid())))
  with check (
    client_program_revisions.client_id = (select auth.uid())
    or public.is_admin()
    or exists (select 1 from public.profiles p where p.id = client_program_revisions.client_id and p.assigned_coach = (select auth.uid())));

drop policy if exists exercise_alternative_requests_follows_coach on public.exercise_alternative_requests;
create policy exercise_alternative_requests_follows_coach on public.exercise_alternative_requests as restrictive for all to authenticated
  using (
    exercise_alternative_requests.client_id = (select auth.uid())
    or public.is_admin()
    or exists (select 1 from public.profiles p where p.id = exercise_alternative_requests.client_id and p.assigned_coach = (select auth.uid())))
  with check (
    exercise_alternative_requests.client_id = (select auth.uid())
    or public.is_admin()
    or exists (select 1 from public.profiles p where p.id = exercise_alternative_requests.client_id and p.assigned_coach = (select auth.uid())));

drop policy if exists appointments_follows_coach on public.appointments;
create policy appointments_follows_coach on public.appointments as restrictive for all to authenticated
  using (
    appointments.client_id = (select auth.uid())
    or public.is_admin()
    or exists (select 1 from public.profiles p where p.id = appointments.client_id and p.assigned_coach = (select auth.uid())))
  with check (
    appointments.client_id = (select auth.uid())
    or public.is_admin()
    or exists (select 1 from public.profiles p where p.id = appointments.client_id and p.assigned_coach = (select auth.uid())));

drop policy if exists programs_follows_coach on public.programs;
create policy programs_follows_coach on public.programs as restrictive for all to authenticated
  using (
    programs.client_id = (select auth.uid())
    or public.is_admin()
    or exists (select 1 from public.profiles p where p.id = programs.client_id and p.assigned_coach = (select auth.uid())))
  with check (
    programs.client_id = (select auth.uid())
    or public.is_admin()
    or exists (select 1 from public.profiles p where p.id = programs.client_id and p.assigned_coach = (select auth.uid())));

drop policy if exists workout_logs_follows_coach on public.workout_logs;
create policy workout_logs_follows_coach on public.workout_logs as restrictive for all to authenticated
  using (
    workout_logs.client_id = (select auth.uid())
    or public.is_admin()
    or exists (select 1 from public.profiles p where p.id = workout_logs.client_id and p.assigned_coach = (select auth.uid())))
  with check (
    workout_logs.client_id = (select auth.uid())
    or public.is_admin()
    or exists (select 1 from public.profiles p where p.id = workout_logs.client_id and p.assigned_coach = (select auth.uid())));

drop policy if exists sessions_follows_coach on public.sessions;
create policy sessions_follows_coach on public.sessions as restrictive for all to authenticated
  using (
    sessions.client_id is null
    or sessions.client_id = (select auth.uid())
    or public.is_admin()
    or exists (select 1 from public.profiles p where p.id = sessions.client_id and p.assigned_coach = (select auth.uid())))
  with check (
    sessions.client_id is null
    or sessions.client_id = (select auth.uid())
    or public.is_admin()
    or exists (select 1 from public.profiles p where p.id = sessions.client_id and p.assigned_coach = (select auth.uid())));

-- Child tables: visible only when the parent row is visible.
drop policy if exists workout_exercise_logs_follows_coach on public.workout_exercise_logs;
create policy workout_exercise_logs_follows_coach on public.workout_exercise_logs as restrictive for all to authenticated
  using (exists (select 1 from public.workout_sessions s where s.id = workout_exercise_logs.session_id));
drop policy if exists program_exercises_follows_coach on public.program_exercises;
create policy program_exercises_follows_coach on public.program_exercises as restrictive for all to authenticated
  using (exists (select 1 from public.programs g where g.id = program_exercises.program_id));

-- The new coach must see history the previous coach authored.
drop policy if exists appointments_assigned_coach_read on public.appointments;
create policy appointments_assigned_coach_read on public.appointments for select to authenticated
  using (public.is_coach_or_admin() and exists (select 1 from public.profiles p
    where p.id = appointments.client_id and p.assigned_coach = (select auth.uid())));
drop policy if exists aer_assigned_coach_read on public.exercise_alternative_requests;
create policy aer_assigned_coach_read on public.exercise_alternative_requests for select to authenticated
  using (public.is_coach_or_admin() and exists (select 1 from public.profiles p
    where p.id = exercise_alternative_requests.client_id and p.assigned_coach = (select auth.uid())));

create or replace function public.expire_my_stale_workout_sessions()
returns integer
language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare
  v_uid   uuid := (select auth.uid());
  v_count int;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  with expired as (
    update public.workout_sessions s
       set status           = 'abandoned',
           ended_at         = least(now(), s.started_at + interval '2 hours'),
           duration_seconds = extract(epoch from (least(now(), s.started_at + interval '2 hours') - s.started_at))::int,
           end_reason       = 'auto_finished_2h'
     where s.status = 'active'
       and s.ended_at is null
       and s.started_at < now() - interval '2 hours'
       and (
            s.client_id = v_uid
         or public.is_admin()
         or exists (
              select 1 from public.profiles p
              where p.id = s.client_id and p.assigned_coach = v_uid
            )
       )
    returning 1
  )
  select count(*) into v_count from expired;
  return v_count;
end; $function$;

-- Client questions: a coach sees and answers only their own clients' (public ones stay readable).
drop policy if exists cq_read_follows_coach on public.client_questions;
create policy cq_read_follows_coach on public.client_questions as restrictive for select to authenticated
  using (is_public or client_id = (select auth.uid()) or public.is_admin()
    or exists (select 1 from public.profiles p where p.id = client_questions.client_id and p.assigned_coach = (select auth.uid())));
drop policy if exists cq_update_follows_coach on public.client_questions;
create policy cq_update_follows_coach on public.client_questions as restrictive for update to authenticated
  using (client_id = (select auth.uid()) or public.is_admin()
    or exists (select 1 from public.profiles p where p.id = client_questions.client_id and p.assigned_coach = (select auth.uid())));

-- Direct messages: history stays readable, but a client and a previous coach cannot send new ones.
-- A definer function, because the previous coach can no longer read the client's profile.
create or replace function public.can_message(p_other uuid)
returns boolean
language sql stable security definer set search_path to 'public' as $function$
  select public.is_admin()
      or exists (select 1 from profiles where id = p_other and role = 'admin')
      or not exists (
        select 1 from profiles c
         where c.role = 'client'
           and ((c.id = auth.uid() and c.assigned_coach is distinct from p_other)
             or (c.id = p_other and c.assigned_coach is distinct from auth.uid())));
$function$;
revoke all on function public.can_message(uuid) from public, anon;
grant execute on function public.can_message(uuid) to authenticated;

drop policy if exists coach_messages_send_current on public.coach_messages;
create policy coach_messages_send_current on public.coach_messages as restrictive for insert to authenticated
  with check (sender_id = (select auth.uid()) and public.can_message(receiver_id));
drop policy if exists coach_messages_edit_current on public.coach_messages;
create policy coach_messages_edit_current on public.coach_messages as restrictive for update to authenticated
  using (true)
  with check (receiver_id = (select auth.uid()) or public.can_message(receiver_id));

-- The app only ever marks a message read. Nobody edits or deletes one.
revoke update, delete on public.coach_messages from authenticated;
grant update (read_at) on public.coach_messages to authenticated;

commit;
