-- WARNING: a previous coach regains access to records they authored.
begin;
drop policy if exists athlete_profiles_follows_coach on public.athlete_profiles;
drop policy if exists athlete_assessments_follows_coach on public.athlete_assessments;
drop policy if exists athlete_test_results_follows_coach on public.athlete_test_results;
drop policy if exists athletic_movement_observations_follows_coach on public.athletic_movement_observations;
drop policy if exists workout_sessions_follows_coach on public.workout_sessions;
drop policy if exists client_program_versions_follows_coach on public.client_program_versions;
drop policy if exists client_program_revisions_follows_coach on public.client_program_revisions;
drop policy if exists exercise_alternative_requests_follows_coach on public.exercise_alternative_requests;
drop policy if exists appointments_follows_coach on public.appointments;
drop policy if exists programs_follows_coach on public.programs;
drop policy if exists workout_logs_follows_coach on public.workout_logs;
drop policy if exists sessions_follows_coach on public.sessions;
drop policy if exists workout_exercise_logs_follows_coach on public.workout_exercise_logs;
drop policy if exists program_exercises_follows_coach on public.program_exercises;
drop policy if exists appointments_assigned_coach_read on public.appointments;
drop policy if exists aer_assigned_coach_read on public.exercise_alternative_requests;
drop policy if exists cq_read_follows_coach on public.client_questions;
drop policy if exists cq_update_follows_coach on public.client_questions;
drop policy if exists coach_messages_send_current on public.coach_messages;
drop policy if exists coach_messages_edit_current on public.coach_messages;
drop function if exists public.can_message(uuid);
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
         or s.coach_id = v_uid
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
revoke update (read_at) on public.coach_messages from authenticated;
grant update, delete on public.coach_messages to authenticated;
commit;
