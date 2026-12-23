-- ═══════════════════════════════════════
--  ROLLBACK for 20261228000000_clinical_write_role_check.sql
--  WARNING: this REOPENS A SECURITY HOLE. Any signed-in user can again write clinical, roadmap and coach
--  rows they have no right to. Use only if a coach or admin cannot save, and re-apply as soon as possible.
--  Delete the 20261228000000 row from supabase_migrations.schema_migrations afterwards.
-- ═══════════════════════════════════════

BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER POLICY assessments_coach_all ON public.assessments
  USING (
    public.is_admin() OR coach_id = auth.uid() OR EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = assessments.client_id AND p.assigned_coach = auth.uid()))
  WITH CHECK (
    public.is_admin() OR coach_id = auth.uid() OR EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = assessments.client_id AND p.assigned_coach = auth.uid()));

ALTER POLICY rehab_obj_coach_all ON public.rehab_objective_assessments
  USING (
    EXISTS (SELECT 1 FROM public.assessments a
    WHERE a.id = rehab_objective_assessments.assessment_id AND (public.is_admin() OR a.coach_id = auth.uid()
      OR EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = a.client_id AND p.assigned_coach = auth.uid()))))
  WITH CHECK (
    EXISTS (SELECT 1 FROM public.assessments a
    WHERE a.id = rehab_objective_assessments.assessment_id AND (public.is_admin() OR a.coach_id = auth.uid()
      OR EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = a.client_id AND p.assigned_coach = auth.uid()))));

DROP POLICY subj_assess_client_read ON public.subjective_assessments;
ALTER POLICY subj_assess_access ON public.subjective_assessments
  USING (
    coach_id = auth.uid() OR client_id = auth.uid() OR public.is_admin())
  WITH CHECK (
    coach_id = auth.uid() OR client_id = auth.uid() OR public.is_admin());

ALTER POLICY rpm_graphs_coach_full ON public.rpm_graphs
  USING (
    coach_id = auth.uid())
  WITH CHECK (
    coach_id = auth.uid());

DROP POLICY rpm_phases_client_read ON public.rpm_phases;

ALTER POLICY rpm_phases_via_graph ON public.rpm_phases
  USING (
    EXISTS (SELECT 1 FROM public.rpm_graphs g
    WHERE g.id = rpm_phases.graph_id AND (g.coach_id = auth.uid()
      OR (g.client_id = auth.uid() AND g.status = 'published') OR public.is_admin())))
  WITH CHECK (
    EXISTS (SELECT 1 FROM public.rpm_graphs g
    WHERE g.id = rpm_phases.graph_id AND (g.coach_id = auth.uid()
      OR (g.client_id = auth.uid() AND g.status = 'published') OR public.is_admin())));

DROP POLICY rpm_phase_ex_client_read ON public.rpm_phase_exercises;
DROP POLICY rpm_phase_ex_client_tick ON public.rpm_phase_exercises;

ALTER POLICY rpm_phase_ex_via_phase ON public.rpm_phase_exercises
  USING (
    EXISTS (SELECT 1 FROM public.rpm_phases p JOIN public.rpm_graphs g ON g.id = p.graph_id
    WHERE p.id = rpm_phase_exercises.phase_id AND (g.coach_id = auth.uid()
      OR (g.client_id = auth.uid() AND g.status = 'published') OR public.is_admin())))
  WITH CHECK (
    EXISTS (SELECT 1 FROM public.rpm_phases p JOIN public.rpm_graphs g ON g.id = p.graph_id
    WHERE p.id = rpm_phase_exercises.phase_id AND (g.coach_id = auth.uid()
      OR (g.client_id = auth.uid() AND g.status = 'published') OR public.is_admin())));

REVOKE UPDATE (client_completed, client_completed_at) ON public.rpm_phase_exercises FROM authenticated;
GRANT UPDATE ON public.rpm_phase_exercises TO authenticated;

DROP POLICY rpm_phase_messages_read ON public.rpm_phase_messages;
DROP POLICY rpm_phase_messages_insert ON public.rpm_phase_messages;
DROP POLICY rpm_phase_messages_admin_delete ON public.rpm_phase_messages;
CREATE POLICY rpm_phase_messages_participants ON public.rpm_phase_messages
  FOR ALL TO authenticated
  USING (
    (EXISTS (SELECT 1 FROM public.rpm_graphs g
    WHERE g.id = rpm_phase_messages.graph_id AND (g.coach_id = auth.uid() OR g.client_id = auth.uid()))) OR public.is_admin());

DROP POLICY phase_subm_client_read ON public.phase_submissions;
DROP POLICY phase_subm_client_insert ON public.phase_submissions;

ALTER POLICY phase_subm_access ON public.phase_submissions
  USING (
    client_id = auth.uid() OR EXISTS (SELECT 1 FROM public.rpm_graphs g
    WHERE g.id = phase_submissions.graph_id AND g.coach_id = auth.uid()) OR public.is_admin());

ALTER POLICY ai_fb_coach_write ON public.ai_feedback_log
  WITH CHECK (
    coach_id = auth.uid());

ALTER POLICY peer_review_write ON public.coach_peer_reviews
  USING (
    coach_id = (SELECT auth.uid()) OR EXISTS (SELECT 1 FROM public.profiles
    WHERE profiles.id = (SELECT auth.uid()) AND profiles.role = 'admin'))
  WITH CHECK (
    coach_id = (SELECT auth.uid()) OR EXISTS (SELECT 1 FROM public.profiles
    WHERE profiles.id = (SELECT auth.uid()) AND profiles.role = 'admin'));

ALTER POLICY case_shares_insert ON public.case_shares
  WITH CHECK (
    auth.uid() = coach_id);

DROP POLICY referral_read ON public.client_referrals;
DROP POLICY referral_insert ON public.client_referrals;
DROP POLICY referral_respond ON public.client_referrals;
DROP POLICY referral_admin_delete ON public.client_referrals;
REVOKE UPDATE (status, responded_at) ON public.client_referrals FROM authenticated;
GRANT UPDATE ON public.client_referrals TO authenticated;
CREATE POLICY referral_participants ON public.client_referrals
  FOR ALL
  USING (
    (SELECT auth.uid()) = from_coach_id OR (SELECT auth.uid()) = to_coach_id OR public.is_admin());

COMMIT;
