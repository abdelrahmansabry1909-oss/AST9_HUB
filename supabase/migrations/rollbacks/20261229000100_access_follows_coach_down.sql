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
commit;
