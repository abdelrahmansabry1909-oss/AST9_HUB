-- A client with no training in the last 30 days has no Recovery score, not 100.
--
-- v_client_progression.recovery starts at 100 and only subtracts penalties for
-- over-reaching sessions, abandoned workouts and exercise-swap requests. A
-- client who has not trained at all has nothing to penalise, so the client
-- dashboard showed "Recovery 100 - Strong - You are recovering well" for them.
-- Measured on production on 2026-12-13: 8 clients, 8 with no sessions in 30 days,
-- 8 reading recovery = 100.
--
-- This change returns NULL for recovery when there is no training evidence in
-- the window: no session started and none completed in the last 30 days. Both
-- counts are checked because a session started 31 days ago and completed
-- yesterday is counted by completed_30d but not by started_30d. The formula for
-- every client WITH evidence is byte-for-byte unchanged.
--
-- Deliberately not changed:
--   * overall keeps its own inline copy of the old recovery term, so a client
--     with no training still gets an overall of about 45. That is a separate
--     decision (docs/RECOVERY_SCORE_PLAN.md).
--   * Column list, order and types are unchanged (recovery stays numeric), so
--     CREATE OR REPLACE is legal and the dependent view v_client_pulse needs no
--     change. v_client_pulse carries recovery through but none of its status
--     flags read it.
--   * security_invoker stays on and grants are preserved by CREATE OR REPLACE.
--
-- formula_version moves 1.1 -> 1.2 so a reader can tell which rule produced a row.
--
-- Based on the LIVE production definition (pg_get_viewdef, md5 52feac83...), not
-- the repo baseline. Paired rollback restores that exact text:
-- supabase/migrations/rollbacks/20261214000000_recovery_evidence_gate_down.sql

CREATE OR REPLACE VIEW public.v_client_progression
WITH (security_invoker = true) AS
 WITH win AS (
         SELECT CURRENT_DATE - 29 AS w30_start,
            CURRENT_DATE - 6 AS w7_start,
            CURRENT_DATE AS today
        ), clients AS (
         SELECT profiles.id AS client_id
           FROM profiles
          WHERE profiles.role = 'client'::text
        ), w30 AS (
         SELECT c_1.client_id,
            count(s.*) FILTER (WHERE s.started_at::date >= w.w30_start) AS started_30d,
            count(s.*) FILTER (WHERE s.status = 'completed'::text AND s.ended_at::date >= w.w30_start) AS completed_30d,
            count(s.*) FILTER (WHERE s.status = 'abandoned'::text AND s.started_at::date >= w.w30_start) AS abandoned_30d,
            avg(s.intensity_rating) FILTER (WHERE s.status = 'completed'::text AND s.ended_at::date >= w.w30_start) AS avg_intensity_30d,
            count(s.*) FILTER (WHERE s.status = 'completed'::text AND s.intensity_rating >= 9 AND s.ended_at::date >= w.w30_start) AS overreach_30d
           FROM clients c_1
             CROSS JOIN win w
             LEFT JOIN workout_sessions s ON s.client_id = c_1.client_id
          GROUP BY c_1.client_id, w.w30_start
        ), w7 AS (
         SELECT c_1.client_id,
            count(s.*) FILTER (WHERE s.status = 'completed'::text AND s.ended_at::date >= w.w7_start) AS completed_7d
           FROM clients c_1
             CROSS JOIN win w
             LEFT JOIN workout_sessions s ON s.client_id = c_1.client_id
          GROUP BY c_1.client_id, w.w7_start
        ), ex_quality AS (
         SELECT s.client_id,
            avg(
                CASE
                    WHEN cnt.total > 0 THEN cnt.done::numeric / cnt.total::numeric * 100::numeric
                    ELSE NULL::numeric
                END) AS pct_completed_30d
           FROM workout_sessions s
             CROSS JOIN win w
             LEFT JOIN LATERAL ( SELECT count(*) AS total,
                    count(*) FILTER (WHERE l.completed = true) AS done
                   FROM workout_exercise_logs l
                  WHERE l.session_id = s.id) cnt ON true
          WHERE s.status = 'completed'::text AND s.ended_at::date >= w.w30_start
          GROUP BY s.client_id
        ), routine_norm AS (
         SELECT dr.client_id,
            dr.log_date,
            COALESCE(dr.battery_pct,
                CASE
                    WHEN dr.completed THEN 100
                    ELSE 0
                END)::numeric AS routine_pct
           FROM daily_routine_logs dr
        ), routine AS (
         SELECT c_1.client_id,
            avg(rn.routine_pct) FILTER (WHERE rn.log_date >= w.w30_start) AS routine_pct_30d,
            avg(rn.routine_pct) FILTER (WHERE rn.log_date >= w.w7_start) AS routine_pct_7d,
            count(*) FILTER (WHERE rn.log_date >= w.w30_start) AS routine_days_30d
           FROM clients c_1
             CROSS JOIN win w
             LEFT JOIN routine_norm rn ON rn.client_id = c_1.client_id
          GROUP BY c_1.client_id, w.w30_start, w.w7_start
        ), alt AS (
         SELECT c_1.client_id,
            count(a.*) FILTER (WHERE a.created_at::date >= w.w30_start AND NOT (a.status = 'addressed'::text AND a.substitute_exercise_id IS NOT NULL)) AS alt_requests_30d
           FROM clients c_1
             CROSS JOIN win w
             LEFT JOIN exercise_alternative_requests a ON a.client_id = c_1.client_id
          GROUP BY c_1.client_id, w.w30_start
        ), ex_top AS (
         SELECT s.client_id,
            l.exercise_name,
            s.ended_at,
            max(COALESCE((set_elem.value ->> 'reps'::text)::numeric, 0::numeric) * COALESCE((set_elem.value ->> 'weight'::text)::numeric, 0::numeric)) AS top_vol
           FROM workout_sessions s
             JOIN workout_exercise_logs l ON l.session_id = s.id
             CROSS JOIN win w
             LEFT JOIN LATERAL jsonb_array_elements(l.sets) set_elem(value) ON true
          WHERE s.status = 'completed'::text AND s.ended_at::date >= w.w30_start AND l.sets IS NOT NULL AND jsonb_array_length(l.sets) > 0
          GROUP BY s.client_id, l.exercise_name, s.ended_at
        ), ex_progress AS (
         SELECT ex_top.client_id,
            ex_top.exercise_name,
            min(ex_top.top_vol) FILTER (WHERE ex_top.top_vol > 0::numeric) AS first_vol,
            (array_agg(ex_top.top_vol ORDER BY ex_top.ended_at DESC))[1] AS last_vol,
            count(*) AS sessions_logged
           FROM ex_top
          GROUP BY ex_top.client_id, ex_top.exercise_name
         HAVING count(*) >= 3
        ), perf AS (
         SELECT ex_progress.client_id,
            avg(_clamp_score(40::numeric + 60::numeric * ((LEAST(0.50, GREATEST('-0.20'::numeric,
                CASE
                    WHEN ex_progress.first_vol > 0::numeric THEN (ex_progress.last_vol - ex_progress.first_vol) / ex_progress.first_vol
                    ELSE 0::numeric
                END)) + 0.20) / 0.70))) AS performance_30d,
            count(*) AS exercises_tracked
           FROM ex_progress
          GROUP BY ex_progress.client_id
        )
 SELECT c.client_id,
    COALESCE(w30.started_30d, 0::bigint) AS workouts_started_30d,
    COALESCE(w30.completed_30d, 0::bigint) AS workouts_completed_30d,
    COALESCE(w30.abandoned_30d, 0::bigint) AS workouts_abandoned_30d,
    COALESCE(w30.overreach_30d, 0::bigint) AS overreach_sessions_30d,
    round(COALESCE(w30.avg_intensity_30d, 0::numeric), 1) AS avg_intensity_30d,
    COALESCE(w7.completed_7d, 0::bigint) AS workouts_completed_7d,
    round(COALESCE(ex_quality.pct_completed_30d, 0::numeric), 1) AS exercise_completion_pct_30d,
    round(COALESCE(routine.routine_pct_30d, 0::numeric), 1) AS routine_adherence_pct_30d,
    round(COALESCE(routine.routine_pct_7d, 0::numeric), 1) AS routine_adherence_pct_7d,
    COALESCE(routine.routine_days_30d, 0::bigint) AS routine_days_logged_30d,
    COALESCE(alt.alt_requests_30d, 0::bigint) AS alt_requests_30d,
    COALESCE(perf.exercises_tracked, 0::bigint) AS exercises_tracked_30d,
    round(_clamp_score(0.40 * LEAST(100::numeric, COALESCE(w30.completed_30d, 0::bigint)::numeric * (100.0 / 12::numeric)) + 0.40 * COALESCE(routine.routine_pct_30d, 0::numeric) + 0.20 * COALESCE(ex_quality.pct_completed_30d, 0::numeric)), 1) AS compliance,
        CASE
            WHEN COALESCE(w30.started_30d, 0::bigint) = 0 AND COALESCE(w30.completed_30d, 0::bigint) = 0 THEN NULL::numeric
            ELSE round(_clamp_score((100 - 10 * COALESCE(w30.overreach_30d, 0::bigint))::numeric - 30::numeric *
        CASE
            WHEN COALESCE(w30.started_30d, 0::bigint) > 0 THEN COALESCE(w30.abandoned_30d, 0::bigint)::numeric / w30.started_30d::numeric
            ELSE 0::numeric
        END - (5 * COALESCE(alt.alt_requests_30d, 0::bigint))::numeric), 1)
        END AS recovery,
    round(COALESCE(perf.performance_30d, 50::numeric), 1) AS performance,
    round(_clamp_score(0.40 * _clamp_score(0.40 * LEAST(100::numeric, COALESCE(w30.completed_30d, 0::bigint)::numeric * (100.0 / 12::numeric)) + 0.40 * COALESCE(routine.routine_pct_30d, 0::numeric) + 0.20 * COALESCE(ex_quality.pct_completed_30d, 0::numeric)) + 0.30 * _clamp_score((100 - 10 * COALESCE(w30.overreach_30d, 0::bigint))::numeric - 30::numeric *
        CASE
            WHEN COALESCE(w30.started_30d, 0::bigint) > 0 THEN COALESCE(w30.abandoned_30d, 0::bigint)::numeric / w30.started_30d::numeric
            ELSE 0::numeric
        END - (5 * COALESCE(alt.alt_requests_30d, 0::bigint))::numeric) + 0.30 * COALESCE(perf.performance_30d, 50::numeric)), 1) AS overall,
    round(COALESCE(routine.routine_pct_7d, 0::numeric) - COALESCE(routine.routine_pct_30d, 0::numeric), 1) AS delta_7d_routine,
    '1.2'::text AS formula_version,
    now() AS generated_at
   FROM clients c
     LEFT JOIN w30 ON w30.client_id = c.client_id
     LEFT JOIN w7 ON w7.client_id = c.client_id
     LEFT JOIN ex_quality ON ex_quality.client_id = c.client_id
     LEFT JOIN routine ON routine.client_id = c.client_id
     LEFT JOIN alt ON alt.client_id = c.client_id
     LEFT JOIN perf ON perf.client_id = c.client_id;
