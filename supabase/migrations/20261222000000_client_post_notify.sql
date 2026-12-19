-- ════════════════════════════════════════════════════════════════
--  Notify the coach and the admin when a client posts to the feed
--
--  Until now a new client_posts row reached nobody: the coach only saw it by
--  opening Community. This adds one AFTER INSERT trigger that writes an inbox
--  notification for:
--    • the client's assigned coach (profiles.assigned_coach), and
--    • the admin (profiles.role = 'admin').
--  These are exactly the people the client_posts SELECT policy already lets
--  read the post, so no one learns of a post they could not already read. The
--  author is never notified of their own post, and other clients are never
--  notified (posts stay private to the client, their coach and the admin).
--
--  Why it inserts into notifications directly instead of calling notify():
--  notify() checks the actor against auth.uid(), and a client is not allowed to
--  notify the admin through it. The trigger function is SECURITY DEFINER, runs
--  only from the trigger, and writes only to the rows described above.
--
--  A failure here must never stop the client's post from saving, so the body is
--  wrapped and any problem is logged as a warning.
--
--  Additive and reversible. Paired rollback:
--  supabase/migrations/rollbacks/20261222000000_client_post_notify_down.sql
-- ════════════════════════════════════════════════════════════════

BEGIN;

CREATE OR REPLACE FUNCTION public.tg_client_post_notify()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_name  text;
  v_coach uuid;
BEGIN
  SELECT COALESCE(NULLIF(trim(p.full_name), ''), 'A client'), p.assigned_coach
    INTO v_name, v_coach
    FROM public.profiles p
   WHERE p.id = NEW.client_id;

  INSERT INTO public.notifications
    (recipient_id, actor_id, type, title, body, link_section, link_params, severity, data)
  SELECT r.id, NEW.client_id, 'client_post',
         v_name || ' posted to the client feed',
         left(NEW.content, 100),
         'community',
         jsonb_build_object('tab', 'comm-client-feed', 'post_id', NEW.id),
         'info',
         jsonb_build_object('post_id', NEW.id, 'post_type', NEW.type)
    FROM (
      SELECT v_coach AS id WHERE v_coach IS NOT NULL
      UNION
      SELECT a.id FROM public.profiles a WHERE a.role = 'admin'
    ) r
   WHERE r.id <> NEW.client_id;

  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  -- The post itself must always save.
  RAISE WARNING 'tg_client_post_notify failed: %', SQLERRM;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_client_post_notify ON public.client_posts;
CREATE TRIGGER trg_client_post_notify
  AFTER INSERT ON public.client_posts
  FOR EACH ROW EXECUTE FUNCTION public.tg_client_post_notify();

-- Trigger functions are invoked by the trigger system, never by API callers.
REVOKE ALL ON FUNCTION public.tg_client_post_notify() FROM PUBLIC, anon, authenticated;

COMMIT;
