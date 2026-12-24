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

commit;
