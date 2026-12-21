-- ═══════════════════════════════════════
--  ROLLBACK for 20261226000000_client_movement_limits_v2.sql
--  WARNING: this deletes every limit that uses the v2 features (a min angle, an exercise,
--  or a region other than shoulder/lumbar/knee) and then restores the v1 shape.
--  Deleting the newest per-exercise row can make an older all-exercises row current again.
-- ═══════════════════════════════════════

BEGIN;

DELETE FROM public.client_movement_limits
 WHERE exercise_key IS NOT NULL
    OR min_angle_deg IS NOT NULL
    OR region NOT IN ('shoulder', 'lumbar', 'knee')
    OR max_angle_deg < 30
    OR (max_angle_deg IS NOT NULL AND max_angle_deg - margin_deg < 10);

REVOKE INSERT (exercise_key, exercise_name, min_angle_deg)
  ON public.client_movement_limits FROM authenticated;

ALTER TABLE public.client_movement_limits
  DROP CONSTRAINT IF EXISTS cml_region,
  DROP CONSTRAINT IF EXISTS cml_max_range,
  DROP CONSTRAINT IF EXISTS cml_min_range,
  DROP CONSTRAINT IF EXISTS cml_exercise_key_format,
  DROP CONSTRAINT IF EXISTS cml_exercise_name_len,
  DROP CONSTRAINT IF EXISTS cml_angle_matches_action,
  DROP CONSTRAINT IF EXISTS cml_margin_fits;

DROP INDEX IF EXISTS public.client_movement_limits_current_idx;

ALTER TABLE public.client_movement_limits
  DROP COLUMN IF EXISTS exercise_key,
  DROP COLUMN IF EXISTS exercise_name,
  DROP COLUMN IF EXISTS min_angle_deg;

ALTER TABLE public.client_movement_limits
  ADD CONSTRAINT client_movement_limits_region_check CHECK (region IN ('shoulder', 'lumbar', 'knee')),
  ADD CONSTRAINT client_movement_limits_max_angle_deg_check CHECK (max_angle_deg BETWEEN 30 AND 180),
  ADD CONSTRAINT cml_angle_matches_action CHECK ((action = 'set') = (max_angle_deg IS NOT NULL)),
  ADD CONSTRAINT cml_margin_fits CHECK (max_angle_deg IS NULL OR max_angle_deg - margin_deg >= 10);

CREATE INDEX IF NOT EXISTS client_movement_limits_current_idx
  ON public.client_movement_limits (client_id, region, measure, side, set_at DESC);

COMMIT;
