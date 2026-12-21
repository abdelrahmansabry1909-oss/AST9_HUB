-- ═══════════════════════════════════════
--  ROLLBACK for 20261224000000_client_movement_limits.sql
--  WARNING: this deletes every movement limit and its history.
-- ═══════════════════════════════════════

BEGIN;

DROP TABLE IF EXISTS public.client_movement_limits;

COMMIT;
