-- Advisor follow-ups: a caller check on ensure_subscription_notifications, and
-- a pinned search_path on rpm_touch_updated_at.
--
-- 1. public.ensure_subscription_notifications(uuid) is SECURITY DEFINER and
--    executable by every signed-in user, but its body never checked who was
--    calling. Any user could pass another client's id and cause notifications
--    to be written to that client and to that client's coach. It now requires
--    the caller to be the client, an admin, or the client's assigned coach.
--    Its only caller, js/notificationsService.js, passes the caller's own id at
--    sign-in, so no existing flow changes. A null caller is refused, which
--    matches tests/acl-expectations.json (service_role is not an approved
--    caller). The notification logic is otherwise unchanged. The redundant
--    `days_remaining IS NOT NULL` test that only the repo copy carried is not
--    reintroduced: BETWEEN on NULL is never true, and production already
--    runs without it.
-- 2. public.rpm_touch_updated_at() is a trigger function whose search_path was
--    role-mutable. Pinning it clears security advisor lint 0011.
--
-- CREATE OR REPLACE and ALTER FUNCTION ... SET both preserve existing
-- privileges, so no GRANT or REVOKE is restated for either function.
--
-- Deliberately not changed: public.client_has_write_access(uuid). Row-level
-- security evaluates it as the invoking role, so authenticated must keep
-- EXECUTE, and 39 policy references depend on it. Its only exposure is one
-- boolean about a client id the caller already knows. A caller check would put
-- every restrictive write policy at risk for no real gain.
--
-- Not fixed here: public.notify() trusts a caller-supplied p_actor_id, so any
-- signed-in user can write a notification to any other user by naming that user
-- as both actor and recipient. This migration does not close that path. See
-- docs/ISSUE_LOG.md #30.
--
-- Paired rollback: supabase/migrations/rollbacks/20261213000000_advisor_function_followups_down.sql

BEGIN;

CREATE OR REPLACE FUNCTION public.ensure_subscription_notifications(p_client_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_state    record;
  v_coach    uuid;
  v_window   text;
  v_actor    uuid := auth.uid();
BEGIN
  -- Caller check. Every signed-in user can execute this function, and the
  -- app calls it with the caller's own id at sign-in, so the target must be
  -- the caller, an admin, or the target's assigned coach.
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'authentication required';
  END IF;
  IF p_client_id IS DISTINCT FROM v_actor
     AND NOT public.is_admin()
     AND NOT EXISTS (
       SELECT 1 FROM public.profiles p
       WHERE p.id = p_client_id AND p.assigned_coach = v_actor
     ) THEN
    RAISE EXCEPTION 'permission denied: not the client, their coach, or admin';
  END IF;

  SELECT * INTO v_state FROM v_client_subscription_state
    WHERE client_id = p_client_id LIMIT 1;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT assigned_coach INTO v_coach FROM profiles WHERE id = p_client_id;

  -- Window key prevents duplicates per billing period.
  v_window := COALESCE(v_state.sub_id::text, 'none');

  -- Expiring soon (≤ 7 days, still active)
  IF v_state.effective_status = 'active'
     AND v_state.days_remaining BETWEEN 0 AND 7 THEN

    IF NOT EXISTS (
      SELECT 1 FROM notifications
      WHERE recipient_id = p_client_id
        AND type = 'subscription_expiring'
        AND data->>'window' = v_window
    ) THEN
      PERFORM public.notify(
        p_recipient_id => p_client_id,
        p_type         => 'subscription_expiring',
        p_title        => 'Subscription ending in ' || v_state.days_remaining || ' day(s)',
        p_body         => 'Contact your coach to renew before access becomes read-only.',
        p_link_section => 'dashboard',
        p_link_params  => '{}'::jsonb,
        p_severity     => 'warning',
        p_data         => jsonb_build_object('window', v_window, 'days_remaining', v_state.days_remaining),
        p_actor_id     => p_client_id
      );
    END IF;

    IF v_coach IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM notifications
      WHERE recipient_id = v_coach
        AND type = 'subscription_expiring'
        AND data->>'window' = v_window
        AND data->>'client_id' = p_client_id::text
    ) THEN
      PERFORM public.notify(
        p_recipient_id => v_coach,
        p_type         => 'subscription_expiring',
        p_title        => 'A client''s subscription ends soon',
        p_body         => 'Ending in ' || v_state.days_remaining || ' day(s) — consider reaching out.',
        p_link_section => 'subscriptions',
        p_link_params  => jsonb_build_object('client_id', p_client_id),
        p_severity     => 'info',
        p_data         => jsonb_build_object('window', v_window, 'client_id', p_client_id),
        p_actor_id     => p_client_id
      );
    END IF;
  END IF;

  -- Grace started
  IF v_state.effective_status = 'grace' THEN
    IF NOT EXISTS (
      SELECT 1 FROM notifications
      WHERE recipient_id = p_client_id
        AND type = 'subscription_grace'
        AND data->>'window' = v_window
    ) THEN
      PERFORM public.notify(
        p_recipient_id => p_client_id,
        p_type         => 'subscription_grace',
        p_title        => 'You''re in your grace period',
        p_body         => v_state.grace_days_left || ' day(s) left to renew before access ends.',
        p_link_section => 'dashboard',
        p_link_params  => '{}'::jsonb,
        p_severity     => 'critical',
        p_data         => jsonb_build_object('window', v_window, 'grace_days_left', v_state.grace_days_left),
        p_actor_id     => p_client_id
      );
    END IF;

    IF v_coach IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM notifications
      WHERE recipient_id = v_coach
        AND type = 'subscription_grace'
        AND data->>'window' = v_window
        AND data->>'client_id' = p_client_id::text
    ) THEN
      PERFORM public.notify(
        p_recipient_id => v_coach,
        p_type         => 'subscription_grace',
        p_title        => 'Client is in grace',
        p_body         => v_state.grace_days_left || ' day(s) before they lose access.',
        p_link_section => 'subscriptions',
        p_link_params  => jsonb_build_object('client_id', p_client_id),
        p_severity     => 'warning',
        p_data         => jsonb_build_object('window', v_window, 'client_id', p_client_id),
        p_actor_id     => p_client_id
      );
    END IF;
  END IF;
END;
$$;

ALTER FUNCTION public.rpm_touch_updated_at() SET search_path = public, pg_temp;

COMMIT;
