-- ═══════════════════════════════════════
--  ROLLBACK for 20261223000000_revoke_trigger_fn_service_role.sql
--  Restores the grants the trigger functions had before that migration.
-- ═══════════════════════════════════════

BEGIN;

GRANT EXECUTE ON FUNCTION public.enforce_profile_protected_columns() TO service_role;
GRANT EXECUTE ON FUNCTION public.handle_new_user() TO service_role;
GRANT EXECUTE ON FUNCTION public.handle_updated_at() TO service_role;
GRANT EXECUTE ON FUNCTION public.rpm_touch_updated_at() TO service_role;
GRANT EXECUTE ON FUNCTION public.tg_aer_notify_client() TO service_role;
GRANT EXECUTE ON FUNCTION public.tg_aer_notify_coach() TO service_role;
GRANT EXECUTE ON FUNCTION public.tg_appt_notify_client() TO service_role;
GRANT EXECUTE ON FUNCTION public.tg_appt_touch() TO service_role;
GRANT EXECUTE ON FUNCTION public.tg_athletic_touch() TO service_role;
GRANT EXECUTE ON FUNCTION public.tg_case_share_notify_admins() TO service_role;
GRANT EXECUTE ON FUNCTION public.tg_case_share_notify_coach() TO service_role;
GRANT EXECUTE ON FUNCTION public.tg_client_post_notify() TO service_role;
GRANT EXECUTE ON FUNCTION public.tg_cp_revision_set() TO service_role;
GRANT EXECUTE ON FUNCTION public.tg_cp_revision_snap() TO service_role;
GRANT EXECUTE ON FUNCTION public.tg_cpv_touch() TO service_role;
GRANT EXECUTE ON FUNCTION public.tg_legal_touch() TO service_role;
GRANT EXECUTE ON FUNCTION public.tg_phase_subm_notify_client() TO service_role;
GRANT EXECUTE ON FUNCTION public.tg_phase_subm_notify_coach() TO service_role;
GRANT EXECUTE ON FUNCTION public.tg_profile_phase_upgrade() TO service_role;
GRANT EXECUTE ON FUNCTION public.touch_coach_subscriptions_updated_at() TO service_role;
GRANT EXECUTE ON FUNCTION public.touch_workout_log_updated_at() TO service_role;
GRANT EXECUTE ON FUNCTION public.update_updated_at() TO service_role;

GRANT EXECUTE ON FUNCTION public.rpm_touch_updated_at() TO PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.touch_coach_subscriptions_updated_at() TO PUBLIC, anon, authenticated;

COMMIT;
