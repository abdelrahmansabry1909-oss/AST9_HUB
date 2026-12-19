-- Rollback for 20261222000000_client_post_notify.sql
-- Removes the trigger and its function. Notifications already written stay in the inbox.
BEGIN;
DROP TRIGGER IF EXISTS trg_client_post_notify ON public.client_posts;
DROP FUNCTION IF EXISTS public.tg_client_post_notify();
COMMIT;
