-- ═══════════════════════════════════════
--  Client movement limits (Form Check)
--  A coach/admin sets "up to N degrees" for one joint of one client; the
--  client's Form Check reads it and marks anything past it. Append-only:
--  raising or lifting a limit inserts a NEW row, the newest row per
--  (client, region, measure, side) wins, an action='lifted' row means no limit.
--  No UPDATE/DELETE policy: history is the audit trail. No function, no trigger.
--  Camera angles are approximate: a form guide, not a clinical measurement.
-- ═══════════════════════════════════════

BEGIN;

CREATE TABLE IF NOT EXISTS public.client_movement_limits (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id     uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  region        text NOT NULL CHECK (region IN ('shoulder', 'lumbar', 'knee')),
  measure       text NOT NULL CHECK (measure ~ '^[a-z][a-z_]{2,39}$'),
  side          text NOT NULL DEFAULT 'both' CHECK (side IN ('both', 'left', 'right')),
  action        text NOT NULL CHECK (action IN ('set', 'lifted')),
  max_angle_deg smallint CHECK (max_angle_deg BETWEEN 30 AND 180),
  margin_deg    smallint NOT NULL DEFAULT 10 CHECK (margin_deg BETWEEN 3 AND 30),
  note          text CHECK (char_length(note) <= 500),
  source        text NOT NULL DEFAULT 'coach' CHECK (source IN ('coach', 'assessment_reference')),
  set_by        uuid DEFAULT auth.uid() REFERENCES public.profiles(id) ON DELETE SET NULL,
  set_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cml_angle_matches_action CHECK ((action = 'set') = (max_angle_deg IS NOT NULL)),
  CONSTRAINT cml_margin_fits CHECK (max_angle_deg IS NULL OR max_angle_deg - margin_deg >= 10)
);

CREATE INDEX IF NOT EXISTS client_movement_limits_current_idx
  ON public.client_movement_limits (client_id, region, measure, side, set_at DESC);

CREATE INDEX IF NOT EXISTS client_movement_limits_set_by_idx
  ON public.client_movement_limits (set_by);

ALTER TABLE public.client_movement_limits ENABLE ROW LEVEL SECURITY;

-- Supabase default privileges hand new tables to anon/authenticated: take them all back, then grant narrowly.
REVOKE ALL ON public.client_movement_limits FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.client_movement_limits TO authenticated;
-- Column list: set_by and set_at can only come from the server defaults, never from the caller.
GRANT INSERT (client_id, region, measure, side, action, max_angle_deg, margin_deg, note, source)
  ON public.client_movement_limits TO authenticated;

DROP POLICY IF EXISTS cml_select ON public.client_movement_limits;
CREATE POLICY cml_select ON public.client_movement_limits
  FOR SELECT TO authenticated
  USING (
    client_id = (SELECT auth.uid())
    OR (SELECT public.is_admin())
    OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = client_movement_limits.client_id
        AND p.assigned_coach = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS cml_insert ON public.client_movement_limits;
CREATE POLICY cml_insert ON public.client_movement_limits
  FOR INSERT TO authenticated
  WITH CHECK (
    (
      (SELECT public.is_admin())
      OR EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.id = client_movement_limits.client_id
          AND p.assigned_coach = (SELECT auth.uid())
      )
    )
    AND set_by = (SELECT auth.uid())
    AND client_id <> (SELECT auth.uid())
  );

COMMIT;
