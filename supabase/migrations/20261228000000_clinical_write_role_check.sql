-- ═══════════════════════════════════════
--  Clinical and coach writes: require a staff role (and assignment where there is a client)
--  Several write policies accepted coach_id = auth.uid() (or graph/referral ownership) with no role check.
--  Also: a client can no longer change their published roadmap (only tick an exercise done), post a
--  chat message as someone else, or create a pre-approved case share.
--  Side effect: a coach who is no longer assigned loses access to that client's rows.
-- ═══════════════════════════════════════

BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER POLICY assessments_coach_all ON public.assessments
  USING (
    public.is_admin() OR (public.is_coach() AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = assessments.client_id AND p.assigned_coach = (SELECT auth.uid()))))
  WITH CHECK (
    public.is_admin() OR (public.is_coach() AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = assessments.client_id AND p.assigned_coach = (SELECT auth.uid()))));

ALTER POLICY rehab_obj_coach_all ON public.rehab_objective_assessments
  USING (
    public.is_admin() OR (public.is_coach() AND EXISTS (
      SELECT 1 FROM public.assessments a JOIN public.profiles p ON p.id = a.client_id
      WHERE a.id = rehab_objective_assessments.assessment_id AND p.assigned_coach = (SELECT auth.uid()))))
  WITH CHECK (
    public.is_admin() OR (public.is_coach() AND EXISTS (
      SELECT 1 FROM public.assessments a JOIN public.profiles p ON p.id = a.client_id
      WHERE a.id = rehab_objective_assessments.assessment_id AND p.assigned_coach = (SELECT auth.uid()))));

-- Owner decision: clients read their subjective record but never write it.
ALTER POLICY subj_assess_access ON public.subjective_assessments
  USING (
    public.is_admin() OR (public.is_coach() AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = subjective_assessments.client_id AND p.assigned_coach = (SELECT auth.uid()))))
  WITH CHECK (
    public.is_admin() OR (public.is_coach() AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = subjective_assessments.client_id AND p.assigned_coach = (SELECT auth.uid()))));

CREATE POLICY subj_assess_client_read ON public.subjective_assessments
  FOR SELECT TO authenticated USING (client_id = (SELECT auth.uid()));

ALTER POLICY rpm_graphs_coach_full ON public.rpm_graphs
  USING (
    public.is_coach() AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = rpm_graphs.client_id AND p.assigned_coach = (SELECT auth.uid())))
  WITH CHECK (
    public.is_coach() AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = rpm_graphs.client_id AND p.assigned_coach = (SELECT auth.uid())));

ALTER POLICY rpm_phases_via_graph ON public.rpm_phases
  USING (
    public.is_admin() OR (public.is_coach() AND EXISTS (
      SELECT 1 FROM public.rpm_graphs g JOIN public.profiles p ON p.id = g.client_id
      WHERE g.id = rpm_phases.graph_id AND p.assigned_coach = (SELECT auth.uid()))))
  WITH CHECK (
    public.is_admin() OR (public.is_coach() AND EXISTS (
      SELECT 1 FROM public.rpm_graphs g JOIN public.profiles p ON p.id = g.client_id
      WHERE g.id = rpm_phases.graph_id AND p.assigned_coach = (SELECT auth.uid()))));

CREATE POLICY rpm_phases_client_read ON public.rpm_phases
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.rpm_graphs g
      WHERE g.id = rpm_phases.graph_id AND g.client_id = (SELECT auth.uid()) AND g.status = 'published'));

ALTER POLICY rpm_phase_ex_via_phase ON public.rpm_phase_exercises
  USING (
    public.is_admin() OR (public.is_coach() AND EXISTS (
      SELECT 1 FROM public.rpm_phases ph JOIN public.rpm_graphs g ON g.id = ph.graph_id
      JOIN public.profiles p ON p.id = g.client_id
      WHERE ph.id = rpm_phase_exercises.phase_id AND p.assigned_coach = (SELECT auth.uid()))))
  WITH CHECK (
    public.is_admin() OR (public.is_coach() AND EXISTS (
      SELECT 1 FROM public.rpm_phases ph JOIN public.rpm_graphs g ON g.id = ph.graph_id
      JOIN public.profiles p ON p.id = g.client_id
      WHERE ph.id = rpm_phase_exercises.phase_id AND p.assigned_coach = (SELECT auth.uid()))));

CREATE POLICY rpm_phase_ex_client_read ON public.rpm_phase_exercises
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.rpm_phases ph JOIN public.rpm_graphs g ON g.id = ph.graph_id
      WHERE ph.id = rpm_phase_exercises.phase_id AND g.client_id = (SELECT auth.uid()) AND g.status = 'published'));

CREATE POLICY rpm_phase_ex_client_tick ON public.rpm_phase_exercises
  FOR UPDATE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.rpm_phases ph JOIN public.rpm_graphs g ON g.id = ph.graph_id
      WHERE ph.id = rpm_phase_exercises.phase_id AND g.client_id = (SELECT auth.uid()) AND g.status = 'published'))
  WITH CHECK (EXISTS (SELECT 1 FROM public.rpm_phases ph JOIN public.rpm_graphs g ON g.id = ph.graph_id
      WHERE ph.id = rpm_phase_exercises.phase_id AND g.client_id = (SELECT auth.uid()) AND g.status = 'published'));

-- RLS cannot limit columns. The app only updates these two (prescriptions are replaced by delete + insert);
-- a feature that updates another column must add it here.
REVOKE UPDATE ON public.rpm_phase_exercises FROM authenticated;
GRANT UPDATE (client_completed, client_completed_at) ON public.rpm_phase_exercises TO authenticated;

DROP POLICY rpm_phase_messages_participants ON public.rpm_phase_messages;
CREATE POLICY rpm_phase_messages_read ON public.rpm_phase_messages
  FOR SELECT TO authenticated
  USING (
    public.is_admin() OR EXISTS (
      SELECT 1 FROM public.rpm_graphs g JOIN public.profiles p ON p.id = g.client_id
      WHERE g.id = rpm_phase_messages.graph_id
        AND (g.client_id = (SELECT auth.uid()) OR (public.is_coach() AND p.assigned_coach = (SELECT auth.uid())))));
CREATE POLICY rpm_phase_messages_insert ON public.rpm_phase_messages
  FOR INSERT TO authenticated
  WITH CHECK (author_id = (SELECT auth.uid()) AND author_role = public.get_my_role()
    AND (public.is_admin() OR EXISTS (
      SELECT 1 FROM public.rpm_graphs g JOIN public.profiles p ON p.id = g.client_id
      WHERE g.id = rpm_phase_messages.graph_id
        AND (g.client_id = (SELECT auth.uid()) OR (public.is_coach() AND p.assigned_coach = (SELECT auth.uid()))))));
CREATE POLICY rpm_phase_messages_admin_delete ON public.rpm_phase_messages
  FOR DELETE TO authenticated USING (public.is_admin());

-- Staff rule follows the graph rule above.
ALTER POLICY phase_subm_access ON public.phase_submissions
  USING (
    public.is_admin() OR (public.is_coach() AND EXISTS (
      SELECT 1 FROM public.rpm_graphs g JOIN public.profiles p ON p.id = g.client_id
      WHERE g.id = phase_submissions.graph_id AND p.assigned_coach = (SELECT auth.uid()))));

-- A client reads their own submissions and may only file a pending one for a phase of their own roadmap.
CREATE POLICY phase_subm_client_read ON public.phase_submissions
  FOR SELECT TO authenticated USING (client_id = (SELECT auth.uid()));
CREATE POLICY phase_subm_client_insert ON public.phase_submissions
  FOR INSERT TO authenticated
  WITH CHECK (client_id = (SELECT auth.uid()) AND status = 'pending' AND coach_note IS NULL AND coach_decision_at IS NULL
    AND EXISTS (SELECT 1 FROM public.rpm_graphs g JOIN public.rpm_phases ph ON ph.graph_id = g.id
      WHERE g.id = phase_submissions.graph_id AND ph.id = phase_submissions.phase_id
        AND g.client_id = (SELECT auth.uid()) AND g.status = 'published'));

ALTER POLICY ai_fb_coach_write ON public.ai_feedback_log
  WITH CHECK (
    (public.is_admin() OR public.is_coach()) AND coach_id = (SELECT auth.uid()));

ALTER POLICY peer_review_write ON public.coach_peer_reviews
  USING (
    public.is_admin() OR (public.is_coach() AND coach_id = (SELECT auth.uid())))
  WITH CHECK (
    public.is_admin() OR (public.is_coach() AND coach_id = (SELECT auth.uid())));

ALTER POLICY case_shares_insert ON public.case_shares
  WITH CHECK (
    (public.is_admin() OR public.is_coach()) AND coach_id = (SELECT auth.uid()) AND status = 'pending');

-- A coach refers only their own client; the receiving coach may only answer.
DROP POLICY referral_participants ON public.client_referrals;
CREATE POLICY referral_read ON public.client_referrals
  FOR SELECT TO authenticated
  USING (public.is_admin() OR (public.is_coach() AND (SELECT auth.uid()) IN (from_coach_id, to_coach_id)));
CREATE POLICY referral_insert ON public.client_referrals
  FOR INSERT TO authenticated
  WITH CHECK (public.is_admin() OR (public.is_coach() AND from_coach_id = (SELECT auth.uid()) AND status = 'pending'
    AND EXISTS (SELECT 1 FROM public.profiles p
      WHERE p.id = client_referrals.client_id AND p.assigned_coach = (SELECT auth.uid()))));
CREATE POLICY referral_respond ON public.client_referrals
  FOR UPDATE TO authenticated
  USING (public.is_admin() OR (public.is_coach() AND to_coach_id = (SELECT auth.uid())))
  WITH CHECK (public.is_admin() OR (public.is_coach() AND to_coach_id = (SELECT auth.uid())));
CREATE POLICY referral_admin_delete ON public.client_referrals
  FOR DELETE TO authenticated USING (public.is_admin());
REVOKE UPDATE ON public.client_referrals FROM authenticated;
GRANT UPDATE (status, responded_at) ON public.client_referrals TO authenticated;

-- Fail the whole migration on an unexpected write policy or a missing role check.
DO $$
BEGIN
  IF (SELECT string_agg(policyname, ',' ORDER BY policyname COLLATE "C") FROM pg_policies
       WHERE schemaname = 'public' AND cmd <> 'SELECT' AND permissive = 'PERMISSIVE'
         AND tablename IN ('assessments', 'rehab_objective_assessments', 'subjective_assessments', 'rpm_graphs', 'rpm_phases', 'rpm_phase_exercises', 'rpm_phase_messages', 'phase_submissions', 'ai_feedback_log', 'coach_peer_reviews', 'case_shares', 'client_referrals'))
     IS DISTINCT FROM 'ai_fb_coach_write,assessments_coach_all,case_shares_delete,case_shares_insert,case_shares_update,peer_review_write,phase_subm_access,phase_subm_client_insert,referral_admin_delete,referral_insert,referral_respond,rehab_obj_coach_all,rpm_graphs_admin_full,rpm_graphs_coach_full,rpm_phase_ex_client_tick,rpm_phase_ex_via_phase,rpm_phase_messages_admin_delete,rpm_phase_messages_insert,rpm_phases_via_graph,subj_assess_access'
  THEN
    RAISE EXCEPTION 'unexpected set of write policies';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_policies
       WHERE schemaname = 'public' AND policyname IN ('assessments_coach_all', 'rehab_obj_coach_all', 'subj_assess_access', 'rpm_graphs_coach_full', 'rpm_phases_via_graph', 'rpm_phase_ex_via_phase', 'rpm_phase_messages_insert', 'phase_subm_access', 'ai_fb_coach_write', 'peer_review_write', 'case_shares_insert', 'referral_insert', 'referral_respond')
         AND coalesce(with_check, qual) !~ 'is_coach\(\)')
  THEN
    RAISE EXCEPTION 'a write policy still has no role check';
  END IF;
  IF has_column_privilege('authenticated', 'public.rpm_phase_exercises', 'prescription', 'UPDATE')
     OR NOT has_column_privilege('authenticated', 'public.rpm_phase_exercises', 'client_completed', 'UPDATE')
  THEN
    RAISE EXCEPTION 'unexpected column privileges on rpm_phase_exercises';
  END IF;
END $$;

COMMIT;
