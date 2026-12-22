-- ═══════════════════════════════════════
--  Program writes: admin, or a coach assigned to that client
--  The ALL policies on client_program_versions, client_programs and client_routines, and
--  publish_program_version(), accepted coach_id = auth.uid() with no role or assignment check,
--  so any signed-in user could write rows for another client by naming themselves as coach.
--  coach_id is no longer used for authorization. SELECT policies and grants are unchanged.
--  Side effect: a coach who is no longer assigned also stops reading client_programs/client_routines.
-- ═══════════════════════════════════════

BEGIN;

ALTER POLICY cpv_write ON public.client_program_versions
  USING (
    public.is_admin() OR (public.is_coach() AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = client_program_versions.client_id AND p.assigned_coach = (SELECT auth.uid())))
  )
  WITH CHECK (
    public.is_admin() OR (public.is_coach() AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = client_program_versions.client_id AND p.assigned_coach = (SELECT auth.uid())))
  );

ALTER POLICY client_programs_coach_all ON public.client_programs
  USING (
    public.is_admin() OR (public.is_coach() AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = client_programs.client_id AND p.assigned_coach = (SELECT auth.uid())))
  )
  WITH CHECK (
    public.is_admin() OR (public.is_coach() AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = client_programs.client_id AND p.assigned_coach = (SELECT auth.uid())))
  );

ALTER POLICY client_routines_coach_all ON public.client_routines
  USING (
    public.is_admin() OR (public.is_coach() AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = client_routines.client_id AND p.assigned_coach = (SELECT auth.uid())))
  )
  WITH CHECK (
    public.is_admin() OR (public.is_coach() AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = client_routines.client_id AND p.assigned_coach = (SELECT auth.uid())))
  );

-- Body is the live one; only the v_allowed expression changes.
CREATE OR REPLACE FUNCTION public.publish_program_version(p_version_id uuid, p_change_note text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_ver     public.client_program_versions%rowtype;
  v_uid     uuid := (select auth.uid());
  v_allowed boolean;
  v_cp_id   uuid;
  v_new_rev int;
  v_note    text;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  select * into v_ver
    from public.client_program_versions
   where id = p_version_id
   for update;
  if not found then
    raise exception 'program version % not found', p_version_id using errcode = 'P0002';
  end if;

  v_allowed := public.is_admin()
    or (public.is_coach() and exists (
      select 1 from public.profiles p
      where p.id = v_ver.client_id and p.assigned_coach = v_uid
    ));
  if not v_allowed then
    raise exception 'not authorized to publish this version' using errcode = '42501';
  end if;

  v_note := coalesce(p_change_note, v_ver.change_note);

  -- (a) Supersede any OTHER active version for this client (keep the target).
  update public.client_program_versions
     set status = 'superseded', updated_at = now()
   where client_id = v_ver.client_id
     and status = 'active'
     and id <> v_ver.id;

  -- (b) Activate + publish the target version, effective now.
  update public.client_program_versions
     set status = 'active', published = true,
         effective_from = now(), published_at = now(),
         change_note = v_note, updated_at = now()
   where id = v_ver.id;

  -- (c) Update the single client-visible pointer.
  insert into public.client_programs
    (client_id, coach_id, program, published, published_at, revision, change_note, changed_by, updated_at)
  values
    (v_ver.client_id, v_ver.coach_id, v_ver.program, true, now(), 1, v_note, v_uid, now())
  on conflict (client_id) do update
    set program      = excluded.program,
        coach_id     = coalesce(client_programs.coach_id, excluded.coach_id),
        published    = true,
        published_at = now(),
        revision     = client_programs.revision + 1,
        change_note  = excluded.change_note,
        changed_by   = v_uid,
        updated_at   = now()
  returning id, revision into v_cp_id, v_new_rev;

  -- (d) Snapshot the revision into the audit trail.
  insert into public.client_program_revisions
    (program_id, client_id, coach_id, revision, program, program_mode, change_note, changed_by)
  select v_cp_id, v_ver.client_id, cp.coach_id, v_new_rev, v_ver.program, cp.program_mode, v_note, v_uid
    from public.client_programs cp
   where cp.id = v_cp_id;

  -- Link the published version back to the pointer for history/joins.
  update public.client_program_versions
     set source_program_id = v_cp_id, source_revision = v_new_rev
   where id = v_ver.id;

  return v_ver.id;
end;
$function$;

-- Fail the whole migration if any write policy on these tables still trusts coach_id.
DO $$
BEGIN
  IF (SELECT count(*) FROM pg_policies
       WHERE schemaname = 'public' AND cmd <> 'SELECT'
         AND tablename IN ('client_program_versions', 'client_programs', 'client_routines')) <> 3
  OR EXISTS (SELECT 1 FROM pg_policies
       WHERE schemaname = 'public' AND cmd <> 'SELECT'
         AND tablename IN ('client_program_versions', 'client_programs', 'client_routines')
         AND (qual ~ 'coach_id' OR with_check ~ 'coach_id'
              OR qual !~ 'is_coach\(\)' OR with_check IS NULL OR with_check !~ 'is_coach\(\)'))
  THEN
    RAISE EXCEPTION 'a program write policy still trusts coach_id';
  END IF;
END $$;

COMMIT;
