-- Rollback for 20261213000100_revoke_notify_from_authenticated.sql
--
-- WARNING: this reopens docs/ISSUE_LOG.md #30. With authenticated able to execute
-- notify() again, any signed-in user can write a notification to any other user.
-- Use it only if a legitimate caller turns out to depend on direct execution, and
-- prefer a forward fix that checks the actor inside notify().
--
-- Restores the grant production had before the migration: postgres, authenticated
-- and service_role. PUBLIC and anon never held EXECUTE, so they are not granted.

BEGIN;

GRANT EXECUTE ON FUNCTION public.notify(
  uuid, text, text, text, text, jsonb, text, jsonb, uuid
) TO authenticated;

COMMIT;
