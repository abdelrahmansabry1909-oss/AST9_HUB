-- ═══════════════════════════════════════
--  Client movement limits v2 (Form Check): any joint, per exercise, min and/or max
--  Extends client_movement_limits (still append-only, same RLS, no function, no trigger):
--   * exercise_key   NULL = every exercise (all v1 rows); else a normalised exercise name
--   * exercise_name  display label only
--   * min_angle_deg  red BELOW this angle; max_angle_deg stays "red ABOVE this angle"
--   * region         shoulder, elbow, hip, knee, ankle, lumbar
--  A 'set' row needs at least one of min/max; a 'lifted' row has neither.
--  Every v1 row passes the looser checks below, so nothing is rewritten.
--  Camera angles are approximate: a form guide, not a clinical measurement.
-- ═══════════════════════════════════════

BEGIN;

ALTER TABLE public.client_movement_limits
  ADD COLUMN IF NOT EXISTS exercise_key  text,
  ADD COLUMN IF NOT EXISTS exercise_name text,
  ADD COLUMN IF NOT EXISTS min_angle_deg smallint;

ALTER TABLE public.client_movement_limits
  DROP CONSTRAINT IF EXISTS client_movement_limits_region_check,
  DROP CONSTRAINT IF EXISTS client_movement_limits_max_angle_deg_check,
  DROP CONSTRAINT IF EXISTS cml_angle_matches_action,
  DROP CONSTRAINT IF EXISTS cml_margin_fits,
  DROP CONSTRAINT IF EXISTS cml_exercise_key_format,
  DROP CONSTRAINT IF EXISTS cml_exercise_name_len,
  DROP CONSTRAINT IF EXISTS cml_min_range,
  DROP CONSTRAINT IF EXISTS cml_region,
  DROP CONSTRAINT IF EXISTS cml_max_range;

-- Per-measure ranges (for example ankle -40..40, trunk 0..90) are checked in the app; the table keeps generic bounds.
ALTER TABLE public.client_movement_limits
  ADD CONSTRAINT cml_region CHECK (region IN ('shoulder', 'elbow', 'hip', 'knee', 'ankle', 'lumbar')),
  ADD CONSTRAINT cml_max_range CHECK (max_angle_deg BETWEEN -90 AND 180),
  ADD CONSTRAINT cml_min_range CHECK (min_angle_deg BETWEEN -90 AND 180),
  ADD CONSTRAINT cml_exercise_key_format
    CHECK (exercise_key IS NULL OR (char_length(exercise_key) <= 80 AND exercise_key ~ '^[a-z0-9]+( [a-z0-9]+)*$')),
  ADD CONSTRAINT cml_exercise_name_len CHECK (char_length(exercise_name) <= 120),
  ADD CONSTRAINT cml_angle_matches_action
    CHECK ((action = 'set') = (max_angle_deg IS NOT NULL OR min_angle_deg IS NOT NULL)),
  -- With both ends set some green must always remain between the two amber margins.
  ADD CONSTRAINT cml_margin_fits
    CHECK (min_angle_deg IS NULL OR max_angle_deg IS NULL OR max_angle_deg - min_angle_deg > 2 * margin_deg);

DROP INDEX IF EXISTS public.client_movement_limits_current_idx;
CREATE INDEX IF NOT EXISTS client_movement_limits_current_idx
  ON public.client_movement_limits (client_id, exercise_key, measure, side, set_at DESC);

-- The INSERT grant is column-listed: without this the coach's save would fail on the new columns.
GRANT INSERT (exercise_key, exercise_name, min_angle_deg)
  ON public.client_movement_limits TO authenticated;

-- Guard against a silent no-op: if production's constraint names differ from the repo's, the DROP ... IF EXISTS
-- above does nothing and the v1 region / 30..180 checks would survive. Fail the whole migration instead.
DO $$
BEGIN
  IF (SELECT count(*) FROM pg_constraint
       WHERE conrelid = 'public.client_movement_limits'::regclass AND contype = 'c'
         AND pg_get_constraintdef(oid) ~ 'region') <> 1
  OR (SELECT count(*) FROM pg_constraint
       WHERE conrelid = 'public.client_movement_limits'::regclass AND contype = 'c'
         AND pg_get_constraintdef(oid) ~ 'max_angle_deg') <> 3
  THEN
    RAISE EXCEPTION 'client_movement_limits v1 region/max checks are still present';
  END IF;
END $$;

COMMIT;
