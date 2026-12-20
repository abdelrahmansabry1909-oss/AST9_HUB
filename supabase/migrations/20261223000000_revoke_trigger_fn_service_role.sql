-- ═══════════════════════════════════════
--  Remove the unneeded service_role EXECUTE from trigger functions
--
--  Trigger functions are run by the trigger system, never called by an API
--  caller, and PostgreSQL checks EXECUTE on a trigger function only when the
--  trigger is created, not when it fires. Supabase's default privileges still
--  give service_role EXECUTE on every new function, so 22 trigger functions
--  carried a grant the access manifest (tests/acl-expectations.json) says they
--  must not have. This removes it.
--
--  Only functions that RETURN trigger are touched. The role predicates
--  (is_admin, is_coach, is_admin_or_coach, is_coach_or_admin, get_my_role),
--  notify(), _profile_exists and every RPC are deliberately NOT touched: some
--  of them need their anon/authenticated grants, and RPCs may be called by
--  service_role edge functions. ALTER DEFAULT PRIVILEGES is not changed.
--
--  rpm_touch_updated_at and touch_coach_subscriptions_updated_at also leaked
--  EXECUTE through a PUBLIC grant (and to anon and authenticated); that is
--  closed as well.
--
--  Reversible. Paired rollback:
--  supabase/migrations/rollbacks/20261223000000_revoke_trigger_fn_service_role_down.sql
-- ═══════════════════════════════════════

BEGIN;

REVOKE EXECUTE ON FUNCTION public.enforce_profile_protected_columns() FROM service_role;
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM service_role;
REVOKE EXECUTE ON FUNCTION public.handle_updated_at() FROM service_role;
REVOKE EXECUTE ON FUNCTION public.rpm_touch_updated_at() FROM service_role;
REVOKE EXECUTE ON FUNCTION public.tg_aer_notify_client() FROM service_role;
REVOKE EXECUTE ON FUNCTION public.tg_aer_notify_coach() FROM service_role;
REVOKE EXECUTE ON FUNCTION public.tg_appt_notify_client() FROM service_role;
REVOKE EXECUTE ON FUNCTION public.tg_appt_touch() FROM service_role;
REVOKE EXECUTE ON FUNCTION public.tg_athletic_touch() FROM service_role;
REVOKE EXECUTE ON FUNCTION public.tg_case_share_notify_admins() FROM service_role;
REVOKE EXECUTE ON FUNCTION public.tg_case_share_notify_coach() FROM service_role;
REVOKE EXECUTE ON FUNCTION public.tg_client_post_notify() FROM service_role;
REVOKE EXECUTE ON FUNCTION public.tg_cp_revision_set() FROM service_role;
REVOKE EXECUTE ON FUNCTION public.tg_cp_revision_snap() FROM service_role;
REVOKE EXECUTE ON FUNCTION public.tg_cpv_touch() FROM service_role;
REVOKE EXECUTE ON FUNCTION public.tg_legal_touch() FROM service_role;
REVOKE EXECUTE ON FUNCTION public.tg_phase_subm_notify_client() FROM service_role;
REVOKE EXECUTE ON FUNCTION public.tg_phase_subm_notify_coach() FROM service_role;
REVOKE EXECUTE ON FUNCTION public.tg_profile_phase_upgrade() FROM service_role;
REVOKE EXECUTE ON FUNCTION public.touch_coach_subscriptions_updated_at() FROM service_role;
REVOKE EXECUTE ON FUNCTION public.touch_workout_log_updated_at() FROM service_role;
REVOKE EXECUTE ON FUNCTION public.update_updated_at() FROM service_role;

REVOKE EXECUTE ON FUNCTION public.rpm_touch_updated_at() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.touch_coach_subscriptions_updated_at() FROM PUBLIC, anon, authenticated;

COMMIT;
