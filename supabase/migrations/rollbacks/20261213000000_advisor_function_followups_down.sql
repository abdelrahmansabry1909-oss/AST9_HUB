-- Rollback for 20261213000000_advisor_function_followups.sql
--
-- Restores ensure_subscription_notifications to production's body from before
-- the forward migration: the repo's 20260530202555 text without its redundant
-- `days_remaining IS NOT NULL` test (verified equal to production by hash), and
-- the previous `SET search_path = public`. Also removes the search_path pin from
-- rpm_touch_updated_at. Privileges are untouched in both directions.

BEGIN;

CREATE OR REPLACE FUNCTION public.ensure_subscription_notifications(p_client_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_state    record;
  v_coach    uuid;
  v_window   text;
BEGIN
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

ALTER FUNCTION public.rpm_touch_updated_at() RESET search_path;

COMMIT;
