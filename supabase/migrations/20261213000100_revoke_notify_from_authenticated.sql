-- Close the direct notify() path: signed-in users can no longer execute it.
--
-- public.notify() decides who may notify whom from COALESCE(p_actor_id,
-- auth.uid()), and p_actor_id is an argument the caller supplies. A user who
-- names the victim as both actor and recipient passes its check, so any
-- signed-in user could write a notification to any other user, recorded as sent
-- by the victim. Verified in production on 2026-12-13 with a probe that aborted,
-- so nothing persisted. See docs/ISSUE_LOG.md #30.
--
-- The function body is not changed. Nothing legitimate needs a signed-in user to
-- call it directly:
--   * js/ and src/ never call it (guarded by
--     tests/unit/notify-direct-execute-revoked.test.js).
--   * The nine database functions that call it are all SECURITY DEFINER and owned
--     by postgres, so they keep their access: the notification triggers,
--     tg_profile_phase_upgrade, and ensure_subscription_notifications.
--   * supabase/functions/pulse-alerts calls it with the service-role client.
--
-- The end state is stated outright rather than only revoking authenticated, so
-- it does not depend on default privileges (KNOWN_LIMITATIONS L13): postgres and
-- service_role can execute it, and nobody else can.
--
-- This is an intentional ACL contract change. tests/acl-expectations.json pins
-- notify as authenticated: false, and ACL_CONTRACT_FINGERPRINT in
-- tests/unit/function-acl-guard.test.js changes in the same commit.
--
-- Stacked on 20261213000000_advisor_function_followups.sql, which closes the
-- second route to the same hole (ensure_subscription_notifications).
--
-- Paired rollback: supabase/migrations/rollbacks/20261213000100_revoke_notify_from_authenticated_down.sql

BEGIN;

REVOKE ALL ON FUNCTION public.notify(
  uuid, text, text, text, text, jsonb, text, jsonb, uuid
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.notify(
  uuid, text, text, text, text, jsonb, text, jsonb, uuid
) TO service_role;

COMMIT;
